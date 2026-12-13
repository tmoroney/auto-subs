//! Cohere AED model vendored from `transcribe-rs` v0.3.11 (MIT, (c) CJ Pais),
//! extended with keyword biasing through the model's native context slot:
//! tokenized keyword text is injected between <|startofcontext|> and
//! <|startoftranscript|> (the canary2 prompt layout it was trained with).
//!
//! Also loads Cohere Transcribe 2.0 exports in the sherpa-onnx layout, whose
//! encoder takes log-mel features and whose decoder uses a different prompt
//! and grouped-query KV cache.

use std::borrow::Cow;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

use ndarray::{Array2, ArrayD, Ix3, IxDyn};
use ort::session::Session;
use ort::session::SessionInputValue;
use ort::value::{DynValue, ValueType};

use crate::vendor::decode::{load_vocab, parse_byte_token, GreedyDecoder};
use crate::vendor::onnx::{session, Quantization};
use crate::vendor::{TranscribeError, TranscriptionResult};

use crate::keyword_boost;

use super::features;

/// Self-attention cache shape of the v1 export: `[layers, batch, heads, positions, head_dim]`.
const V1_CACHE_SHAPE: [usize; 5] = [8, 1, 8, 1024, 128];
const DEFAULT_MAX_NEW_TOKENS: usize = 512;
/// Transcribe 2.0 token budget, as in sherpa-onnx: enough for fast speech
/// while stopping a degenerate repetition loop early.
const V2_TOKENS_PER_SECOND: f64 = 12.0;
const V2_MIN_NEW_TOKENS: usize = 32;
const SAMPLE_RATE: f64 = 16_000.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Generation {
    /// Cohere Transcribe (03-2026): raw audio in, 9-token canary2 prompt.
    V1,
    /// Cohere Transcribe 2.0: log-mel in, 6-token prompt, language auto-detect.
    V2,
}

#[derive(Debug, Clone, Default)]
pub struct CohereParams {
    /// Language hint for prompt tokens. Defaults to English.
    pub language: Option<String>,
    /// Translation is currently ignored by the local ONNX export.
    pub translate: bool,
    /// Maximum number of autoregressive tokens to emit per chunk.
    pub max_new_tokens: Option<usize>,
}

pub struct CohereModel {
    encoder: Session,
    decoder: Session,
    vocab: Vec<String>,
    token_to_id: HashMap<String, i64>,
    eos_id: i64,
    encoder_input_name: String,
    decoder_input_names: Vec<String>,
    context_ids: Vec<i64>,
    generation: Generation,
    cache_shape: [usize; 5],
}

impl CohereModel {
    pub fn load(model_dir: &Path, quantization: &Quantization) -> Result<Self, TranscribeError> {
        let encoder_path = resolve_model_file(
            model_dir,
            &encoder_candidates(quantization),
            "cohere-encoder.int4.onnx",
        )?;
        let decoder_path = resolve_model_file(
            model_dir,
            &decoder_candidates(quantization),
            "cohere-decoder.int4.onnx",
        )?;
        let vocab_path =
            resolve_model_file(model_dir, &["tokens.txt", "vocabulary.txt"], "tokens.txt")?;

        tracing::info!("Loading Cohere encoder from {:?}...", encoder_path);
        let encoder = session::create_session(&encoder_path)?;

        tracing::info!("Loading Cohere decoder from {:?}...", decoder_path);
        let decoder = session::create_session(&decoder_path)?;

        let (vocab, _) = load_vocab(&vocab_path)?;
        let token_to_id = vocab
            .iter()
            .enumerate()
            .filter(|(_, token)| !token.is_empty())
            .map(|(id, token)| (token.clone(), id as i64))
            .collect::<HashMap<_, _>>();

        let encoder_input_name = encoder
            .inputs()
            .first()
            .map(|input| input.name().to_string())
            .unwrap_or_else(|| "audio".to_string());
        let decoder_input_names = decoder
            .inputs()
            .iter()
            .map(|input| input.name().to_string())
            .collect::<Vec<_>>();
        let eos_id = token_to_id.get("<|endoftext|>").copied().unwrap_or(3);
        let generation = detect_generation(&encoder);
        let cache_shape = self_cache_shape(&decoder)?;
        tracing::info!(
            "Cohere model generation {:?}, self-attention cache {:?}",
            generation,
            cache_shape
        );

        Ok(Self {
            encoder,
            decoder,
            vocab,
            token_to_id,
            eos_id,
            encoder_input_name,
            decoder_input_names,
            context_ids: Vec::new(),
            generation,
            cache_shape,
        })
    }

    /// Whether the model can pick the source language itself.
    pub fn supports_auto_detect(&self) -> bool {
        self.generation == Generation::V2
    }

    /// Tokenize `keywords` into the decoder's context slot, as a
    /// comma-separated phrase list. `load_vocab` already turned `▁` into
    /// spaces, so the pieces can be matched against plain text. Whole phrases
    /// only — keywords that would push the context past the cap are dropped
    /// whole, since the context shares the model's 1024-position window with
    /// the generated text.
    pub fn set_keywords(&mut self, keywords: &[String]) {
        self.context_ids =
            keyword_boost::tokenize_context(&self.vocab, keywords, keyword_boost::MAX_CONTEXT_TOKENS)
                .into_iter()
                .map(i64::from)
                .collect();
    }

    /// Languages supported by the Cohere export.
    pub fn languages(&self) -> &'static [&'static str] {
        &[
            "en", "de", "fr", "it", "es", "pt", "el", "nl", "pl", "ar", "vi", "zh", "ja", "ko",
        ]
    }

    pub fn transcribe_with(
        &mut self,
        samples: &[f32],
        params: &CohereParams,
    ) -> Result<TranscriptionResult, TranscribeError> {
        if params.translate {
            tracing::warn!(
                "Cohere ONNX export does not support local translation; ignoring translate=true"
            );
        }

        if samples.is_empty() {
            return Ok(TranscriptionResult {
                text: String::new(),
                segments: None,
            });
        }

        let prompt_ids = match self.generation {
            Generation::V1 => self.build_prompt_ids(params.language.as_deref(), &self.context_ids),
            Generation::V2 => {
                v2_prompt_ids(&self.token_to_id, params.language.as_deref(), &self.context_ids)
            }
        };
        let default_max_new_tokens = match self.generation {
            Generation::V1 => DEFAULT_MAX_NEW_TOKENS,
            Generation::V2 => {
                let seconds = samples.len() as f64 / SAMPLE_RATE;
                ((seconds * V2_TOKENS_PER_SECOND).ceil() as usize).max(V2_MIN_NEW_TOKENS)
            }
        };
        let max_new_tokens = params
            .max_new_tokens
            .unwrap_or(default_max_new_tokens)
            .min(self.cache_shape[3].saturating_sub(prompt_ids.len()));

        let text = self.transcribe_chunk(samples, &prompt_ids, max_new_tokens)?;

        Ok(TranscriptionResult {
            text,
            segments: None,
        })
    }

    fn transcribe_chunk(
        &mut self,
        samples: &[f32],
        prompt_ids: &[i64],
        max_new_tokens: usize,
    ) -> Result<String, TranscribeError> {
        let audio = match self.generation {
            Generation::V1 => {
                Array2::from_shape_vec((1, samples.len()), samples.to_vec())?.into_dyn()
            }
            Generation::V2 => features::log_mel(samples).into_dyn(),
        };
        let (cross_k, cross_v) = {
            let mut encoder_outputs = self.encoder.run(vec![(
                Cow::Owned(self.encoder_input_name.clone()),
                ort::value::Value::from_array(audio)?.into_dyn(),
            )])?;
            let cross_k = remove_output(&mut encoder_outputs, "n_layer_cross_k")?;
            let cross_v = remove_output(&mut encoder_outputs, "n_layer_cross_v")?;
            (cross_k, cross_v)
        };

        // Resolve decoder input names once before the loop.
        let token_name = self.decoder_input_name("tokens", &["input_ids"]);
        let self_k_name = self.decoder_input_name(
            "in_n_layer_self_k_cache",
            &["past_key_values", "past_key_values.key"],
        );
        let self_v_name =
            self.decoder_input_name("in_n_layer_self_v_cache", &["past_key_values.value"]);
        let cross_k_name = self.decoder_input_name("n_layer_cross_k", &["encoder_kv_cache.key"]);
        let cross_v_name = self.decoder_input_name("n_layer_cross_v", &["encoder_kv_cache.value"]);
        let offset_name = self.decoder_input_name("offset", &["cache_position"]);

        let mut greedy = GreedyDecoder::new(self.eos_id);
        let mut generated_ids: Vec<i64> = Vec::new();
        let mut current_tokens = prompt_ids.to_vec();
        let mut offset = 0_i64;

        let mut self_k_cache: DynValue =
            ort::value::Value::from_array(ArrayD::<f32>::zeros(IxDyn(&self.cache_shape)))?
                .into_dyn();
        let mut self_v_cache: DynValue =
            ort::value::Value::from_array(ArrayD::<f32>::zeros(IxDyn(&self.cache_shape)))?
                .into_dyn();

        for _ in 0..max_new_tokens {
            let n_tokens = current_tokens.len();
            let tokens = Array2::from_shape_vec((1, n_tokens), current_tokens.clone())?.into_dyn();
            let offset_tensor = ndarray::arr0(offset).into_dyn();

            // Build inputs: move self caches (replaced from output below),
            // borrow cross caches (constant across the loop).
            let inputs: Vec<(Cow<str>, SessionInputValue)> = vec![
                (
                    Cow::Borrowed(token_name.as_str()),
                    SessionInputValue::from(ort::value::Value::from_array(tokens)?),
                ),
                (
                    Cow::Borrowed(self_k_name.as_str()),
                    SessionInputValue::from(self_k_cache),
                ),
                (
                    Cow::Borrowed(self_v_name.as_str()),
                    SessionInputValue::from(self_v_cache),
                ),
                (
                    Cow::Borrowed(cross_k_name.as_str()),
                    SessionInputValue::from(&cross_k),
                ),
                (
                    Cow::Borrowed(cross_v_name.as_str()),
                    SessionInputValue::from(&cross_v),
                ),
                (
                    Cow::Borrowed(offset_name.as_str()),
                    SessionInputValue::from(ort::value::Value::from_array(offset_tensor)?),
                ),
            ];

            let mut decoder_outputs = self.decoder.run(inputs)?;

            // Extract last-position logits in a scoped borrow, then release before remove().
            let last_logits = {
                let logits = decoder_outputs
                    .get("logits")
                    .ok_or_else(|| TranscribeError::Inference("Missing logits output".into()))?
                    .try_extract_array::<f32>()?;
                let logits = logits
                    .into_dimensionality::<Ix3>()
                    .map_err(|e| TranscribeError::Inference(e.to_string()))?;
                let last_pos = logits.shape()[1].saturating_sub(1);
                logits.slice(ndarray::s![0, last_pos, ..]).to_vec()
            };

            let next_token = match greedy.next_token(&last_logits) {
                Some(t) => t,
                None => break,
            };

            generated_ids.push(next_token);
            current_tokens = vec![next_token];
            offset += n_tokens as i64;

            // Take KV caches directly from outputs (no data copy).
            self_k_cache = remove_output(&mut decoder_outputs, "out_n_layer_self_k_cache")?;
            self_v_cache = remove_output(&mut decoder_outputs, "out_n_layer_self_v_cache")?;
        }

        Ok(self.decode_ids(&generated_ids))
    }

    fn build_prompt_ids(&self, language: Option<&str>, context_ids: &[i64]) -> Vec<i64> {
        let requested = match language.unwrap_or("en") {
            "auto" => "en",
            "zh-Hans" | "zh-Hant" => "zh",
            other => other,
        };

        let language_token = format!("<|{requested}|>");
        let chosen_language = if self.token_to_id.contains_key(&language_token) {
            requested
        } else {
            "en"
        };

        [
            "<|startofcontext|>".to_string(),
            "<|startoftranscript|>".to_string(),
            "<|emo:undefined|>".to_string(),
            format!("<|{chosen_language}|>"),
            format!("<|{chosen_language}|>"),
            "<|pnc|>".to_string(),
            "<|noitn|>".to_string(),
            "<|notimestamp|>".to_string(),
            "<|nodiarize|>".to_string(),
        ]
        .iter()
        .enumerate()
        .flat_map(|(i, token)| {
            let id = match self.token_to_id.get(token).copied() {
                Some(id) => id,
                None => {
                    tracing::warn!("Prompt token not found in vocab: {}", token);
                    return Vec::new();
                }
            };
            // Context tokens go between <|startofcontext|> and the rest.
            match i {
                0 => vec![id]
                    .into_iter()
                    .chain(context_ids.iter().copied())
                    .collect::<Vec<_>>(),
                _ => vec![id],
            }
        })
        .collect()
    }

    fn decode_ids(&self, token_ids: &[i64]) -> String {
        let tokens: Vec<&str> = token_ids
            .iter()
            .filter_map(|&id| self.vocab.get(id as usize))
            .filter(|token| {
                // A bare `▁` (loaded as " ") is a word break before byte tokens.
                !token.is_empty()
                    && !token.starts_with("<|")
                    && token.as_str() != "<unk>"
                    && token.as_str() != "<pad>"
            })
            .map(|token| token.as_str())
            .collect();

        // Handle byte-level BPE tokens (<0xNN>) by collecting into a byte buffer.
        // SentencePiece tokenizers emit these for characters outside the base vocabulary
        // (e.g. CJK characters are split into individual UTF-8 bytes).
        let mut bytes: Vec<u8> = Vec::new();
        for token in &tokens {
            if let Some(byte_val) = parse_byte_token(token) {
                bytes.push(byte_val);
            } else {
                bytes.extend(token.as_bytes());
            }
        }

        let text = String::from_utf8_lossy(&bytes);
        let text = text.trim();
        // Clean up contraction spacing (e.g. "can 't" → "can't")
        text.replace(" '", "'")
    }

    fn decoder_input_name(&self, preferred: &str, fallbacks: &[&str]) -> String {
        if self
            .decoder_input_names
            .iter()
            .any(|name| name == preferred)
        {
            return preferred.to_string();
        }

        for fallback in fallbacks {
            if self.decoder_input_names.iter().any(|name| name == fallback) {
                return (*fallback).to_string();
            }
        }

        preferred.to_string()
    }
}

fn resolve_model_file(
    model_dir: &Path,
    candidates: &[&str],
    missing_name: &str,
) -> Result<PathBuf, TranscribeError> {
    for base_dir in [model_dir.to_path_buf(), model_dir.join("onnx")] {
        for candidate in candidates {
            let path = base_dir.join(candidate);
            if path.exists() {
                return Ok(path);
            }
        }
    }

    Err(TranscribeError::ModelNotFound(model_dir.join(missing_name)))
}

/// Transcribe 2.0 prompt: `▁ <|startofcontext|> [context] <|startoftranscript|>
/// <|pnc|> <|verbatim|> <|lang|>`, with `<|unklang|>` for auto-detect.
fn v2_prompt_ids(
    token_to_id: &HashMap<String, i64>,
    language: Option<&str>,
    context_ids: &[i64],
) -> Vec<i64> {
    let requested = match language.unwrap_or("auto") {
        "zh-Hans" | "zh-Hant" => "zh",
        other => other,
    };
    let language_token = format!("<|{requested}|>");
    let language_token = if requested != "auto" && token_to_id.contains_key(&language_token) {
        language_token
    } else {
        "<|unklang|>".to_string()
    };

    let token_id = |token: &str| {
        let id = token_to_id.get(token).copied();
        if id.is_none() {
            tracing::warn!("Prompt token not found in vocab: {:?}", token);
        }
        id
    };
    // `load_vocab` maps SentencePiece's `▁` to a space.
    let mut ids = Vec::with_capacity(6 + context_ids.len());
    ids.extend([" ", "<|startofcontext|>"].into_iter().filter_map(token_id));
    ids.extend_from_slice(context_ids);
    ids.extend(
        ["<|startoftranscript|>", "<|pnc|>", "<|verbatim|>", language_token.as_str()]
            .into_iter()
            .filter_map(token_id),
    );
    ids
}

/// Candidate file names, preferring `quantization` and then falling back to
/// the other precisions, since each model directory holds a single export.
fn encoder_candidates(quantization: &Quantization) -> Vec<&'static str> {
    with_fallbacks(quantization, |q| match q {
        Quantization::Int4 => &["cohere-encoder.int4.onnx", "encoder_model.int4.onnx"],
        Quantization::Int8 => &["cohere-encoder.int8.onnx", "encoder_model.int8.onnx"],
        Quantization::FP16 => &["cohere-encoder.fp16.onnx", "encoder_model_fp16.onnx"],
        Quantization::FP32 => &["cohere-encoder.onnx", "encoder_model.onnx"],
    })
}

fn decoder_candidates(quantization: &Quantization) -> Vec<&'static str> {
    with_fallbacks(quantization, |q| match q {
        Quantization::Int4 => &["cohere-decoder.int4.onnx", "decoder_model_merged.int4.onnx"],
        Quantization::Int8 => &["cohere-decoder.int8.onnx", "decoder_model_merged.int8.onnx"],
        Quantization::FP16 => &["cohere-decoder.fp16.onnx", "decoder_model_merged_fp16.onnx"],
        Quantization::FP32 => &["cohere-decoder.onnx", "decoder_model_merged.onnx"],
    })
}

fn with_fallbacks(
    preferred: &Quantization,
    names: impl Fn(&Quantization) -> &'static [&'static str],
) -> Vec<&'static str> {
    let mut candidates = names(preferred).to_vec();
    for q in [
        Quantization::Int4,
        Quantization::Int8,
        Quantization::FP16,
        Quantization::FP32,
    ] {
        for name in names(&q) {
            if !candidates.contains(name) {
                candidates.push(name);
            }
        }
    }
    candidates
}

/// Transcribe 2.0 encoders take `[batch, mels, frames]` features (and carry
/// sherpa-onnx `model_type` metadata); v1 encoders take `[batch, samples]`.
fn detect_generation(encoder: &Session) -> Generation {
    let model_type = encoder
        .metadata()
        .ok()
        .and_then(|metadata| metadata.custom("model_type"))
        .unwrap_or_default();
    if model_type.contains("cohere-transcribe-2") || model_type.contains("cohere_asr_v2") {
        return Generation::V2;
    }
    let takes_features = encoder.inputs().first().is_some_and(|input| {
        matches!(input.dtype(), ValueType::Tensor { shape, .. } if shape.len() == 3)
    });
    if takes_features {
        Generation::V2
    } else {
        Generation::V1
    }
}

/// Read the self-attention cache shape from the decoder's input, keeping
/// batch at 1 and falling back to the v1 shape for any dynamic dimension.
fn self_cache_shape(decoder: &Session) -> Result<[usize; 5], TranscribeError> {
    let Some(input) = decoder.inputs().iter().find(|input| {
        matches!(input.name(), "in_n_layer_self_k_cache" | "past_key_values" | "past_key_values.key")
    }) else {
        return Ok(V1_CACHE_SHAPE);
    };
    let ValueType::Tensor { shape, .. } = input.dtype() else {
        return Ok(V1_CACHE_SHAPE);
    };
    let dims: &[i64] = shape;
    if dims.len() != 5 {
        return Err(TranscribeError::Inference(format!(
            "Expected a 5D decoder self-attention cache, got {}D",
            dims.len()
        )));
    }
    let mut cache_shape = V1_CACHE_SHAPE;
    for (i, &dim) in dims.iter().enumerate() {
        if i != 1 && dim > 0 {
            cache_shape[i] = dim as usize;
        }
    }
    Ok(cache_shape)
}

fn remove_output(
    outputs: &mut ort::session::SessionOutputs,
    name: &str,
) -> Result<DynValue, TranscribeError> {
    outputs
        .remove(name)
        .ok_or_else(|| TranscribeError::Inference(format!("Missing expected output: {name}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vocab() -> HashMap<String, i64> {
        [
            " ",
            "<|startofcontext|>",
            "<|startoftranscript|>",
            "<|pnc|>",
            "<|verbatim|>",
            "<|unklang|>",
            "<|de|>",
            "<|zh|>",
        ]
        .iter()
        .enumerate()
        .map(|(id, token)| (token.to_string(), id as i64))
        .collect()
    }

    #[test]
    fn v2_prompt_uses_language_token_and_context_slot() {
        assert_eq!(v2_prompt_ids(&vocab(), Some("de"), &[]), vec![0, 1, 2, 3, 4, 6]);
        assert_eq!(v2_prompt_ids(&vocab(), Some("zh-Hans"), &[]), vec![0, 1, 2, 3, 4, 7]);
        assert_eq!(
            v2_prompt_ids(&vocab(), Some("de"), &[42, 43]),
            vec![0, 1, 42, 43, 2, 3, 4, 6]
        );
    }

    #[test]
    fn v2_prompt_falls_back_to_unklang() {
        assert_eq!(v2_prompt_ids(&vocab(), Some("auto"), &[]), vec![0, 1, 2, 3, 4, 5]);
        assert_eq!(v2_prompt_ids(&vocab(), None, &[]), vec![0, 1, 2, 3, 4, 5]);
        assert_eq!(v2_prompt_ids(&vocab(), Some("xx"), &[]), vec![0, 1, 2, 3, 4, 5]);
    }

    #[test]
    fn file_candidates_prefer_requested_precision_then_fall_back() {
        let encoders = encoder_candidates(&Quantization::Int4);
        assert_eq!(&encoders[..2], &["cohere-encoder.int4.onnx", "encoder_model.int4.onnx"]);
        assert!(encoders.contains(&"cohere-encoder.int8.onnx"));
        let decoders = decoder_candidates(&Quantization::Int4);
        let int8 = decoders.iter().position(|n| *n == "cohere-decoder.int8.onnx").unwrap();
        let fp32 = decoders.iter().position(|n| *n == "cohere-decoder.onnx").unwrap();
        assert!(int8 < fp32);
    }
}
