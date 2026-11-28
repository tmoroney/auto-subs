use crate::audio_preprocess as audio;
use crate::models::get_cache_dir;
use crate::transcript_types::{ColorModifier, Sample, Segment, Speaker, Transcript, WordTimestamp};
use dirs;
use eyre::Result;
use serde::{Deserialize, Serialize};
use serde_json;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, Runtime, command};
use transcription_engine::{
    Callbacks, CensorStyle, ContentFormatting, DiarizeBackend, Engine, EngineConfig, LabeledProgressFn, PostProcessConfig, ProgressType, SegmentStage,
    Segment as WDSegment, TextCase, TextDensity, TranscribeOptions, process_segments,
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

static NORMALIZED_AUDIO_COUNTER: AtomicU64 = AtomicU64::new(0);

const NORMALIZED_AUDIO_DIR: &str = "normalized-audio";
const NORMALIZED_AUDIO_CACHE_VERSION: &str = "v1";
const NORMALIZED_AUDIO_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);
const NORMALIZED_AUDIO_TMP_MAX_AGE: Duration = Duration::from_secs(60 * 60);
const NORMALIZED_AUDIO_MAX_FILES: usize = 12;
/// Subdirectory of `normalized-audio/` holding one directory per cache entry
/// that a running job is using; see [`NormalizedAudioInUse`].
const NORMALIZED_AUDIO_IN_USE_DIR: &str = "in-use";
const NORMALIZED_AUDIO_IN_USE_HEARTBEAT: Duration = Duration::from_secs(5 * 60);
/// A marker older than this belongs to a job that died without releasing it.
/// Long enough to survive a machine sleeping while a transcription is paused.
const NORMALIZED_AUDIO_IN_USE_STALE_AFTER: Duration = Duration::from_secs(60 * 60);

fn normalized_audio_dir(cache_dir: &Path) -> PathBuf {
    cache_dir.join(NORMALIZED_AUDIO_DIR)
}

fn normalized_in_use_dir(cache_dir: &Path) -> PathBuf {
    normalized_audio_dir(cache_dir).join(NORMALIZED_AUDIO_IN_USE_DIR)
}

/// Whether the file already has the mono/16 kHz/16-bit PCM WAV shape that
/// whisper-diarize-rs expects. Reading just the header avoids launching FFmpeg
/// for files AutoSubs produced itself, or for users who export exactly that
/// format.
fn is_normalized_wav(path: &Path) -> bool {
    let Ok(reader) = hound::WavReader::open(path) else {
        return false;
    };
    let spec = reader.spec();
    spec.channels == 1
        && spec.sample_rate == 16_000
        && spec.bits_per_sample == 16
        && spec.sample_format == hound::SampleFormat::Int
}

fn should_normalize(source: &Path, additional_ffmpeg_args: Option<&[String]>) -> bool {
    if additional_ffmpeg_args.is_some_and(|args| !args.is_empty()) {
        return true;
    }
    !is_normalized_wav(source)
}

/// Cache path keyed by the source file identity, its metadata, and any extra
/// FFmpeg arguments. Including the cache version invalidates outputs when the
/// normalization recipe changes.
fn normalized_cache_path(
    cache_dir: &Path,
    source: &Path,
    additional_ffmpeg_args: Option<&[String]>,
) -> std::io::Result<PathBuf> {
    let metadata = fs::metadata(source)?;
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    NORMALIZED_AUDIO_CACHE_VERSION.hash(&mut hasher);
    source.hash(&mut hasher);
    metadata.len().hash(&mut hasher);
    if let Ok(modified) = metadata.modified()
        && let Ok(since_epoch) = modified.duration_since(UNIX_EPOCH)
    {
        since_epoch.as_nanos().hash(&mut hasher);
    }
    additional_ffmpeg_args.hash(&mut hasher);
    Ok(normalized_audio_dir(cache_dir).join(format!("{:016x}.wav", hasher.finish())))
}

fn normalized_temp_path(output: &Path) -> PathBuf {
    let counter = NORMALIZED_AUDIO_COUNTER.fetch_add(1, Ordering::Relaxed);
    let name = output
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("normalized_audio.wav");
    output.with_file_name(format!(
        ".{name}.{}.{}.tmp",
        std::process::id(),
        counter
    ))
}

/// Publish a completed FFmpeg output. A concurrent request for the same source
/// may have already published the same cache entry; in that case the existing
/// complete file wins and our temp file is discarded.
fn publish_normalized_audio(temp: &Path, destination: &Path) -> std::io::Result<()> {
    if fs::rename(temp, destination).is_ok() {
        return Ok(());
    }
    if is_normalized_wav(destination) {
        let _ = fs::remove_file(temp);
        return Ok(());
    }
    match fs::remove_file(destination) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    fs::rename(temp, destination)
}

fn age_of(modified: SystemTime, now: SystemTime) -> Duration {
    now.duration_since(modified).unwrap_or_default()
}

fn write_in_use_marker(marker: &Path) {
    if let Err(error) = fs::write(marker, std::process::id().to_string()) {
        tracing::warn!(
            "normalized audio: could not refresh in-use marker {}: {error}",
            marker.display()
        );
    }
}

/// Keeps a cache entry alive for as long as a job may still open it.
///
/// The normalized-audio cache is shared by the GUI and every CLI process, and
/// each of them prunes it at startup. Without a marker, a job that reused an
/// older entry could lose the WAV to another process' cleanup while it is still
/// downloading or loading a model: the engine only reads the file afterwards
/// (`Engine::transcribe_audio`). Starting cleanup before the job's own work only
/// protects entries this process just created, not ones it reused.
///
/// Each owner writes `normalized-audio/in-use/<wav name>/<pid>.<counter>` and a
/// heartbeat thread refreshes it, so a transcription that runs for hours cannot
/// outlive its own protection. Cleanup skips entries with a fresh marker and
/// reaps markers left behind by a process that died.
struct NormalizedAudioInUse {
    marker: PathBuf,
    owner_dir: PathBuf,
    stop: Option<std::sync::mpsc::Sender<()>>,
    heartbeat: Option<std::thread::JoinHandle<()>>,
}

impl NormalizedAudioInUse {
    /// Best effort: if the marker cannot be created the job still runs, it just
    /// falls back to the previous unprotected behaviour.
    fn acquire(cache_file: &Path) -> Option<Self> {
        let name = cache_file.file_name()?;
        let owner_dir = cache_file
            .parent()?
            .join(NORMALIZED_AUDIO_IN_USE_DIR)
            .join(name);
        if let Err(error) = fs::create_dir_all(&owner_dir) {
            tracing::warn!(
                "normalized audio: could not create in-use marker dir {}: {error}",
                owner_dir.display()
            );
            return None;
        }

        let counter = NORMALIZED_AUDIO_COUNTER.fetch_add(1, Ordering::Relaxed);
        let marker = owner_dir.join(format!("{}.{}", std::process::id(), counter));
        write_in_use_marker(&marker);

        let (stop, stop_rx) = std::sync::mpsc::channel::<()>();
        let heartbeat_marker = marker.clone();
        let heartbeat = std::thread::Builder::new()
            .name("normalized-audio-in-use".into())
            .spawn(move || {
                while let Err(std::sync::mpsc::RecvTimeoutError::Timeout) =
                    stop_rx.recv_timeout(NORMALIZED_AUDIO_IN_USE_HEARTBEAT)
                {
                    write_in_use_marker(&heartbeat_marker);
                }
            });
        let heartbeat = match heartbeat {
            Ok(handle) => Some(handle),
            Err(error) => {
                tracing::warn!("normalized audio: could not start in-use heartbeat: {error}");
                None
            }
        };

        Some(Self {
            marker,
            owner_dir,
            stop: Some(stop),
            heartbeat,
        })
    }
}

impl Drop for NormalizedAudioInUse {
    fn drop(&mut self) {
        // Close the channel before deleting the marker so the heartbeat cannot
        // recreate it after we are gone.
        drop(self.stop.take());
        if let Some(handle) = self.heartbeat.take() {
            let _ = handle.join();
        }
        let _ = fs::remove_file(&self.marker);
        // Only succeeds once no other job shares this entry; otherwise cleanup
        // reaps the directory later.
        let _ = fs::remove_dir(&self.owner_dir);
    }
}

/// Whether this entry is leased by a running job. Used as a last check right
/// before deleting, because a job can take its lease after cleanup scanned the
/// directory; stale markers are reaped by [`live_in_use_entries`].
fn entry_is_leased(cache_file: &Path, now: SystemTime) -> bool {
    let (Some(parent), Some(name)) = (cache_file.parent(), cache_file.file_name()) else {
        return false;
    };
    let Ok(markers) = fs::read_dir(parent.join(NORMALIZED_AUDIO_IN_USE_DIR).join(name)) else {
        return false;
    };
    markers.flatten().any(|marker| {
        marker
            .metadata()
            .and_then(|metadata| metadata.modified())
            .map(|modified| age_of(modified, now) <= NORMALIZED_AUDIO_IN_USE_STALE_AFTER)
            .unwrap_or(false)
    })
}

/// Cache entries a running job is using, keyed by WAV file name. Stale markers
/// (their owner crashed) are removed so those entries can be pruned again.
fn live_in_use_entries(cache_dir: &Path, now: SystemTime) -> std::collections::HashSet<String> {
    let mut live = std::collections::HashSet::new();
    let Ok(owners) = fs::read_dir(normalized_in_use_dir(cache_dir)) else {
        return live;
    };

    for owner in owners.flatten() {
        let owner_path = owner.path();
        if !owner_path.is_dir() {
            continue;
        }
        let Some(name) = owner_path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };

        let mut has_live_marker = false;
        if let Ok(markers) = fs::read_dir(&owner_path) {
            for marker in markers.flatten() {
                let modified = marker
                    .metadata()
                    .and_then(|metadata| metadata.modified())
                    .unwrap_or(UNIX_EPOCH);
                if age_of(modified, now) <= NORMALIZED_AUDIO_IN_USE_STALE_AFTER {
                    has_live_marker = true;
                } else {
                    let _ = fs::remove_file(marker.path());
                }
            }
        }

        if has_live_marker {
            live.insert(name.to_owned());
        } else {
            let _ = fs::remove_dir(&owner_path);
        }
    }

    live
}

/// Remove stale cache entries and legacy single-file normalizations. Runs at
/// startup so a long-lived cache cannot grow without bound; the most recent
/// entries survive to keep repeated transcriptions fast, and entries another
/// process is still using are left alone.
pub fn cleanup_normalized_audio_cache(cache_dir: &Path) {
    let now = SystemTime::now();
    let dir = normalized_audio_dir(cache_dir);
    let in_use = live_in_use_entries(cache_dir, now);
    let mut retained: Vec<(SystemTime, PathBuf)> = Vec::new();

    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = path.file_name().and_then(|name| name.to_str()).unwrap_or("");
            let is_temp = name.ends_with(".tmp");
            if !is_temp && path.extension().and_then(|ext| ext.to_str()) != Some("wav") {
                continue;
            }
            let modified = entry
                .metadata()
                .and_then(|metadata| metadata.modified())
                .unwrap_or(UNIX_EPOCH);
            if is_temp {
                if age_of(modified, now) > NORMALIZED_AUDIO_TMP_MAX_AGE {
                    let _ = fs::remove_file(&path);
                }
            } else if in_use.contains(name) {
                // A running job may be about to open this entry, so neither the
                // age rule nor the file cap may take it away.
                tracing::debug!("normalized audio: keeping {} (in use)", path.display());
            } else if age_of(modified, now) > NORMALIZED_AUDIO_MAX_AGE {
                // Re-check at the last moment: a job can lease the entry after
                // `live_in_use_entries` ran.
                if !entry_is_leased(&path, now) {
                    let _ = fs::remove_file(&path);
                }
            } else {
                retained.push((modified, path));
            }
        }
    }

    if retained.len() > NORMALIZED_AUDIO_MAX_FILES {
        retained.sort_by_key(|(modified, _)| *modified);
        let remove_count = retained.len() - NORMALIZED_AUDIO_MAX_FILES;
        for (_, path) in retained.into_iter().take(remove_count) {
            if entry_is_leased(&path, now) {
                continue;
            }
            let _ = fs::remove_file(path);
        }
    }

    // Pre-Phase-2 builds wrote `normalized_audio.wav` and (in tests)
    // `normalized_audio_<n>.wav` directly into the cache root.
    if let Ok(entries) = fs::read_dir(cache_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with("normalized_audio") && name.ends_with(".wav") {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

// Utility function for rounding to n decimal places
fn round_to_places(val: f64, places: u32) -> f64 {
    let factor = 10f64.powi(places as i32);
    (val * factor).trunc() / factor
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
    pub max_speakers: Option<usize>,
    /// "sortformer" (default) or "pyannote"; see `transcription_engine::DiarizeBackend`.
    pub diarize_backend: Option<String>,
    pub density: Option<TextDensity>,
    pub max_lines: Option<usize>,
    pub custom_max_chars_per_line: Option<usize>,
    pub custom_max_words_per_line: Option<usize>,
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
pub async fn ensure_models<R: Runtime>(
    app: AppHandle<R>,
    request: EnsureModelsRequest,
) -> Result<EnsureModelsResponse, String> {
    use transcription_engine::Engine;

    let cache_dir = get_cache_dir(app.clone()).map_err(|e| format!("Failed to get cache directory: {e}"))?;
    let engine = Engine::new(EngineConfig {
        cache_dir,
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

    // Reset progress and cancellation state
    if let Ok(mut queue) = PROGRESS_QUEUE.lock() {
        queue.clear();
    }
    if let Ok(mut should_cancel) = SHOULD_CANCEL.lock() {
        *should_cancel = false;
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

    // --- Audio Normalization (only task left in app before passing to crate) ---
    report_progress(0, ProgressType::Prepare, "progressSteps.prepare.normalize");

    let source_audio: PathBuf = options.audio_path.clone().into();
    // Hold the in-use lease for the whole run: another AutoSubs process (GUI or
    // CLI) prunes this shared cache at startup, and the engine only opens the
    // WAV after it has downloaded and loaded its models.
    let (audio_path, _audio_in_use) = if should_normalize(&source_audio, None) {
        let (path, in_use) = create_normalized_audio(app.clone(), source_audio.clone(), None)
            .await
            .map_err(|e| {
                tracing::error!("audio normalization failed: {}", e);
                format!("Failed to normalize audio: {}", e)
            })?;
        (path, in_use)
    } else {
        tracing::info!(
            "audio normalization skipped: {} is already mono 16 kHz PCM16 WAV",
            source_audio.display()
        );
        (source_audio, None)
    };

    report_progress(100, ProgressType::Prepare, "progressSteps.prepare.normalize");
    tracing::debug!("normalized audio path: {}", audio_path.display());

    // Clone app handle for segment callback and wrap in Arc for thread-safe sharing
    let segment_emit_app = Arc::new(app.clone());
    let segment_emit_app_clone = Arc::clone(&segment_emit_app);

    // Run transcription using the whisper-diarize-rs crate (it's async)
    let model_name_for_log = options.model.clone();
    let enable_diarize_for_log = options.enable_diarize.unwrap_or(false);
    let enable_alignment_for_log =
        options.enable_forced_alignment.unwrap_or(false) && !options.translate.unwrap_or(false);
    let res = async move {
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
        };

        // Run transcription.
        // `raw_segments` preserves the engine's pre-formatting word data (used as
        // `originalSegments` for reformatting). `segments` are fully formatted for display.
        //
        // Inference is CPU-bound and synchronous inside the engine, so run the
        // whole pipeline on a blocking task. Awaiting it from the async runtime
        // would pin a worker thread for the duration of a long transcription and
        // starve the progress emitter, Adobe bridge and other Tauri commands.
        tracing::info!("transcription pipeline started");
        let runtime = tokio::runtime::Handle::current();
        let engine_audio_path = audio_path.to_string_lossy().into_owned();
        let engine_result = tokio::task::spawn_blocking(move || {
            runtime.block_on(engine.transcribe_audio(
                &engine_audio_path,
                transcribe_options,
                options.max_lines, // max_lines
                options.density, // density
                options.custom_max_chars_per_line, // custom_max_chars_per_line
                options.custom_max_words_per_line, // custom_max_words_per_line
                Some(content_formatting),
                Some(callbacks),
            ))
        })
        .await
        .map_err(|e| format!("Transcription task failed: {e}"))?;

        let (raw_segments, segments, output_language) = engine_result.map_err(|e| {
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
            segments,
            original_segments: app_raw_segments,
            speakers,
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

pub async fn create_normalized_audio<R: Runtime>(
    app: AppHandle<R>,
    source: PathBuf,
    additional_ffmpeg_args: Option<Vec<String>>,
) -> Result<(PathBuf, Option<NormalizedAudioInUse>)> {
    // Expand ~ to home directory (Windows doesn't expand tilde natively)
    let source = expand_tilde(source);
    tracing::info!("audio normalization: start input={}", source.display());

    if !should_normalize(&source, additional_ffmpeg_args.as_deref()) {
        tracing::info!(
            "audio normalization: source is already normalized, reusing {}",
            source.display()
        );
        return Ok((source, None));
    }

    let path_resolver = app.path();

    let cache_dir = path_resolver
        .app_cache_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let out_path = normalized_cache_path(&cache_dir, &source, additional_ffmpeg_args.as_deref())
        .map_err(|e| eyre::eyre!("could not key normalized audio cache: {}", e))?;

    if is_normalized_wav(&out_path) {
        tracing::info!("audio normalization: cache hit {}", out_path.display());
        let in_use = NormalizedAudioInUse::acquire(&out_path);
        return Ok((out_path, in_use));
    }

    fs::create_dir_all(normalized_audio_dir(&cache_dir))
        .map_err(|e| eyre::eyre!("could not create normalized audio cache: {}", e))?;
    let tmp_path = normalized_temp_path(&out_path);

    tracing::info!("Normalizing audio to path: {}", out_path.display());
    if let Err(e) = audio::normalize(
        app,
        source,
        tmp_path.clone(),
        additional_ffmpeg_args,
    )
    .await
    {
        let _ = fs::remove_file(&tmp_path);
        return Err(eyre::eyre!("{}", e));
    }

    publish_normalized_audio(&tmp_path, &out_path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        eyre::eyre!(
            "could not publish normalized audio {}: {}",
            out_path.display(),
            e
        )
    })?;

    let in_use = NormalizedAudioInUse::acquire(&out_path);
    Ok((out_path, in_use))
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
    pub max_lines: Option<usize>,
    pub text_density: Option<String>,
    pub custom_max_chars_per_line: Option<usize>,
    pub custom_max_words_per_line: Option<usize>,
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
    let mut config = if lang.eq_ignore_ascii_case("auto") {
        let text = engine_segments
            .iter()
            .map(|segment| segment.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        PostProcessConfig::for_text(&text)
    } else {
        PostProcessConfig::for_language(lang)
    };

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

    // Run the formatting engine
    let formatted = process_segments(&engine_segments, &config);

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

#[cfg(test)]
mod normalized_audio_cache_tests {
    use super::*;
    use hound::{SampleFormat, WavSpec, WavWriter};
    use std::sync::{Arc, Barrier};
    use tempfile::tempdir;

    fn write_wav(path: &Path, channels: u16, sample_rate: u32, bits: u16) {
        let spec = WavSpec {
            channels,
            sample_rate,
            bits_per_sample: bits,
            sample_format: SampleFormat::Int,
        };
        let mut writer = WavWriter::create(path, spec).unwrap();
        for _ in 0..sample_rate {
            writer.write_sample(0i16).unwrap();
        }
        writer.finalize().unwrap();
    }

    fn set_modified(path: &Path, modified: SystemTime) {
        let file = fs::OpenOptions::new().write(true).open(path).unwrap();
        file.set_modified(modified).unwrap();
    }

    #[test]
    fn probe_requires_mono_16k_pcm16() {
        let dir = tempdir().unwrap();
        let valid = dir.path().join("valid.wav");
        write_wav(&valid, 1, 16_000, 16);
        assert!(is_normalized_wav(&valid));

        let stereo = dir.path().join("stereo.wav");
        write_wav(&stereo, 2, 16_000, 16);
        assert!(!is_normalized_wav(&stereo));

        let wrong_rate = dir.path().join("48k.wav");
        write_wav(&wrong_rate, 1, 48_000, 16);
        assert!(!is_normalized_wav(&wrong_rate));
    }

    #[test]
    fn already_normalized_sources_skip_ffmpeg_unless_args_are_added() {
        let dir = tempdir().unwrap();
        let valid = dir.path().join("valid.wav");
        write_wav(&valid, 1, 16_000, 16);

        assert!(!should_normalize(&valid, None));
        let args = vec!["-af".to_string(), "loudnorm".to_string()];
        assert!(should_normalize(&valid, Some(&args)));
    }

    #[test]
    fn cache_key_tracks_source_and_arguments() {
        let dir = tempdir().unwrap();
        let first = dir.path().join("first.wav");
        let second = dir.path().join("second.wav");
        write_wav(&first, 1, 16_000, 16);
        write_wav(&second, 1, 16_000, 16);

        let base = normalized_cache_path(dir.path(), &first, None).unwrap();
        assert_ne!(base, normalized_cache_path(dir.path(), &second, None).unwrap());

        let args = vec!["-af".to_string(), "loudnorm".to_string()];
        assert_ne!(base, normalized_cache_path(dir.path(), &first, Some(&args)).unwrap());
    }

    #[test]
    fn concurrent_publishers_leave_a_complete_cached_file() {
        let dir = tempdir().unwrap();
        let destination = dir.path().join("shared.wav");
        let barrier = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();

        for index in 0..2 {
            let temp = dir.path().join(format!("temp-{index}.wav"));
            write_wav(&temp, 1, 16_000, 16);
            let destination = destination.clone();
            let barrier = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                barrier.wait();
                publish_normalized_audio(&temp, &destination)
            }));
        }

        for handle in handles {
            assert!(handle.join().unwrap().is_ok());
        }
        assert!(is_normalized_wav(&destination));
    }

    #[test]
    fn cleanup_removes_legacy_files_and_caps_cache_size() {
        let dir = tempdir().unwrap();
        let cache = normalized_audio_dir(dir.path());
        fs::create_dir_all(&cache).unwrap();

        for index in 0..(NORMALIZED_AUDIO_MAX_FILES + 3) {
            write_wav(&cache.join(format!("{index}.wav")), 1, 16_000, 16);
        }
        let legacy = dir.path().join("normalized_audio.wav");
        fs::write(&legacy, b"legacy").unwrap();

        cleanup_normalized_audio_cache(dir.path());

        let remaining = fs::read_dir(&cache)
            .unwrap()
            .flatten()
            .filter(|entry| entry.path().extension().and_then(|ext| ext.to_str()) == Some("wav"))
            .count();
        assert!(remaining <= NORMALIZED_AUDIO_MAX_FILES);
        assert!(!legacy.exists());
    }

    #[test]
    fn cleanup_keeps_entries_a_running_job_still_uses() {
        let dir = tempdir().unwrap();
        let cache = normalized_audio_dir(dir.path());
        fs::create_dir_all(&cache).unwrap();
        let now = SystemTime::now();

        let mut paths = Vec::new();
        for index in 0..(NORMALIZED_AUDIO_MAX_FILES + 3) {
            let path = cache.join(format!("{index}.wav"));
            write_wav(&path, 1, 16_000, 16);
            set_modified(&path, now - Duration::from_secs(1_000 - index as u64));
            paths.push(path);
        }
        // Old enough for the age rule *and* the oldest entry, so the file cap
        // would pick it too.
        set_modified(
            &paths[0],
            now - NORMALIZED_AUDIO_MAX_AGE - Duration::from_secs(60),
        );

        let lease = NormalizedAudioInUse::acquire(&paths[0]).unwrap();
        cleanup_normalized_audio_cache(dir.path());

        assert!(paths[0].exists(), "in-use entry must survive cleanup");
        assert!(!paths[1].exists(), "cleanup must still prune idle entries");
        assert!(!paths[2].exists());

        let remaining = fs::read_dir(&cache)
            .unwrap()
            .flatten()
            .filter(|entry| entry.path().extension().and_then(|ext| ext.to_str()) == Some("wav"))
            .count();
        // The capped entries plus the one that is protected by the lease.
        assert_eq!(remaining, NORMALIZED_AUDIO_MAX_FILES + 1);

        let markers = fs::read_dir(normalized_in_use_dir(dir.path()).join("0.wav"))
            .unwrap()
            .count();
        assert_eq!(markers, 1, "live marker must survive cleanup");

        drop(lease);
    }

    #[test]
    fn cleanup_reaps_stale_in_use_markers() {
        let dir = tempdir().unwrap();
        let cache = normalized_audio_dir(dir.path());
        fs::create_dir_all(&cache).unwrap();

        let path = cache.join("stale.wav");
        write_wav(&path, 1, 16_000, 16);
        set_modified(
            &path,
            SystemTime::now() - NORMALIZED_AUDIO_MAX_AGE - Duration::from_secs(60),
        );

        // A crashed process left its marker behind long ago.
        let owner_dir = normalized_in_use_dir(dir.path()).join("stale.wav");
        fs::create_dir_all(&owner_dir).unwrap();
        let marker = owner_dir.join(format!("{}.0", std::process::id()));
        fs::write(&marker, b"crashed").unwrap();
        set_modified(
            &marker,
            SystemTime::now() - NORMALIZED_AUDIO_IN_USE_STALE_AFTER - Duration::from_secs(60),
        );

        cleanup_normalized_audio_cache(dir.path());

        assert!(!marker.exists());
        assert!(!owner_dir.exists());
        assert!(!path.exists(), "stale marker must stop protecting the entry");
    }

    #[test]
    fn dropping_the_lease_releases_the_entry() {
        let dir = tempdir().unwrap();
        let cache = normalized_audio_dir(dir.path());
        fs::create_dir_all(&cache).unwrap();
        let path = cache.join("leased.wav");
        write_wav(&path, 1, 16_000, 16);

        let owner_dir = normalized_in_use_dir(dir.path()).join("leased.wav");
        let lease = NormalizedAudioInUse::acquire(&path).unwrap();
        assert!(owner_dir.is_dir());
        assert_eq!(fs::read_dir(&owner_dir).unwrap().count(), 1);
        assert!(entry_is_leased(&path, SystemTime::now()));

        drop(lease);

        assert!(!entry_is_leased(&path, SystemTime::now()));
        assert!(!owner_dir.exists());
    }
}
