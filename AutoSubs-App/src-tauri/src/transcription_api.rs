use crate::audio_preprocess as audio;
use crate::models::get_cache_dir;
use crate::transcript_types::{ColorModifier, Sample, Segment, Speaker, Transcript, WordTimestamp};
use dirs;
use eyre::Result;
use serde::{Deserialize, Serialize};
use serde_json;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, Runtime, command};
use transcription_engine::formatting::process_segments_until;
use transcription_engine::{
    Callbacks, CensorStyle, ContentFormatting, CueTiming, DiarizeBackend, FormatStyle, StyleScript, Engine, EngineConfig, LabeledProgressFn, PostProcessConfig, ProgressType, SegmentStage,
    Segment as WDSegment, TextCase, TextDensity, TranscribeOptions, TranscribeOutput,
};

// Frontend-compatible progress data type
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct LabeledProgress {
    pub progress: i32,
    #[serde(rename = "type")]
    pub progress_type: Option<String>,
    pub label: Option<String>,
}

// Global cancellation state (public so main.rs can access it for exit handling)
pub static SHOULD_CANCEL: Mutex<bool> = Mutex::new(false);
static ACTIVE_TRANSCRIPTION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn begin_transcription_job<'a>(
    active: &'a tokio::sync::Mutex<()>,
    cancelled: &Mutex<bool>,
) -> Result<tokio::sync::MutexGuard<'a, ()>, String> {
    let job = active.try_lock().map_err(|_| "Transcription already in progress".to_string())?;
    if let Ok(mut cancelled) = cancelled.lock() {
        *cancelled = false;
    }
    Ok(job)
}

/// Progress updates waiting to be emitted, oldest first.
///
/// Deliberately a queue rather than a single "latest value" slot. The emitter
/// samples this on an interval, and a stage that reaches 100% then hands over to
/// the next one inside a single interval would have its completion overwritten
/// before it was ever sampled — leaving the UI showing a step stuck at 96%
/// forever. Collapsing repeated updates *within* a stage but never *across*
/// stages keeps the emit rate low while guaranteeing every stage's final value
/// reaches the frontend.
static PROGRESS_QUEUE: Mutex<Vec<(i32, ProgressType, String)>> = Mutex::new(Vec::new());
// Tracks the last progress stage we emitted an info-level log for; used to
// rate-limit logs to one line per stage transition.
static LAST_LOGGED_PROGRESS_TYPE: Mutex<Option<ProgressType>> = Mutex::new(None);

/// Record a progress update for the emitter task to pick up.
fn report_progress(percent: i32, progress_type: ProgressType, label: &str) {
    let Ok(mut queue) = PROGRESS_QUEUE.lock() else {
        return;
    };
    match queue.last_mut() {
        Some(last) if last.2 == label => {
            last.0 = percent;
            last.1 = progress_type;
        }
        _ => queue.push((percent, progress_type, label.to_string())),
    }
}

/// Drain everything queued since the last flush and emit it in order.
fn flush_progress_queue<R: Runtime>(app: &AppHandle<R>, last_emitted: &mut Option<(i32, String)>) {
    let pending = match PROGRESS_QUEUE.lock() {
        Ok(mut queue) => std::mem::take(&mut *queue),
        Err(_) => return,
    };
    for (percent, progress_type, label) in pending {
        let percent = percent.clamp(0, 100);
        if last_emitted.as_ref() == Some(&(percent, label.clone())) {
            continue;
        }
        let _ = app.emit(
            "labeled-progress",
            LabeledProgress {
                progress: percent,
                progress_type: Some(format!("{:?}", progress_type)),
                label: Some(label.clone()),
            },
        );
        *last_emitted = Some((percent, label));
    }
}

// Utility function for rounding to n decimal places
fn round_to_places(val: f64, places: u32) -> f64 {
    let factor = 10f64.powi(places as i32);
    (val * factor).trunc() / factor
}

/// Display timing limits, flattened into both option structs. Each missing
/// value keeps the formatter's default.
#[derive(Debug, Deserialize, Clone, Copy, Default)]
#[serde(rename_all = "camelCase")]
pub struct FrontendCueTiming {
    /// Reading speed in characters per second; 0 turns the limit off.
    pub max_chars_per_second: Option<f64>,
    pub min_cue_duration: Option<f64>,
    pub max_cue_duration: Option<f64>,
    pub min_cue_gap: Option<f64>,
}

impl FrontendCueTiming {
    /// The engine's timing limits, or an error naming the bad value. A value
    /// given alone is checked against the style's other one when it's applied.
    pub(crate) fn to_engine(self) -> Result<CueTiming, String> {
        let timing = CueTiming {
            max_chars_per_sec: self.max_chars_per_second,
            min_duration: self.min_cue_duration,
            max_duration: self.max_cue_duration,
            min_gap: self.min_cue_gap,
        };
        // No duration limits here, so only the given values are compared.
        let mut unlimited = PostProcessConfig { min_sub_dur: 0.0, max_sub_dur: 0.0, ..PostProcessConfig::default() };
        unlimited.apply_timing(&timing)?;
        Ok(timing)
    }
}

// --- Frontend Options Struct ---
#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FrontendTranscribeOptions {
    pub audio_path: String,
    pub offset: Option<f64>,
    pub model: String, // e.g., "tiny", "base", "small", "medium", "large"
    pub lang: Option<String>,
    pub translate: Option<bool>,
    pub target_language: Option<String>,
    pub enable_dtw: Option<bool>,
    pub enable_gpu: Option<bool>,
    pub enable_diarize: Option<bool>,
    pub enable_forced_alignment: Option<bool>,
    pub enable_vad: Option<bool>,
    #[serde(skip)] // Only the CLI accepts and validates this override.
    pub vad_threshold: Option<f32>,
    pub max_speakers: Option<usize>,
    /// "sortformer" (default) or "pyannote"; see `transcription_engine::DiarizeBackend`.
    pub diarize_backend: Option<String>,
    pub density: Option<TextDensity>,
    pub max_lines: Option<usize>,
    pub custom_max_chars_per_line: Option<usize>,
    pub custom_max_words_per_line: Option<usize>,
    #[serde(flatten)]
    pub timing: FrontendCueTiming,
    /// A caption style, which replaces the line count, line limit and timing
    /// with its values for the text's script.
    pub caption_style: Option<FormatStyle>,
    // Content formatting (applied after structural line wrapping).
    pub text_case: Option<String>,
    pub remove_punctuation: Option<bool>,
    pub censored_words: Option<Vec<String>>,
    pub censor_style: Option<CensorStyle>,
    pub custom_prompt: Option<String>,
    // Optional pre-resolved model paths (filled by ensure_models command).
    pub asr_model_path: Option<String>,
    pub vad_model_path: Option<String>,
    pub diarize_segment_path: Option<String>,
    pub diarize_embedding_path: Option<String>,
    pub diarize_sortformer_path: Option<String>,
    pub aligner_model_dir: Option<String>,
}

/// Parse a frontend text_case string ("none"|"lowercase"|"uppercase"|"titlecase") into TextCase.
fn parse_text_case(s: Option<&str>) -> TextCase {
    match s.map(|v| v.to_lowercase()) {
        Some(ref v) if v == "lowercase" => TextCase::Lowercase,
        Some(ref v) if v == "uppercase" => TextCase::Uppercase,
        Some(ref v) if v == "titlecase" => TextCase::Titlecase,
        _ => TextCase::None,
    }
}

#[command]
pub async fn cancel_transcription() -> Result<(), String> {
    tracing::info!("cancel_transcription: requested");
    if let Ok(mut should_cancel) = SHOULD_CANCEL.lock() {
        *should_cancel = true;
    } else {
        tracing::error!("cancel_transcription: failed to acquire SHOULD_CANCEL lock");
        return Err("Failed to acquire cancellation lock".to_string());
    }
    Ok(())
}

/// Sanitized view of transcription options suitable for logging. Strips the
/// full absolute `audio_path` down to a basename so user paths don't leak into
/// logs that may be shared on GitHub issues.
#[derive(Serialize)]
struct TranscribeOptionsLogView<'a> {
    audio_file: String,
    offset: Option<f64>,
    model: &'a str,
    lang: Option<&'a str>,
    translate: Option<bool>,
    target_language: Option<&'a str>,
    enable_dtw: Option<bool>,
    enable_gpu: Option<bool>,
    enable_diarize: Option<bool>,
    enable_forced_alignment: Option<bool>,
    max_speakers: Option<usize>,
    diarize_backend: Option<&'a str>,
    density: Option<String>,
    max_lines: Option<usize>,
    text_case: Option<&'a str>,
    remove_punctuation: Option<bool>,
    censored_words_count: usize,
    custom_prompt_chars: usize,
}

impl<'a> From<&'a FrontendTranscribeOptions> for TranscribeOptionsLogView<'a> {
    fn from(o: &'a FrontendTranscribeOptions) -> Self {
        let audio_file = std::path::Path::new(&o.audio_path)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "<unknown>".to_string());
        Self {
            audio_file,
            offset: o.offset,
            model: &o.model,
            lang: o.lang.as_deref(),
            translate: o.translate,
            target_language: o.target_language.as_deref(),
            enable_dtw: o.enable_dtw,
            enable_gpu: o.enable_gpu,
            enable_diarize: o.enable_diarize,
            enable_forced_alignment: o.enable_forced_alignment,
            max_speakers: o.max_speakers,
            diarize_backend: o.diarize_backend.as_deref(),
            density: o.density.as_ref().map(|d| format!("{:?}", d)),
            max_lines: o.max_lines,
            text_case: o.text_case.as_deref(),
            remove_punctuation: o.remove_punctuation,
            censored_words_count: o.censored_words.as_ref().map(|v| v.len()).unwrap_or(0),
            custom_prompt_chars: o
                .custom_prompt
                .as_deref()
                .map(|v| v.trim().chars().count())
                .unwrap_or(0),
        }
    }
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EnsureModelsRequest {
    pub model: String,
    pub enable_vad: Option<bool>,
    pub enable_diarize: Option<bool>,
    pub enable_forced_alignment: Option<bool>,
    pub max_speakers: Option<usize>,
    pub diarize_backend: Option<String>,
    /// Path of an imported Whisper model file, used in place of a download.
    pub asr_model_path: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EnsureModelsResponse {
    pub asr_model_path: String,
    pub vad_model_path: Option<String>,
    pub diarize_segment_path: Option<String>,
    pub diarize_embedding_path: Option<String>,
    pub diarize_sortformer_path: Option<String>,
    pub aligner_dir: Option<String>,
}

#[command]
pub async fn download_model<R: Runtime>(
    app: AppHandle<R>,
    model: String,
    progress: tauri::ipc::Channel<i32>,
) -> Result<(), String> {
    use transcription_engine::{manifest, ModelManager};

    // The model cache downloader allows only one active download.
    let _job = begin_transcription_job(&ACTIVE_TRANSCRIPTION, &SHOULD_CANCEL)?;
    let entry = manifest::get(&model).ok_or_else(|| format!("Unknown model: {model}"))?;
    let manager = ModelManager::new(get_cache_dir(app)?);
    let report = move |percent, _: ProgressType, _: &str| {
        let _ = progress.send(percent);
    };
    let is_cancelled = || SHOULD_CANCEL.lock().map(|cancelled| *cancelled).unwrap_or(false);
    manager
        .ensure_model(entry, Some(&report), Some(&is_cancelled))
        .await
        .map_err(|e| format!("Failed to download model: {e:#}"))?;
    Ok(())
}

#[command]
pub async fn ensure_models<R: Runtime>(
    app: AppHandle<R>,
    request: EnsureModelsRequest,
) -> Result<EnsureModelsResponse, String> {
    use transcription_engine::Engine;

    let _job = begin_transcription_job(&ACTIVE_TRANSCRIPTION, &SHOULD_CANCEL)?;
    let cache_dir = get_cache_dir(app.clone()).map_err(|e| format!("Failed to get cache directory: {e}"))?;
    let engine = Engine::new(EngineConfig {
        cache_dir,
        asr_model_path: request.asr_model_path,
        ..Default::default()
    });

    let options = TranscribeOptions {
        model: request.model,
        enable_vad: request.enable_vad,
        enable_diarize: request.enable_diarize,
        enable_forced_alignment: request.enable_forced_alignment,
        max_speakers: request.max_speakers.filter(|&n| n > 0),
        diarize_backend: request.diarize_backend.as_deref().and_then(DiarizeBackend::from_name),
        ..Default::default()
    };

    let progress_app = app.clone();
    let progress = move |percent: i32, progress_type: ProgressType, label: &str| {
        let _ = progress_app.emit(
            "labeled-progress",
            LabeledProgress {
                progress: percent,
                progress_type: Some(format!("{:?}", progress_type)),
                label: Some(label.to_string()),
            },
        );
    };

    let is_cancelled = || {
        if let Ok(should_cancel) = SHOULD_CANCEL.lock() {
            *should_cancel
        } else {
            false
        }
    };

    let cfg = engine
        .prepare_models(&options, Some(&progress), Some(&is_cancelled))
        .await
        .map_err(|e| format!("Failed to prepare models: {e:#}"))?;

    Ok(EnsureModelsResponse {
        asr_model_path: cfg.asr_model_path.ok_or_else(|| "ASR model path missing".to_string())?,
        vad_model_path: cfg.vad_model_path,
        diarize_segment_path: cfg.diarize_segment_model_path,
        diarize_embedding_path: cfg.diarize_embedding_model_path,
        diarize_sortformer_path: cfg.diarize_sortformer_model_path,
        aligner_dir: cfg.aligner_model_dir,
    })
}

#[command]
pub async fn transcribe_audio<R: Runtime>(
    app: AppHandle<R>,
    options: FrontendTranscribeOptions,
) -> Result<Transcript, String> {
    let _job = begin_transcription_job(&ACTIVE_TRANSCRIPTION, &SHOULD_CANCEL)?;
    // Reject bad timing before spending minutes transcribing.
    let timing = options.timing.to_engine()?;
    let start_time = Instant::now();
    let options_log = TranscribeOptionsLogView::from(&options);
    match serde_json::to_string(&options_log) {
        Ok(j) => {
            tracing::info!(target: "autosubs::transcribe", "transcribe_audio: starting options={}", j)
        }
        Err(_) => {
            tracing::info!(target: "autosubs::transcribe", "transcribe_audio: starting (options failed to serialize)")
        }
    }

    if let Ok(mut queue) = PROGRESS_QUEUE.lock() {
        queue.clear();
    }

    let emit_app = app.clone();
    let (stop_tx, mut stop_rx) = tokio::sync::oneshot::channel::<()>();
    let emitter_handle = tokio::spawn(async move {
        let mut last_emitted: Option<(i32, String)> = None;
        let mut interval = tokio::time::interval(std::time::Duration::from_millis(250));
        loop {
            tokio::select! {
                _ = interval.tick() => flush_progress_queue(&emit_app, &mut last_emitted),
                _ = &mut stop_rx => {
                    // One last flush: the tail of the run (the formatting pass in
                    // particular) is fast enough to start and finish between ticks.
                    flush_progress_queue(&emit_app, &mut last_emitted);
                    break;
                }
            }
        }
    });

    // Clone app handle for segment callback and wrap in Arc for thread-safe sharing
    let segment_emit_app = Arc::new(app.clone());
    let segment_emit_app_clone = Arc::clone(&segment_emit_app);

    // Run transcription using the whisper-diarize-rs crate (it's async)
    let model_name_for_log = options.model.clone();
    let enable_diarize_for_log = options.enable_diarize.unwrap_or(false);
    let enable_alignment_for_log =
        options.enable_forced_alignment.unwrap_or(false) && !options.translate.unwrap_or(false);
    let res = async move {
        report_progress(0, ProgressType::Prepare, "progressSteps.prepare.normalize");
        let audio_path = create_normalized_audio(app.clone(), options.audio_path.clone().into())
            .await
            .map_err(|e| {
                tracing::error!("audio normalization failed: {}", e);
                format!("Failed to normalize audio: {}", e)
            })?;
        report_progress(100, ProgressType::Prepare, "progressSteps.prepare.normalize");

        // Get the proper cache directory for models
        let cache_dir = get_cache_dir(app.clone())
            .map_err(|e| {
                tracing::error!("get_cache_dir failed: {}", e);
                format!("Failed to get cache directory: {}", e)
            })?;

        // Pre-check whether the selected model is already cached so we can
        // tell users/triagers whether this run will download.
        match transcription_engine::list_cached_models(&cache_dir) {
            Ok(models) => {
                if models.iter().any(|m| m == &model_name_for_log) {
                    tracing::info!("whisper model '{}' already cached", model_name_for_log);
                } else {
                    tracing::info!("whisper model '{}' not cached, will download", model_name_for_log);
                }
                if enable_diarize_for_log {
                    tracing::info!("diarization enabled (models will be downloaded if missing)");
                }
                if enable_alignment_for_log {
                    let aligner_id = transcription_engine::manifest::aligner().id.as_str();
                    let cached = models.iter().any(|model| model == aligner_id);
                    tracing::info!("forced alignment enabled (cached={cached})");
                }
            }
            Err(e) => tracing::warn!("list_cached_models failed: {}", e),
        }

        // Create engine config with proper cache directory and any pre-resolved model paths
        let engine_config = EngineConfig {
            cache_dir,
            enable_dtw: options.enable_dtw.or(Some(true)), // Enable DTW for better word timestamps
            enable_flash_attn: Some(true),                 // Engine handles DTW/flash attention mutual exclusion
            use_gpu: options.enable_gpu.or(Some(true)),    // Enable GPU acceleration when available
            gpu_device: None,                 // Use default GPU device
            vad_model_path: options.vad_model_path.clone(),
            diarize_segment_model_path: options.diarize_segment_path.clone(),
            diarize_embedding_model_path: options.diarize_embedding_path.clone(),
            diarize_sortformer_model_path: options.diarize_sortformer_path.clone(),
            aligner_model_dir: options.aligner_model_dir.clone(),
            asr_model_path: options.asr_model_path.clone(),
        };

        let mut engine = Engine::new(engine_config);

        // Map frontend options to crate options
        let mut transcribe_options = TranscribeOptions::default();
        transcribe_options.model = options.model.clone();
        transcribe_options.lang = options.lang.clone().or(Some("auto".into()));
        // VAD stays on by default but can be disabled for audio it handles
        // poorly (muffled, band-limited phone speech, heavy noise).
        transcribe_options.enable_vad = options.enable_vad.or(Some(true));
        transcribe_options.vad_threshold = options.vad_threshold;
        transcribe_options.enable_diarize = options.enable_diarize;
        transcribe_options.enable_forced_alignment = Some(
            options.enable_forced_alignment.unwrap_or(false) && !options.translate.unwrap_or(false),
        );
        // Guard against invalid values from the frontend. In the engine, max_speakers == 0
        // effectively prevents creating any speakers and can lead to all segments being labeled "?".
        transcribe_options.max_speakers = match options.max_speakers {
            Some(0) => None,
            other => other,
        };
        transcribe_options.diarize_backend = options
            .diarize_backend
            .as_deref()
            .and_then(DiarizeBackend::from_name);
        // Handle translation - use target_language from frontend.
        // `translate_target` always carries the target (including "en").
        // `use_native_translation` requests the model's built-in translation
        // when it supports the (source, target) pair; the engine layer falls
        // back to Google Translate post-pass when native isn't possible.
        if options.translate.unwrap_or(false) {
            let target = options.target_language.unwrap_or_else(|| "en".to_string());
            transcribe_options.translate_target = Some(target);
            transcribe_options.use_native_translation = Some(true);
        } else {
            transcribe_options.translate_target = None;
            transcribe_options.use_native_translation = Some(false);
        }

        if let Some(prompt) = options.custom_prompt.as_deref().map(str::trim).filter(|prompt| !prompt.is_empty()) {
            let advanced = transcribe_options
                .advanced
                .get_or_insert_with(Default::default);
            // Whisper consumes the prompt verbatim as its initial prompt; the
            // ONNX engines instead boost the comma/newline-separated phrases.
            advanced.init_prompt = Some(prompt.to_string());
            advanced.keywords = Some(transcription_engine::keyword_boost::parse_keywords(prompt));
        }

        // Note: GPU is handled internally by the crate based on platform
        // For now, we pass the enable_gpu option if the crate supports it in the future

        // Set up callbacks using whisper-diarize-rs built-in cancellation
        let segment_callback: Arc<dyn Fn(usize, &WDSegment, SegmentStage) + Send + Sync> = Arc::new(move |index: usize, segment: &WDSegment, stage: SegmentStage| {
            tracing::trace!("segment [{index}] ({stage:?}): {}", segment.text);

            // One event for every per-segment change, tagged with the stage that
            // produced it. The frontend needs to distinguish new text from
            // replaced text from refined word timings — they are presented very
            // differently even though the payload shape is identical.
            //
            // Converted to the app's `Segment` first: the engine's `WordTimestamp`
            // names its text field `text`, while everything the frontend consumes
            // (including the final transcript) uses `word`. Emitting the raw engine
            // type would hand the live preview a different word shape from the
            // finished one.
            let payload = serde_json::json!({
                "index": index,
                "segment": wd_to_app_segment(segment),
                "stage": stage,
            });
            let _ = segment_emit_app_clone.emit("segment-updated", payload);
        });

        // Reset per-run stage log de-dup state.
        if let Ok(mut g) = LAST_LOGGED_PROGRESS_TYPE.lock() {
            *g = None;
        }

        // Log one info! per distinct ProgressType transition; tick-by-tick
        // progress stays at trace level to avoid filling the log with %s.
        let progress_callback: Arc<LabeledProgressFn> = Arc::new(|percent: i32, progress_type: ProgressType, label: &str| {
                if let Ok(mut guard) = LAST_LOGGED_PROGRESS_TYPE.lock() {
                    if guard.as_ref() != Some(&progress_type) {
                        tracing::info!("{}: stage={:?}", label, progress_type);
                        *guard = Some(progress_type.clone());
                    }
                }
                tracing::trace!("{}: {}% - {:?}", label, percent, progress_type);

                report_progress(percent, progress_type, label);
        });


        let is_cancelled: Arc<dyn Fn() -> bool + Send + Sync> = Arc::new(|| {
            if let Ok(should_cancel) = SHOULD_CANCEL.lock() {
                *should_cancel
            } else {
                false
            }
        });

        let speakers_app = app.clone();
        let speakers_identified: Arc<dyn Fn(usize) + Send + Sync> = Arc::new(move |count: usize| {
            tracing::info!("diarization identified {count} speaker(s)");
            let _ = speakers_app.emit("speakers-identified", serde_json::json!({ "count": count }));
        });

        let callbacks = Callbacks {
            progress: Some(progress_callback),
            new_segment_callback: Some(segment_callback),
            speakers_identified: Some(speakers_identified),
            is_cancelled: Some(is_cancelled),
        };

        // Check for cancellation before starting transcription
        if let Ok(should_cancel) = SHOULD_CANCEL.lock() {
            if *should_cancel {
                return Err("Transcription cancelled".to_string());
            }
        }

        // Build content formatting options from frontend settings.
        let content_formatting = ContentFormatting {
            text_case: parse_text_case(options.text_case.as_deref()),
            remove_punctuation: options.remove_punctuation.unwrap_or(false),
            censored_words: options.censored_words.clone().unwrap_or_default(),
            censor_style: options.censor_style.unwrap_or_default(),
            timing,
            style: options.caption_style,
        };

        // Run transcription.
        // `raw_segments` preserves the engine's pre-formatting word data (used as
        // `originalSegments` for reformatting). `segments` are fully formatted for display.
        tracing::info!("transcription pipeline started");
        let TranscribeOutput {
            segments: raw_segments,
            formatted_segments: segments,
            language: output_language,
            media_end,
            translation_error,
        } = futures_util::FutureExt::catch_unwind(
            std::panic::AssertUnwindSafe(engine
            .transcribe_audio(
                &audio_path.to_string_lossy(),
                transcribe_options,
                options.max_lines, // max_lines
                options.density, // density
                options.custom_max_chars_per_line, // custom_max_chars_per_line
                options.custom_max_words_per_line, // custom_max_words_per_line
                Some(content_formatting),
                Some(callbacks),
            )),
        )
        .await
        .unwrap_or_else(|payload| {
            // A panic inside the pipeline must reach the UI as an error,
            // otherwise the frontend waits forever.
            let msg = payload
                .downcast_ref::<&str>()
                .map(|s| s.to_string())
                .or_else(|| payload.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "unknown panic".to_string());
            tracing::error!("transcription panicked: {}", msg);
            Err(eyre::eyre!("internal error (panic): {}", msg))
        })
            .map_err(|e| {
                // Check if this was a cancellation error
                if let Ok(should_cancel) = SHOULD_CANCEL.lock() {
                    if *should_cancel {
                        tracing::info!("transcription cancelled by user");
                        "Transcription cancelled".to_string()
                    } else {
                        tracing::error!("transcription failed: {:#}", e);
                        format!("Transcription failed: {:#}", e)
                    }
                } else {
                    tracing::error!("transcription failed: {:#}", e);
                    format!("Transcription failed: {:#}", e)
                }
            })?;

        // Check for cancellation after transcription completes
        if let Ok(should_cancel) = SHOULD_CANCEL.lock() {
            if *should_cancel {
                return Err("Transcription cancelled".to_string());
            }
        }

        // Convert whisper-diarize-rs segments to app's Segment format
        let mut app_segments: Vec<Segment> = segments.iter().map(wd_to_app_segment).collect();
        let mut app_raw_segments: Vec<Segment> = raw_segments.iter().map(wd_to_app_segment).collect();

        if options.enable_diarize.unwrap_or(false) {
            let total = app_segments.len();
            let unknown = app_segments
                .iter()
                .filter(|s| s.speaker_id.as_deref().unwrap_or("").trim() == "?")
                .count();

            if total > 0 && unknown == total {
                tracing::warn!(
                    "Diarization enabled but all segments have unknown speaker_id ('?'). Check model availability and options.max_speakers."
                );
            }
        }

        // Apply offset if provided — to both the display segments and the raw segments,
        // so reformatting later preserves the correct (offset-adjusted) timings.
        if let Some(offset) = options.offset {
            apply_offset_to_segments(&mut app_segments, offset);
            apply_offset_to_segments(&mut app_raw_segments, offset);
        }

        // Aggregate speakers if diarization was enabled (from display segments, which
        // are the ones actually shown; raw segments share the same speaker_id values).
        let (speakers, segments) = if options.enable_diarize.unwrap_or(false) {
            aggregate_speakers_from_segments(&app_segments)
        } else {
            (Vec::new(), app_segments)
        };

        Ok::<Transcript, String>(Transcript {
            processing_time_sec: 0, // Will be set below
            language: output_language,
            media_end: Some(media_end + options.offset.unwrap_or(0.0)),
            segments,
            original_segments: app_raw_segments,
            speakers,
            translation_error,
        })
    }
    .await;

    // Stop emitter and wait for it to finish
    let _ = stop_tx.send(());
    let _ = emitter_handle.await;

    match res {
        Ok(mut transcript) => {
            transcript.processing_time_sec = start_time.elapsed().as_secs();

            tracing::info!(
                target: "autosubs::transcribe",
                "transcribe_audio: success ({}s, segments={}, speakers={}, language={})",
                transcript.processing_time_sec,
                transcript.segments.len(),
                transcript.speakers.len(),
                transcript.language
            );

            // Optional deep-debug dump controlled by env var.
            if std::env::var("AUTOSUBS_DEBUG_TRANSCRIPT").ok().as_deref() == Some("1") {
                match serde_json::to_string_pretty(&transcript) {
                    Ok(json) => tracing::debug!("final transcript JSON:\n{}", json),
                    Err(e) => tracing::warn!("failed to serialize transcript for debug: {}", e),
                }
            }

            Ok(transcript)
        }
        Err(e) => {
            // Note: detailed error was already logged at the map_err site. Avoid
            // double-logging the same message at `error` level here.
            tracing::debug!("transcribe_audio returning Err to frontend: {}", e);
            Err(e)
        }
    }
}

/// Expand a leading `~` in a file path to the user's home directory.
/// Windows CMD and PowerShell expand `~` as a path alias only in specific contexts;
/// Rust's `PathBuf` does not expand it at all, so we must do it explicitly.
fn expand_tilde(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy();
    if !s.starts_with('~') {
        return path;
    }
    match dirs::home_dir() {
        Some(home) => {
            let rest = s[1..].trim_start_matches('/').trim_start_matches('\\');
            home.join(rest)
        }
        None => path,
    }
}

/// Normalize audio to a job-owned WAV that is removed when transcription ends.
async fn create_normalized_audio<R: Runtime>(
    app: AppHandle<R>,
    source: PathBuf,
) -> Result<tempfile::TempPath> {
    let source = expand_tilde(source);
    tracing::info!("audio normalization: start input={}", source.display());

    let cache_dir = app.path().app_cache_dir().unwrap_or_else(|_| std::env::temp_dir());
    std::fs::create_dir_all(&cache_dir)?;
    let out_path = tempfile::Builder::new()
        .prefix("normalized_audio-")
        .suffix(".wav")
        .tempfile_in(cache_dir)?
        .into_temp_path();

    // TempPath keeps the file reserved while letting FFmpeg open it on Windows.
    audio::normalize(app, source, out_path.to_path_buf(), None)
        .await
        .map_err(|e| eyre::eyre!("Failed to normalize audio: {}", e))?;

    Ok(out_path)
}

/// Convert a `transcription_engine` segment to the app's `Segment` type.
fn wd_to_app_segment(seg: &WDSegment) -> Segment {
    let words = seg.words.as_ref().map(|words| {
        words
            .iter()
            .map(|w| WordTimestamp {
                word: w.text.clone(),
                start: w.start,
                end: w.end,
                probability: w.probability,
            })
            .collect()
    });
    Segment {
        speaker_id: seg.speaker_id.clone(),
        start: seg.start,
        end: seg.end,
        text: seg.text.clone(),
        words,
    }
}

/// Apply a time offset (in seconds) to every segment and its word timestamps.
fn apply_offset_to_segments(segments: &mut [Segment], offset: f64) {
    for segment in segments.iter_mut() {
        segment.start = round_to_places(segment.start + offset, 3);
        segment.end = round_to_places(segment.end + offset, 3);
        if let Some(words) = &mut segment.words {
            for word in words.iter_mut() {
                word.start = round_to_places(word.start + offset, 3);
                word.end = round_to_places(word.end + offset, 3);
            }
        }
    }
}

/// Aggregates speakers from transcript segments, similar to the frontend logic
fn aggregate_speakers_from_segments(segments: &[Segment]) -> (Vec<Speaker>, Vec<Segment>) {
    use std::collections::HashMap;

    // Build speaker map: raw_speaker_id -> (index, start_time, end_time)
    let mut speaker_info: HashMap<String, (usize, f64, f64)> = HashMap::new();
    let mut next_index: usize = 0;

    // First pass: collect unique speakers and assign indices
    for segment in segments.iter() {
        if let Some(ref speaker_id) = segment.speaker_id {
            let trimmed = speaker_id.trim();
            if trimmed.is_empty() || trimmed == "?" {
                continue;
            }

            let raw_id = if let Some(rest) = trimmed.strip_prefix("Speaker ") {
                rest.trim().to_string()
            } else {
                trimmed.to_string()
            };

            if !speaker_info.contains_key(&raw_id) {
                speaker_info.insert(raw_id, (next_index, segment.start, segment.end));
                next_index += 1;
            }
        }
    }

    // Do not rewrite segment speaker IDs. Preserve the engine's speaker_id values so the UI
    // sees the same labels as the transcription engine output.
    let updated_segments = segments.to_vec();

    // Convert speaker info to speakers array, sorted by index
    let mut speakers = Vec::new();
    let mut speaker_list: Vec<(String, (usize, f64, f64))> = speaker_info.into_iter().collect();
    speaker_list.sort_by_key(|(_, (index, _, _))| *index);

    for (raw_id, (_, start, end)) in speaker_list {
        speakers.push(Speaker {
            name: format!("Speaker {}", raw_id),
            sample: Sample { start, end },
            fill: ColorModifier::default(),
            outline: ColorModifier::default(),
            border: ColorModifier::default(),
        });
    }

    (speakers, updated_segments)
}

// --- Frontend Formatting Options Struct ---
#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FrontendFormattingOptions {
    pub language: Option<String>,
    pub media_end: Option<f64>,
    pub max_lines: Option<usize>,
    pub text_density: Option<String>,
    pub custom_max_chars_per_line: Option<usize>,
    pub custom_max_words_per_line: Option<usize>,
    #[serde(flatten)]
    pub timing: FrontendCueTiming,
    /// A caption style, which sets the line count, line limit and timing for
    /// the text's script; the options above that are given replace its values.
    pub caption_style: Option<FormatStyle>,
    // Content formatting (applied after structural line wrapping).
    pub text_case: Option<String>,
    pub remove_punctuation: Option<bool>,
    pub censored_words: Option<Vec<String>>,
    pub censor_style: Option<CensorStyle>,
}

/// Reformat subtitles with new formatting options without re-transcribing.
/// Takes the raw word-level data and applies formatting rules to produce new segments.
#[command]
pub async fn reformat_subtitles(
    segments: Vec<Segment>,
    options: FrontendFormattingOptions,
) -> Result<Vec<Segment>, String> {
    // Convert app segments to engine segments (WDSegment)
    let engine_segments: Vec<WDSegment> = segments
        .iter()
        .map(|seg| {
            let words = seg.words.as_ref().map(|words| {
                words
                    .iter()
                    .map(|w| transcription_engine::WordTimestamp {
                        text: w.word.clone(),
                        start: w.start,
                        end: w.end,
                        probability: w.probability,
                    })
                    .collect()
            });

            WDSegment {
                start: seg.start,
                end: seg.end,
                text: seg.text.clone(),
                words,
                speaker_id: seg.speaker_id.clone(),
            }
        })
        .collect();

    // Build config from language profile, then apply density and max_lines.
    // Some engines do not report a language, so keep reformatting consistent
    // with initial transcription by inferring the dominant script for `auto`.
    let lang = options.language.as_deref().unwrap_or("en");
    let text = engine_segments
        .iter()
        .map(|segment| segment.text.as_str())
        .collect::<Vec<_>>()
        .join(" ");
    let mut config = if lang.eq_ignore_ascii_case("auto") {
        PostProcessConfig::for_text(&text)
    } else {
        PostProcessConfig::for_language(lang)
    };
    // A caption style sets the line count, line limit and timing for the
    // text's script; anything the user set below replaces its value.
    if let Some(style) = options.caption_style {
        config.apply_style(style, transcription_engine::style_script(lang, &text))?;
    }

    if let Some(ref density_str) = options.text_density {
        let density: TextDensity = match density_str.to_lowercase().as_str() {
            "less" => TextDensity::Less,
            "more" => TextDensity::More,
            "single" => TextDensity::Single,
            "custom" => TextDensity::Custom,
            _ => TextDensity::Standard,
        };
        config.apply_density(density);

        // If custom density, apply the active unit's limit (words take priority
        // for space-separated scripts; chars otherwise).
        if density == TextDensity::Custom {
            config.apply_custom_limit(
                options.custom_max_chars_per_line,
                options.custom_max_words_per_line,
            );
        }
    }
    if let Some(ml) = options.max_lines {
        config.max_lines = ml;
    }

    // Content formatting (case, punctuation removal, censoring).
    config.text_case = parse_text_case(options.text_case.as_deref());
    config.remove_punctuation = options.remove_punctuation.unwrap_or(false);
    config.censored_words = options.censored_words.clone().unwrap_or_default();
    config.censor_style = options.censor_style.unwrap_or_default();
    config.apply_timing(&options.timing.to_engine()?)?;

    // Run the formatting engine
    let media_end = options.media_end.filter(|end| end.is_finite()).unwrap_or(f64::INFINITY);
    let formatted = process_segments_until(&engine_segments, &config, media_end);

    // Convert back to app segments
    let result: Vec<Segment> = formatted
        .iter()
        .map(|seg| {
            let words = seg.words.as_ref().map(|words| {
                words
                    .iter()
                    .map(|w| WordTimestamp {
                        word: w.text.clone(),
                        start: w.start,
                        end: w.end,
                        probability: w.probability,
                    })
                    .collect()
            });

            Segment {
                start: seg.start,
                end: seg.end,
                text: seg.text.clone(),
                words,
                speaker_id: seg.speaker_id.clone(),
            }
        })
        .collect();

    Ok(result)
}

/// One caption style's values for a language, as the app's settings name them.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CaptionStyleValues {
    pub max_lines_per_subtitle: usize,
    pub custom_density_unit: &'static str,
    /// Characters or words a line, in `custom_density_unit`.
    pub amount: usize,
    pub reading_speed: f64,
    pub min_cue_duration: f64,
    pub max_cue_duration: f64,
    pub min_cue_gap: f64,
}

#[derive(Debug, Serialize)]
pub struct CaptionStyles {
    pub youtube: CaptionStyleValues,
    pub social: CaptionStyleValues,
    pub broadcast: CaptionStyleValues,
    pub film: CaptionStyleValues,
}

/// What each caption style resolves to, so the UI shows the values the
/// formatter uses. Given a transcript's text, the script is found the way the
/// formatter finds it (from `lang`, or from the text when `lang` is "auto";
/// missing means English, as in `reformat_subtitles`), so the values are the
/// ones its subtitles are laid out with. Without text, "auto" gives the Latin
/// values.
#[command]
pub fn caption_styles(lang: Option<String>, text: Option<String>) -> CaptionStyles {
    let lang = lang.unwrap_or_else(|| "en".into());
    let text = text.unwrap_or_default();
    let script = if lang.eq_ignore_ascii_case("auto") && text.trim().is_empty() {
        StyleScript::Latin
    } else {
        transcription_engine::style_script(&lang, &text)
    };
    let resolve = |style: FormatStyle| {
        let v = transcription_engine::style_values(style, script);
        let (unit, amount) = match v.max_words_per_line {
            Some(words) => ("words", words),
            None => ("chars", v.max_chars_per_line.unwrap_or(42)),
        };
        CaptionStyleValues {
            max_lines_per_subtitle: v.lines,
            custom_density_unit: unit,
            amount,
            reading_speed: v.timing.max_chars_per_sec.unwrap_or(0.0),
            min_cue_duration: v.timing.min_duration.unwrap_or(0.0),
            max_cue_duration: v.timing.max_duration.unwrap_or(0.0),
            min_cue_gap: v.timing.min_gap.unwrap_or(0.0),
        }
    };
    CaptionStyles {
        youtube: resolve(FormatStyle::Youtube),
        social: resolve(FormatStyle::Social),
        broadcast: resolve(FormatStyle::Broadcast),
        film: resolve(FormatStyle::Film),
    }
}

#[derive(Debug, Serialize)]
pub struct DensityCharLimits {
    pub less: usize,
    pub standard: usize,
    pub more: usize,
}

/// Max characters per line each density preset resolves to for `lang`
/// ("auto" uses the Latin profile), so the UI can show real numbers.
#[command]
pub fn density_char_limits(lang: String) -> DensityCharLimits {
    let base = PostProcessConfig::for_language(if lang.eq_ignore_ascii_case("auto") {
        "en"
    } else {
        &lang
    });

    let resolve = |density: TextDensity| {
        let mut cfg = base.clone();
        cfg.apply_density(density);
        cfg.max_chars_per_line
    };

    DensityCharLimits {
        less: resolve(TextDensity::Less),
        standard: resolve(TextDensity::Standard),
        more: resolve(TextDensity::More),
    }
}

#[cfg(test)]
#[test]
fn concurrent_job_cannot_clear_cancellation() {
    let active = tokio::sync::Mutex::new(());
    let cancelled = Mutex::new(false);
    let job = begin_transcription_job(&active, &cancelled).unwrap();
    *cancelled.lock().unwrap() = true;

    assert!(begin_transcription_job(&active, &cancelled).is_err());
    assert!(*cancelled.lock().unwrap());

    drop(job);
    let _next = begin_transcription_job(&active, &cancelled).unwrap();
    assert!(!*cancelled.lock().unwrap());
}

#[cfg(test)]
mod ensure_models_wire_format_tests {
    use super::{EnsureModelsRequest, EnsureModelsResponse};

    // The frontend (`EnsureModelsRequest` / `EnsureModelsResponse` in src/types.ts) uses
    // these exact camelCase names. A mismatch deserializes silently to `None`.
    #[test]
    fn request_reads_camel_case_fields() {
        let request: EnsureModelsRequest = serde_json::from_value(serde_json::json!({
            "model": "small",
            "enableVad": true,
            "enableDiarize": true,
            "enableForcedAlignment": false,
            "maxSpeakers": 9,
            "diarizeBackend": "pyannote",
        }))
        .unwrap();
        assert_eq!(request.enable_vad, Some(true));
        assert_eq!(request.enable_diarize, Some(true));
        assert_eq!(request.enable_forced_alignment, Some(false));
        assert_eq!(request.max_speakers, Some(9));
        assert_eq!(request.diarize_backend.as_deref(), Some("pyannote"));
    }

    #[test]
    fn response_writes_camel_case_fields() {
        let response = EnsureModelsResponse {
            asr_model_path: "asr".into(),
            vad_model_path: Some("vad".into()),
            diarize_segment_path: Some("seg".into()),
            diarize_embedding_path: Some("emb".into()),
            diarize_sortformer_path: Some("sortformer".into()),
            aligner_dir: Some("aligner".into()),
        };
        let json = serde_json::to_value(&response).unwrap();
        for key in [
            "asrModelPath",
            "vadModelPath",
            "diarizeSegmentPath",
            "diarizeEmbeddingPath",
            "diarizeSortformerPath",
            "alignerDir",
        ] {
            assert!(json.get(key).is_some(), "missing {key} in {json}");
        }
    }
}
