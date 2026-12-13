//! Cohere speech recognition backend.

mod features;
mod model;

use crate::engines::onnx::{run_onnx_pipeline, OnnxEngine, WordTiming};
use crate::types::{LabeledProgressFn, NewSegmentFn, ProgressType, Segment, SpeechSegment, TranscribeOptions};
use eyre::{eyre, Result};
use std::path::Path;
use crate::vendor::onnx::Quantization;
use crate::vendor::TranscriptionResult;

use self::model::{CohereModel, CohereParams};

// Cohere decodes autoregressively per clip; cap chunk length to bound work/memory.
const MAX_SEGMENT_SECONDS: f64 = 30.0;

pub struct CohereEngine {
    model: CohereModel,
    params: CohereParams,
    detected_lang: Option<String>,
}

impl CohereEngine {
    fn load_with_keywords(model_path: &Path, keywords: &[String]) -> Result<Self> {
        let mut model = CohereModel::load(model_path, &Quantization::Int4)
            .map_err(|e| eyre!("Failed to load Cohere model: {}", e))?;
        if !keywords.is_empty() {
            model.set_keywords(keywords);
        }

        Ok(Self {
            model,
            params: CohereParams::default(),
            detected_lang: None,
        })
    }
}

impl OnnxEngine for CohereEngine {
    const MAX_SEGMENT_SECONDS: f64 = MAX_SEGMENT_SECONDS;

    fn load(model_path: &Path) -> Result<Self> {
        Self::load_with_keywords(model_path, &[])
    }

    fn transcribe_chunk(&mut self, samples: &[f32]) -> Result<TranscriptionResult> {
        self.model
            .transcribe_with(samples, &self.params)
            .map_err(|e| eyre!("Cohere transcription failed: {}", e))
    }

    fn word_timing(&self) -> WordTiming {
        WordTiming::Interpolated
    }

    fn detected_lang(&self) -> Option<String> {
        self.detected_lang.clone()
    }
}

pub async fn transcribe_cohere(
    model_path: &Path,
    speech_segments: Vec<SpeechSegment>,
    options: &TranscribeOptions,
    use_gpu: Option<bool>,
    progress_callback: Option<&LabeledProgressFn>,
    new_segment_callback: Option<&NewSegmentFn>,
    abort_callback: Option<Box<dyn Fn() -> bool + Send + Sync>>,
) -> Result<(Vec<Segment>, Option<String>)> {
    tracing::debug!("Cohere transcribe called with model: {:?}", model_path);

    if abort_callback.as_ref().map(|c| c()).unwrap_or(false) {
        eyre::bail!("Transcription cancelled");
    }

    let lang = options.lang.clone().unwrap_or_else(|| "auto".to_string());

    if let Some(cb) = progress_callback {
        cb(0, ProgressType::Analyze, "progressSteps.analyze.loading");
    }
    let keywords = options
        .advanced
        .as_ref()
        .and_then(|a| a.keywords.clone())
        .unwrap_or_default();
    let mut engine = crate::engines::onnx::load_with_directml_fallback(use_gpu, || {
        CohereEngine::load_with_keywords(model_path, &keywords)
    })?;
    if let Some(cb) = progress_callback {
        cb(100, ProgressType::Analyze, "progressSteps.analyze.loading");
    }

    if lang == "auto" && !engine.model.supports_auto_detect() {
        eyre::bail!(
            "This Cohere model cannot auto-detect the source language. Please select an explicit \
             source language from Cohere's supported set (e.g. en, de, fr, ja, zh, ...) or \
             use an auto-detecting model such as Cohere Transcribe 2, Whisper, SenseVoice, or Parakeet."
        );
    }

    let supported_languages = engine.model.languages();
    if lang != "auto"
        && !supported_languages.is_empty()
        && !supported_languages.contains(&lang.as_str())
    {
        eyre::bail!(
            "Cohere does not support source language '{}'. Supported languages: {}",
            lang,
            supported_languages.join(", "),
        );
    }

    // The prompt fixes the language, so the decoder never emits a language
    // token to report back when auto-detecting.
    engine.detected_lang = (lang != "auto").then(|| lang.clone());
    engine.params.language = Some(lang);

    run_onnx_pipeline(
        engine,
        speech_segments,
        options.offset.unwrap_or(0.0),
        progress_callback,
        new_segment_callback,
        abort_callback,
    )
    .await
}
