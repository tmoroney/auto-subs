use crate::manifest::{self, Engine as MEngine, FileEntry, FileSpec, ModelEntry, Source};
use crate::types::{LabeledProgressFn, ProgressType};
use eyre::{bail, eyre, Context, Result};
use hf_hub::api::tokio::{Api, ApiBuilder, ApiError, Progress as HubProgress};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime};
use tokio_util::sync::CancellationToken;
use once_cell::sync::Lazy;

const WHISPER_REPO_ID: &str = "ggerganov/whisper.cpp";
// Diarization repo/files/id now come from the manifest (`manifest::diarize()`).

// Number of automatic retries (with exponential backoff + HTTP Range resume, handled
// internally by hf-hub) for transient network errors while downloading a model.
const HUB_DOWNLOAD_MAX_RETRIES: usize = 3;

// How long `download_with_stall_watchdog` waits without any download progress
// before giving up and reporting a stall (see its doc comment for rationale).
const STALL_TIMEOUT_SECS: u64 = 90;

// Global download state to ensure only one download runs at a time
static ACTIVE_DOWNLOAD: Lazy<Mutex<Option<Arc<CancellationToken>>>> = Lazy::new(|| Mutex::new(None));

// Lightweight async progress adapter for hf-hub. It only records byte counters into
// shared atomics; the actual percentage callback + cancellation handling happens on
// the polling side, which is free to hold borrowed closures.
#[derive(Clone)]
struct ChannelProgress {
    current: Arc<AtomicUsize>,
    total: Arc<AtomicUsize>,
    // Set once hf-hub's `init` callback fires, i.e. once the HTTP response headers have
    // actually been received. Lets the polling side tell "still establishing the
    // connection" apart from "connected but no data flowing", so the stall-timeout clock
    // can be reset to give a full, fresh budget for genuine data stalls instead of also
    // being consumed by slow connection setup.
    connected: Arc<AtomicBool>,
}

impl HubProgress for ChannelProgress {
    async fn init(&mut self, size: usize, _filename: &str) {
        self.total.store(size, Ordering::Relaxed);
        self.current.store(0, Ordering::Relaxed);
        self.connected.store(true, Ordering::Relaxed);
    }

    async fn update(&mut self, size: usize) {
        self.current.fetch_add(size, Ordering::Relaxed);
    }

    async fn finish(&mut self) {
        // intentionally no-op; caller will manage final 100% emission if needed
    }
}

pub struct ModelManager {
    cache_dir: PathBuf,
}

impl ModelManager {
    pub fn new(cache_dir: PathBuf) -> Self {
        Self { cache_dir }
    }

    fn model_cache_dir(&self) -> Result<PathBuf> {
        let dir = self.cache_dir.clone();
        if !dir.exists() {
            fs::create_dir_all(&dir).context("Failed to create model cache directory")?;
        }
        Ok(dir)
    }


    // ---- Public API ----
    pub async fn ensure_whisper_model(
        &self,
        model: &str,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
    ) -> Result<PathBuf> {
        // Early cancellation
        if let Some(is_cancelled) = is_cancelled {
            if is_cancelled() {
                self.cleanup_stale_locks().ok();
                bail!("Model download cancelled");
            }
        }

        let filename = format!("ggml-{model}.bin");

        // On macOS with CoreML feature, main model is 0-70%; otherwise 0-100%
        #[cfg(feature = "coreml")]
        let needs_coreml = cfg!(target_os = "macos");
        #[cfg(not(feature = "coreml"))]
        let needs_coreml = false;

        let model_path = if needs_coreml {
            // 0..70 for main model
            self.ensure_hub_model(
                "ggerganov/whisper.cpp",
                &filename,
                progress,
                is_cancelled,
                0.0,
                70.0,
                "progressSteps.prepare.asr",
            )
            .await?
        } else {
            self.ensure_hub_model(
                "ggerganov/whisper.cpp",
                &filename,
                progress,
                is_cancelled,
                0.0,
                100.0,
                "progressSteps.prepare.asr",
            )
            .await?
        };

        // If enabled, fetch CoreML encoder as well (zip then extract)
        #[cfg(feature = "coreml")]
        {
            if cfg!(target_os = "macos") {
                let coreml_file = format!("ggml-{}-encoder.mlmodelc.zip", model);

                // Fast path: if the extracted CoreML encoder directory already exists in cache,
                // skip downloading the zip entirely.
                let extracted_name = coreml_file.trim_end_matches(".zip");
                if let Ok(cache_root) = self.model_cache_dir() {
                    let base = cache_root
                        .join("models--ggerganov--whisper.cpp")
                        .join("snapshots");
                    if base.exists() {
                        if let Ok(entries) = fs::read_dir(&base) {
                            for entry in entries.flatten() {
                                let snap = entry.path();
                                if !snap.is_dir() { continue; }
                                let extracted_path = snap.join(extracted_name);
                                if extracted_path.exists() {
                                    // Do NOT emit progress here to avoid starting progress
                                    // when everything is already cached.
                                    return Ok(model_path);
                                }
                            }
                        }
                    }
                }

                // 70..90 for the CoreML archive download. If it fails (e.g., network), log and continue
                // with the main model instead of failing the entire operation.
                let coreml_zip_path = match self
                    .ensure_hub_model(
                        "ggerganov/whisper.cpp",
                        &coreml_file,
                        progress,
                        is_cancelled,
                        70.0,
                        20.0,
                        "progressSteps.prepare.asr",
                    )
                    .await
                {
                    Ok(p) => p,
                    Err(e) => {
                        tracing::warn!(
                            "Warning: CoreML encoder download failed ({}). Proceeding without CoreML encoder.",
                            e
                        );
                        if let Some(cb) = progress { cb(100, ProgressType::Prepare, "progressSteps.prepare.asr"); }
                        return Ok(model_path);
                    }
                };

                // Progress at 90% (download done, start extracting)
                if let Some(cb) = progress { cb(90, ProgressType::Prepare, "progressSteps.prepare.asr"); }

                // Extract to same directory as the cached zip
                let extract_dir = coreml_zip_path
                    .parent()
                    .ok_or_else(|| eyre!("Failed to get parent directory for CoreML zip"))?;
                let extracted_name = coreml_file.trim_end_matches(".zip");
                let extracted_path = extract_dir.join(extracted_name);

                if !extracted_path.exists() {
                    let file = fs::File::open(&coreml_zip_path)
                        .context("Failed to open CoreML zip")?;
                    let mut archive = zip::ZipArchive::new(file)
                        .context("Failed to read CoreML zip archive")?;

                    let total = archive.len() as u64;
                    let mut count = 0u64;
                    for i in 0..archive.len() {
                        let mut file = archive.by_index(i).context("Failed to access zip entry")?;
                        let outpath = match file.enclosed_name() {
                            Some(path) => extract_dir.join(path),
                            None => continue,
                        };
                        if (&*file.name()).ends_with('/') {
                            fs::create_dir_all(&outpath).ok();
                        } else {
                            if let Some(p) = outpath.parent() { fs::create_dir_all(p).ok(); }
                            let mut outfile = fs::File::create(&outpath)
                                .context("Failed to create extracted file")?;
                            std::io::copy(&mut file, &mut outfile)
                                .context("Failed to extract file")?;
                        }
                        count += 1;
                        if let Some(cb) = progress {
                            let pct = 90.0 + (count as f32 / total as f32) * 10.0;
                            cb(pct as i32, ProgressType::Prepare, "progressSteps.prepare.asr");
                        }
                    }

                    // After extraction, delete the zip and its blob target (if symlinked)
                    let _ = remove_snapshot_file_and_blob(&coreml_zip_path);
                }

                // Final completion
                if let Some(cb) = progress { cb(100, ProgressType::Prepare, "progressSteps.prepare.asr"); }
            }
        }

        Ok(model_path)
    }


    /// Generic entry point: ensure the model described by a manifest entry is
    /// present in the cache, downloading if needed, and return the directory (or
    /// model dir) to hand to the engine loader.
    ///
    /// Dispatches on the manifest `source` to one of three strategies:
    /// whisper-ggml (single `.bin` + optional CoreML); an hf-hub snapshot of
    /// repo-relative files kept in place (Parakeet, Cohere, and other engines
    /// whose loader reads one repo's flat layout); or a flattened per-model
    /// directory that downloads each file to a chosen name and (optionally) from
    /// a different repo (Moonshine, Canary's cross-repo `nemo128.onnx`).
    pub async fn ensure_model(
        &self,
        entry: &ModelEntry,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
    ) -> Result<PathBuf> {
        match &entry.source {
            Source::WhisperGgml { model } => {
                self.ensure_whisper_model(model, progress, is_cancelled).await
            }
            Source::Hf { repo, files } => {
                if let Some((subdir, _base, key)) = Self::flat_layout(entry) {
                    self.ensure_hf_flat(subdir, &key, repo, files, progress, is_cancelled, "progressSteps.prepare.asr").await
                } else {
                    let paths: Vec<&str> = files.iter().map(|f| f.path()).collect();
                    self.ensure_hf_snapshot(repo, &paths, progress, is_cancelled, "progressSteps.prepare.asr").await
                }
            }
        }
    }

    /// Decide whether a model uses the flattened per-model directory layout, and
    /// if so where it lives: `Some((subdir, base, key))` → `<cache>/<subdir>/<key>`.
    ///
    /// A model needs flattening when any file is renamed/nested or comes from a
    /// different repo. Moonshine keeps its historical `moonshine/<variant>` path;
    /// everything else is keyed by `<engine>/<id>`. `base` is the key before any
    /// pin hash is appended; sibling dirs named `<base>-<sha256>` are superseded
    /// pins of the same model left behind by earlier manifest revisions.
    fn flat_layout(entry: &ModelEntry) -> Option<(&'static str, String, String)> {
        let Source::Hf { repo, files } = &entry.source else {
            return None;
        };
        let needs_flatten = files.iter().any(|f| f.is_renamed() || f.repo().is_some() || f.revision() != "main");
        if !needs_flatten {
            return None;
        }
        let (subdir, base) = match entry.engine {
            MEngine::Moonshine => {
                let variant = entry.moonshine_variant.clone().unwrap_or_else(|| entry.id.clone());
                ("moonshine", variant)
            }
            MEngine::Canary => ("canary", entry.id.clone()),
            MEngine::Gigaam => ("gigaam", entry.id.clone()),
            MEngine::Cohere => ("cohere", entry.id.clone()),
            MEngine::SenseVoice => ("sense_voice", entry.id.clone()),
            MEngine::Parakeet => ("parakeet", entry.id.clone()),
            MEngine::OmniAsr => ("omni_asr", entry.id.clone()),
            MEngine::Whisper => ("whisper", entry.id.clone()),
        };
        let mut key = base.clone();
        if files.iter().any(|file| file.revision() != "main") {
            use sha2::{Digest, Sha256};
            // Readiness, download and deletion all resolve through this key.
            // Pin or file-layout changes therefore cannot reuse stale weights.
            // Existing unpinned models retain their historical cache paths.
            let mut digest = Sha256::new();
            for file in files {
                for value in [file.repo().unwrap_or(repo), file.path(), file.dest(), file.revision()] {
                    digest.update((value.len() as u64).to_le_bytes());
                    digest.update(value.as_bytes());
                }
            }
            key.push('-');
            key.push_str(&format!("{:x}", digest.finalize()));
        }
        Some((subdir, base, key))
    }

    /// Whether `name` is a superseded pin of `base` — `<base>-<64 hex>`, the
    /// shape `flat_layout` produces for manifest files pinned to a non-main
    /// revision. The full-length hex suffix keeps a sibling model whose id
    /// merely starts with `<base>-` (e.g. Moonshine's `tiny` vs `tiny-ar`)
    /// from matching.
    fn is_stale_flat_dir(name: &str, base: &str) -> bool {
        let Some(suffix) = name.strip_prefix(base).and_then(|s| s.strip_prefix('-')) else {
            return false;
        };
        suffix.len() == 64 && suffix.bytes().all(|b| b.is_ascii_hexdigit())
    }

    /// Remove superseded pin dirs for a flat-layout model — siblings of the
    /// current key named `<base>-<sha256>`, written under earlier manifest
    /// revisions. Best-effort: failures are logged, never fatal. Returns true
    /// if anything was removed.
    ///
    /// Only invoked on explicit user deletion: another process sharing this
    /// cache (e.g. an older app version or the CLI running a different manifest)
    /// may still be loading from a superseded pin, so reclaiming them
    /// automatically during `ensure` could pull active files out from under it.
    fn remove_stale_flat_dirs(&self, subdir: &str, base: &str, keep: &str) -> bool {
        let parent = match self.model_cache_dir() {
            Ok(dir) => dir.join(subdir),
            Err(_) => return false,
        };
        let Ok(entries) = fs::read_dir(&parent) else { return false };
        let mut removed = false;
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if name == keep || !Self::is_stale_flat_dir(name, base) {
                continue;
            }
            match fs::remove_dir_all(&path) {
                Ok(()) => {
                    removed = true;
                    tracing::info!("Removed superseded model cache: {}", path.display());
                }
                Err(e) => tracing::warn!(
                    "Failed to remove superseded model cache {}: {}",
                    path.display(),
                    e
                ),
            }
        }
        removed
    }

    /// Download a set of repo-relative files from a HF repo into the hf-hub
    /// snapshot cache and return the snapshot directory containing all of them.
    /// Files keep their repo names. Used by Parakeet and the other NeMo/ONNX
    /// engines whose loaders read a flat directory of known filenames.
    async fn ensure_hf_snapshot(
        &self,
        repo_id: &str,
        required_files: &[&str],
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
        label: &str,
    ) -> Result<PathBuf> {
        // Early cancellation
        if let Some(is_cancelled) = is_cancelled {
            if is_cancelled() {
                self.cleanup_stale_locks().ok();
                bail!("Model download cancelled");
            }
        }

        // Fast path: find a snapshot dir that already contains all required files.
        if let Some(snapshot_dir) = self.find_cached_snapshot_with_files(repo_id, required_files)? {
            if required_files
                .iter()
                .all(|f| validate_model_file(&snapshot_dir.join(f)).is_ok())
            {
                return Ok(snapshot_dir);
            }
        }

        // Download required files sequentially so we can show progress.
        // ensure_hub_model handles caching and no-ops if everything is cached.
        let total = required_files.len() as f32;
        for (idx, filename) in required_files.iter().enumerate() {
            let offset = (idx as f32 / total) * 100.0;
            let scale = (1.0 / total) * 100.0;
            let _ = self
                .ensure_hub_model(
                    repo_id,
                    filename,
                    progress,
                    is_cancelled,
                    offset,
                    scale,
                    label,
                )
                .await?;
        }

        // After downloading, locate a snapshot that contains everything.
        if let Some(snapshot_dir) = self.find_cached_snapshot_with_files(repo_id, required_files)? {
            for f in required_files {
                let p = snapshot_dir.join(f);
                validate_model_file(&p)
                    .with_context(|| format!("Model validation failed for '{f}' from '{repo_id}'"))?;
            }
            if let Some(cb) = progress {
                cb(100, ProgressType::Prepare, label);
            }
            return Ok(snapshot_dir);
        }

        bail!("Failed to locate model snapshot for '{}' after download", repo_id);
    }

    /// Download a set of files into a flat per-model directory
    /// (`<cache>/<subdir>/<key>`), honoring per-file rename/flatten and per-file
    /// repo overrides. Files default to `default_repo` unless a `FileSpec`
    /// specifies its own. Used by Moonshine (nested layout + shared tokenizer)
    /// and Canary (cross-repo `nemo128.onnx` preprocessor).
    async fn ensure_hf_flat(
        &self,
        subdir: &str,
        key: &str,
        default_repo: &str,
        files: &[FileSpec],
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
        label: &str,
    ) -> Result<PathBuf> {
        if let Some(is_cancelled) = is_cancelled {
            if is_cancelled() {
                bail!("Model download cancelled");
            }
        }

        let cache_root = self.model_cache_dir()?;
        let model_dir = cache_root.join(subdir).join(key);
        if !model_dir.exists() {
            fs::create_dir_all(&model_dir).context("Failed to create model directory")?;
        }

        // Fast path: all destination files present and valid.
        if files.iter().all(|f| {
            let p = model_dir.join(f.dest());
            p.exists() && validate_model_file(&p).is_ok()
        }) {
            return Ok(model_dir);
        }

        let hf_endpoint =
            std::env::var("HF_ENDPOINT").unwrap_or_else(|_| "https://huggingface.co".to_string());
        let hf_endpoint = hf_endpoint.trim_end_matches('/');

        let total = files.len() as f32;
        for (idx, file) in files.iter().enumerate() {
            if let Some(is_cancelled) = is_cancelled {
                if is_cancelled() {
                    bail!("Model download cancelled");
                }
            }

            let dest = model_dir.join(file.dest());
            if dest.exists() && validate_model_file(&dest).is_ok() {
                continue;
            }

            let offset = (idx as f32 / total) * 100.0;
            let scale = (1.0 / total) * 100.0;
            if let Some(cb) = progress {
                cb(offset as i32, ProgressType::Prepare, label);
            }

            let repo = file.repo().unwrap_or(default_repo);
            let url = format!("{}/{}/resolve/{}/{}", hf_endpoint, repo, file.revision(), file.path());
            let mut last_pct = offset as i32;
            download_to_with(&dest, &url, is_cancelled, |done, size| {
                let (Some(cb), Some(size)) = (progress, size.filter(|&s| s > 0)) else {
                    return;
                };
                let pct = (offset + scale * (done as f32 / size as f32).min(1.0)) as i32;
                if pct != last_pct {
                    last_pct = pct;
                    cb(pct, ProgressType::Prepare, label);
                }
            })
            .await?;
            validate_model_file(&dest).with_context(|| {
                format!("Model validation failed for '{}' from '{repo}'", file.dest())
            })?;

            if let Some(cb) = progress {
                cb((offset + scale) as i32, ProgressType::Prepare, label);
            }
        }

        if let Some(cb) = progress {
            cb(100, ProgressType::Prepare, label);
        }

        Ok(model_dir)
    }

    /// Ensure the Parakeet model is available. Thin shim over the manifest +
    /// generic [`ensure_model`](Self::ensure_model); kept for current callers.
    pub async fn ensure_parakeet_v3_model(
        &self,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
    ) -> Result<PathBuf> {
        let entry = manifest::get("parakeet")
            .ok_or_else(|| eyre!("'parakeet' is missing from the model manifest"))?;
        self.ensure_model(entry, progress, is_cancelled).await
    }

    /// Ensure a Moonshine model is available. Thin shim over the manifest +
    /// generic [`ensure_model`](Self::ensure_model); kept for current callers.
    pub async fn ensure_moonshine_model(
        &self,
        model: &str,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
    ) -> Result<PathBuf> {
        let entry =
            manifest::get(model).ok_or_else(|| eyre!("Unknown Moonshine model: {}", model))?;
        self.ensure_model(entry, progress, is_cancelled).await
    }

    /// Ensure the Silero VAD model exists locally. If not, download via hf-hub.
    /// Download the Silero VAD model (`ggml-silero-v5.1.2.bin` from `ggml-org/whisper-vad`).
    ///
    /// This uses a direct, timeout-bounded reqwest download instead of the blocking
    /// hf-hub/ureq path. The blocking path has no read timeout, so a stalled connection
    /// (proxy/firewall/AV interfering with the HF CDN) hangs the whole transcription
    /// indefinitely with no error — see issue #530. An async download can be wrapped in
    /// `tokio::time::timeout` and aborted cleanly, turning a silent hang into a
    /// recoverable error.
    pub async fn ensure_vad_model(
        &self,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
    ) -> Result<PathBuf> {
        const VAD_TIMEOUT_SECS: u64 = 120;

        let hf_endpoint = std::env::var("HF_ENDPOINT")
            .unwrap_or_else(|_| "https://huggingface.co".to_string());
        let hf_endpoint = hf_endpoint.trim_end_matches('/');
        let vad = manifest::vad();
        let vad_url = format!(
            "{}/{}/resolve/main/{}",
            hf_endpoint, vad.repo, vad.file
        );

        if let Some(is_cancelled) = is_cancelled {
            if is_cancelled() { bail!("Cancelled"); }
        }

        let dest = self
            .model_cache_dir()?
            .join("vad")
            .join(&vad.file);

        // Fast path: already downloaded and valid — don't touch the network.
        if dest.exists() && validate_model_file(&dest).is_ok() {
            return Ok(dest);
        }

        if let Some(cb) = progress {
            cb(0, ProgressType::Prepare, "progressSteps.prepare.vad");
        }

        match tokio::time::timeout(
            std::time::Duration::from_secs(VAD_TIMEOUT_SECS),
            download_to_with(&dest, &vad_url, is_cancelled, |_, _| {}),
        )
        .await
        {
            Ok(Ok(())) => {}
            Ok(Err(e)) => {
                bail!("Failed to download Silero VAD model: {}", e);
            }
            Err(_) => {
                bail!(
                    "Timed out downloading Silero VAD model after {}s (network stalled). \
                     Check your connection / proxy / firewall and try again.",
                    VAD_TIMEOUT_SECS
                );
            }
        }

        validate_model_file(&dest)
            .with_context(|| format!("Silero VAD model validation failed: {}", dest.display()))?;

        if let Some(cb) = progress {
            cb(100, ProgressType::Prepare, "progressSteps.prepare.vad");
        }
        Ok(dest)
    }

    /// Ensure the speaker-diarization bundle (segmentation + embedding models)
    /// is cached, returning `(segmentation_path, embedding_path)`. Repo and
    /// filenames come from the manifest (`manifest::diarize()`).
    pub async fn ensure_diarize_models(
        &self,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
    ) -> Result<(PathBuf, PathBuf)> {
        if let Some(is_cancelled) = is_cancelled { if is_cancelled() { bail!("Cancelled"); } }

        let d = manifest::diarize();
        let seg_file = d
            .files
            .first()
            .ok_or_else(|| eyre!("diarize manifest is missing the segmentation file"))?;
        let emb_file = d
            .files
            .get(1)
            .ok_or_else(|| eyre!("diarize manifest is missing the embedding file"))?;

        let files: Vec<&str> = d.files.iter().map(|s| s.as_str()).collect();
        // Validate (not just check existence) so a stale/corrupt/partial diarize
        // file left by an interrupted download isn't treated as "already cached",
        // which would suppress the final 100% progress callback after a re-download.
        let had_cached_diarize_bundle = match self.find_cached_snapshot_with_files(&d.repo, &files) {
            Ok(Some(snapshot_dir)) => files.iter().all(|f| validate_model_file(&snapshot_dir.join(f)).is_ok()),
            _ => false,
        };

        // Segmentation model: 0..50% of the diarize download progress.
        let seg_path = self
            .ensure_hub_model(&d.repo, seg_file, progress, is_cancelled, 0.0, 50.0, "progressSteps.prepare.diarize")
            .await?;

        if let Some(is_cancelled) = is_cancelled { if is_cancelled() { bail!("Cancelled"); } }

        // Embedding model: 50..100%.
        let emb_path = self
            .ensure_hub_model(&d.repo, emb_file, progress, is_cancelled, 50.0, 50.0, "progressSteps.prepare.diarize")
            .await?;

        if !had_cached_diarize_bundle {
            if let Some(cb) = progress { cb(100, ProgressType::Prepare, "progressSteps.prepare.diarize"); }
        }
        Ok((seg_path, emb_path))
    }

    /// Ensure the Sortformer diarization model (a single ONNX file) is cached and return
    /// its path. Repo and filename come from the manifest (`manifest::diarize_sortformer()`).
    pub async fn ensure_diarize_sortformer_model(
        &self,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
    ) -> Result<PathBuf> {
        if let Some(is_cancelled) = is_cancelled { if is_cancelled() { bail!("Cancelled"); } }

        let d = manifest::diarize_sortformer();
        let layout = Self::sortformer_layout()?;
        let dir = self
            .ensure_hf_flat(
                layout.subdir,
                &layout.key,
                &d.repo,
                &layout.files,
                progress,
                is_cancelled,
                "progressSteps.prepare.diarize",
            )
            .await?;
        Ok(dir.join(layout.files[0].dest()))
    }

    /// Where the Sortformer model lives: `<cache>/diarize/<id>-<sha256>`, keyed by
    /// repo, path and pinned revision the same way `flat_layout` keys pinned ASR
    /// models, so a revision bump downloads fresh weights instead of reusing old ones.
    fn sortformer_layout() -> Result<SortformerLayout> {
        use sha2::{Digest, Sha256};

        let d = manifest::diarize_sortformer();
        let revision = d.revision.clone().unwrap_or_else(|| "main".to_string());
        let files: Vec<FileSpec> = d
            .files
            .iter()
            .map(|path| {
                FileSpec::Detailed(FileEntry {
                    path: path.clone(),
                    dest: None,
                    repo: None,
                    revision: Some(revision.clone()),
                })
            })
            .collect();
        if files.is_empty() {
            bail!("sortformer manifest entry is missing its model file");
        }

        let mut digest = Sha256::new();
        for file in &files {
            for value in [d.repo.as_str(), file.path(), file.dest(), file.revision()] {
                digest.update((value.len() as u64).to_le_bytes());
                digest.update(value.as_bytes());
            }
        }
        Ok(SortformerLayout {
            subdir: "diarize",
            base: d.id.clone(),
            key: format!("{}-{:x}", d.id, digest.finalize()),
            files,
        })
    }

    pub async fn ensure_aligner_model(
        &self,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
    ) -> Result<PathBuf> {
        let aligner = manifest::aligner();
        let files: Vec<&str> = aligner.files.iter().map(FileSpec::path).collect();
        self.ensure_hf_snapshot(
            &aligner.repo,
            &files,
            progress,
            is_cancelled,
            "progressSteps.prepare.aligner",
        )
        .await
    }

    pub fn delete_whisper_model(&self, model: &str) -> Result<()> {
        let cache_dir = self.model_cache_dir()?;
        if !cache_dir.exists() { return Ok(()); }

        let patterns = vec![
            format!("ggml-{}.bin", model),
            format!("ggml-{}-encoder.mlmodelc", model),
            format!("ggml-{}-encoder.mlmodelc.zip", model),
        ];

        let mut stack = vec![cache_dir];
        let mut deleted_any = false;
        while let Some(dir) = stack.pop() {
            for entry in fs::read_dir(&dir).context("Failed to read cache dir")? {
                let entry = entry?;
                let path = entry.path();
                if path.is_dir() {
                    stack.push(path);
                    continue;
                }
                if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                    if patterns.iter().any(|p| p == name) {
                        // Only remove the symlink, not the blob file
                        // This allows the blob to be reused if the model is downloaded again
                        if path.exists() {
                            let _ = fs::remove_file(&path);
                            deleted_any = true;
                            tracing::info!("Removed model symlink: {}", path.display());
                        }
                    }
                }
            }
        }

        if !deleted_any {
            bail!("No files found for model '{}'", model);
        }
        Ok(())
    }

    /// Delete a flat per-model directory (`<cache>/<subdir>/<key>`) together
    /// with any superseded pin dirs (`<base>-<sha256>`) left behind by earlier
    /// manifest revisions — unreachable through the current key, they would
    /// otherwise be orphaned on disk.
    fn delete_flat_dir(&self, subdir: &str, base: &str, key: &str) -> Result<()> {
        let model_dir = self.model_cache_dir()?.join(subdir).join(key);

        // Delete the requested pin on its own first: a failure on a stale
        // sibling (e.g. a file locked by another process) must not block it.
        let mut removed = false;
        if model_dir.is_dir() {
            fs::remove_dir_all(&model_dir).with_context(|| {
                format!("Failed to delete model directory: {}", model_dir.display())
            })?;
            removed = true;
            tracing::info!("Deleted model: {}", model_dir.display());
        }

        removed |= self.remove_stale_flat_dirs(subdir, base, key);

        if !removed {
            bail!("Model '{}/{}' not found in cache", subdir, key);
        }
        Ok(())
    }

    /// Delete the entire hf-hub cache directory (`models--{owner}--{repo}`) for a
    /// Hugging Face repo. Used for Parakeet and the other snapshot-cached engines.
    fn delete_hf_repo(&self, repo_id: &str) -> Result<()> {
        let cache_dir = self.model_cache_dir()?;
        let mut parts = repo_id.splitn(2, '/');
        let owner = parts.next().unwrap_or("");
        let repo = parts.next().unwrap_or("");
        let repo_dir = cache_dir.join(format!("models--{owner}--{repo}"));
        if !repo_dir.exists() {
            bail!("Model '{}' not found in cache", repo_id);
        }

        fs::remove_dir_all(&repo_dir)
            .with_context(|| format!("Failed to delete model directory: {}", repo_dir.display()))?;
        tracing::info!("Deleted model repo: {}", repo_dir.display());
        Ok(())
    }

    pub fn delete_diarize_model(&self) -> Result<()> {
        self.delete_hf_repo(&manifest::diarize().repo)
    }

    pub fn delete_diarize_sortformer_model(&self) -> Result<()> {
        let layout = Self::sortformer_layout()?;
        self.delete_flat_dir(layout.subdir, &layout.base, &layout.key)
    }

    pub fn cleanup_stale_locks(&self) -> Result<()> {
        let root = self.model_cache_dir()?;
        if !root.exists() { return Ok(()); }

        let mut stack = vec![root];
        while let Some(dir) = stack.pop() {
            // Use symlink_metadata to avoid following dangling symlinks when classifying entries.
            let read = match fs::read_dir(&dir) {
                Ok(r) => r,
                Err(e) => {
                    tracing::warn!("Failed to read {}: {}", dir.display(), e);
                    continue;
                }
            };
            for entry in read {
                let entry = match entry { Ok(e) => e, Err(_) => continue };
                let path = entry.path();
                let md = match fs::symlink_metadata(&path) { Ok(m) => m, Err(_) => continue };
                let ft = md.file_type();

                if ft.is_symlink() {
                    // Remove dangling snapshot symlinks whose blob target no longer exists.
                    // These commonly remain after a partial/cancelled download and cause
                    // hf-hub to fail fast on Windows when it tries to reuse them.
                    let target_exists = fs::metadata(&path).is_ok();
                    if !target_exists {
                        if let Err(e) = fs::remove_file(&path) {
                            tracing::warn!("Failed to remove dangling symlink {}: {}", path.display(), e);
                        }
                    }
                    continue;
                }

                if ft.is_dir() {
                    stack.push(path);
                    continue;
                }

                if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                    // Preserve `.part` files (including hf-hub's `.sync.part`) so partial
                    // downloads can resume across retries instead of restarting from 0.
                    if name.ends_with(".lock") || name.ends_with(".incomplete") {
                        if let Err(e) = fs::remove_file(&path) {
                            // Log but don't fail - some files might be in use
                            tracing::warn!("Failed to remove {}: {}", path.display(), e);
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// List all cached models, driven by the manifest.
    /// Returns the ids of models whose files are present in the cache
    /// (e.g. "tiny", "parakeet", "moonshine-tiny"), plus the diarization model.
    pub fn list_cached_models(&self) -> Result<Vec<String>> {
        let cache_dir = self.model_cache_dir()?;
        if !cache_dir.exists() { return Ok(vec![]); }

        let mut models = std::collections::HashSet::new();

        for entry in &manifest::MANIFEST.models {
            let present = match &entry.source {
                Source::WhisperGgml { model } => {
                    let filename = format!("ggml-{model}.bin");
                    // Validate (not just existence) so a stale/corrupt/partial file left by
                    // a previous interrupted download isn't reported as cached — otherwise
                    // the UI hides the "Download" step and a fresh download silently starts
                    // once transcription begins, with no visible progress.
                    match self.find_cached_snapshot_with_files(WHISPER_REPO_ID, &[filename.as_str()]) {
                        Ok(Some(snapshot_dir)) => validate_model_file(&snapshot_dir.join(&filename)).is_ok(),
                        _ => false,
                    }
                }
                Source::Hf { repo, files } => {
                    if let Some((subdir, _base, key)) = Self::flat_layout(entry) {
                        let dir = cache_dir.join(subdir).join(key);
                        // Validate (not just existence) so partial/too-small files
                        // left by an interrupted download aren't reported as cached.
                        // Mirrors the fast-path check used in `ensure_hf_flat`.
                        files.iter().all(|f| validate_model_file(&dir.join(f.dest())).is_ok())
                    } else {
                        // Validate every file (not just check existence) for the same reason
                        // as above.
                        let paths: Vec<&str> = files.iter().map(|f| f.path()).collect();
                        match self.find_cached_snapshot_with_files(repo, &paths) {
                            Ok(Some(snapshot_dir)) => {
                                paths.iter().all(|p| validate_model_file(&snapshot_dir.join(p)).is_ok())
                            }
                            _ => false,
                        }
                    }
                }
            };
            if present {
                models.insert(entry.id.clone());
            }
        }

        let diarize = manifest::diarize();
        let diarize_files: Vec<&str> = diarize.files.iter().map(|s| s.as_str()).collect();
        // Validate (not just check existence), for the same reason as the model loop above:
        // a stale/corrupt/partial diarization file left by an interrupted download must not
        // be reported as cached.
        if let Ok(Some(snapshot_dir)) = self.find_cached_snapshot_with_files(&diarize.repo, &diarize_files) {
            if diarize_files.iter().all(|f| validate_model_file(&snapshot_dir.join(f)).is_ok()) {
                models.insert(diarize.id.clone());
            }
        }

        if let (Ok(layout), Ok(cache_dir)) = (Self::sortformer_layout(), self.model_cache_dir()) {
            let dir = cache_dir.join(layout.subdir).join(&layout.key);
            if layout.files.iter().all(|f| validate_model_file(&dir.join(f.dest())).is_ok()) {
                models.insert(manifest::diarize_sortformer().id.clone());
            }
        }

        let aligner = manifest::aligner();
        let aligner_files: Vec<&str> = aligner.files.iter().map(FileSpec::path).collect();
        // Same validation as diarize: partial/corrupt aligner files must not be reported
        // as cached, otherwise the UI keeps prompting to download a model that exists.
        if let Ok(Some(snapshot_dir)) = self.find_cached_snapshot_with_files(&aligner.repo, &aligner_files) {
            if aligner_files.iter().all(|f| validate_model_file(&snapshot_dir.join(f)).is_ok()) {
                models.insert(aligner.id.clone());
            }
        }

        let mut result: Vec<String> = models.into_iter().collect();
        result.sort(); // Sort for consistent ordering
        Ok(result)
    }

    /// Delete a cached model by id. Routing is driven by the manifest.
    /// Returns true if successfully deleted, false if it doesn't exist or fails.
    pub fn delete_cached_model(&self, model_name: &str) -> bool {
        if model_name == manifest::diarize().id {
            return self.delete_diarize_model().is_ok();
        }
        if model_name == manifest::diarize_sortformer().id {
            return self.delete_diarize_sortformer_model().is_ok();
        }
        if model_name == manifest::aligner().id {
            return self.delete_hf_repo(&manifest::aligner().repo).is_ok();
        }
        match manifest::get(model_name) {
            Some(entry) => match &entry.source {
                Source::WhisperGgml { model } => self.delete_whisper_model(model).is_ok(),
                Source::Hf { repo, .. } => {
                    if let Some((subdir, base, key)) = Self::flat_layout(entry) {
                        self.delete_flat_dir(subdir, &base, &key).is_ok()
                    } else {
                        self.delete_hf_repo(repo).is_ok()
                    }
                }
            },
            // Unknown id: best-effort whisper symlink removal (legacy behavior).
            None => self.delete_whisper_model(model_name).is_ok(),
        }
    }

    /// Setup for a new download: cancel previous download and create new token.
    fn setup_new_download(&self) -> Result<Arc<CancellationToken>> {
        // Take the previous token and release the lock immediately — we must not hold a
        // std::sync::MutexGuard across any blocking work.
        let old_token = ACTIVE_DOWNLOAD.lock().unwrap().take();

        // Cancel and cleanup previous download if it exists
        if let Some(old_token) = old_token {
            old_token.cancel();
            self.cleanup_stale_locks().ok();
        }

        // Create new token for this download
        let new_token = Arc::new(CancellationToken::new());
        *ACTIVE_DOWNLOAD.lock().unwrap() = Some(new_token.clone());
        Ok(new_token)
    }

    /// Downloads a model file from HuggingFace Hub with caching and progress support.
    /// 
    /// This function ensures only one download runs at a time by:
    /// 1. Cancelling any previous download
    /// 2. Cleaning up partial files from cancelled downloads
    /// 3. Creating a new cancellation token for this download
    async fn ensure_hub_model(
        &self,
        repo_id: &str,
        filename: &str,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
        offset: f32,
        scale: f32,
        label: &str,
    ) -> Result<PathBuf> {
        // Setup: Cancel old download, create new token, cleanup partial files
        let cancel_token = self.setup_new_download()?;
        
        // Early cancellation
        if let Some(is_cancelled) = is_cancelled {
            if is_cancelled() {
                self.cleanup_stale_locks().ok();
                cancel_token.cancel();
                bail!("Download cancelled");
            }
        }

        // Clean up any stale locks and partial files before starting
        self.cleanup_stale_locks().ok();

        let cache_dir = self.model_cache_dir()?;

        // Fast path: if a valid cached file exists under snapshots, return it immediately to avoid
        // hitting the network. We do this conservatively and validate before returning.
        // If a cached file exists but fails validation (corrupted/partial from a previous run or
        // a prior install), purge it before handing control to hf-hub so we don't trip on stale
        // snapshot symlinks / blobs (a common cause of immediate download failures on Windows).
        if let Some(cached) = self.find_cached_file(repo_id, filename)? {
            match validate_model_file(&cached) {
                Ok(()) => {
                    // Do NOT emit progress here; caller requested to only start progress
                    // reporting if a download actually occurs.
                    return Ok(cached);
                }
                Err(e) => {
                    tracing::warn!(
                        "Cached '{}' from '{}' is invalid ({}); removing before re-download",
                        filename, repo_id, e
                    );
                    let _ = remove_snapshot_file_and_blob(&cached);
                    self.cleanup_stale_locks().ok();
                }
            }
        }

        // Check cancellation again before starting download
        if let Some(is_cancelled) = is_cancelled {
            if is_cancelled() {
                self.cleanup_stale_locks().ok();
                bail!("Download cancelled before starting");
            }
        }

        // from_env() reads HF_ENDPOINT (custom HuggingFace mirror) and HF_HOME from the
        // environment. with_cache_dir() overrides HF_HOME so our own cache location is used.
        // If the user has an expired/revoked HuggingFace token on disk, public repos will
        // reject the Authorization header with 401 Unauthorized; `download_hub_attempt`
        // detects that and falls back to an anonymous client.
        let (mut api, mut using_token) = build_hf_api(cache_dir.clone(), true, repo_id)?;

        let mut last_error = None;
        let mut success = None;
        for attempt in 0..=HUB_DOWNLOAD_MAX_RETRIES {
            match self
                .download_hub_attempt(
                    &mut api,
                    &mut using_token,
                    &cache_dir,
                    repo_id,
                    filename,
                    progress,
                    is_cancelled,
                    offset,
                    scale,
                    label,
                    &cancel_token,
                )
                .await
            {
                Ok(path) => {
                    success = Some(path);
                    break;
                }
                Err(e) => {
                    let is_unauth = is_hf_unauthorized(&e);
                    last_error = Some(e);
                    // A cancelled download won't succeed on retry — stop immediately
                    // instead of burning the remaining attempts (each of which would
                    // just re-run cleanup and bail again at the cancellation guard).
                    if cancel_token.is_cancelled() {
                        last_error = Some(eyre!("Model download cancelled"));
                        break;
                    }
                    // If a 401 persists even without a token, retrying with backoff
                    // won't grant access; fail fast.
                    if is_unauth {
                        break;
                    }
                    if attempt < HUB_DOWNLOAD_MAX_RETRIES {
                        self.cleanup_stale_locks().ok();
                        // Give transient network blips a moment to clear before resuming,
                        // but abort the wait immediately if the user cancels.
                        let backoff = std::time::Duration::from_millis(500 * (1u64 << attempt));
                        tokio::select! {
                            _ = cancel_token.cancelled() => {
                                last_error = Some(eyre!("Model download cancelled"));
                                break;
                            }
                            _ = tokio::time::sleep(backoff) => {}
                        }
                    }
                }
            }
        }
        let path = match success {
            Some(path) => path,
            None => {
                // `download_with_stall_watchdog` already attaches the
                // "Failed to download '{filename}' from '{repo_id}'" context, so
                // propagate its error as-is rather than double-wrapping the prefix.
                let err = last_error
                    .take()
                    .expect("download loop should always capture an error before failing");
                return Err(err);
            }
        };

        // Validate the downloaded/cached file; if invalid, remove and retry once
        if let Err(e) = validate_model_file(&path) {
            tracing::warn!(
                "Model file validation failed after initial retrieval ({}). Attempting one re-download...",
                e
            );
            let _ = remove_snapshot_file_and_blob(&path);
            self.cleanup_stale_locks().ok();

            let path2 = self
                .download_hub_attempt(
                    &mut api,
                    &mut using_token,
                    &cache_dir,
                    repo_id,
                    filename,
                    progress,
                    is_cancelled,
                    offset,
                    scale,
                    label,
                    &cancel_token,
                )
                .await
                .with_context(|| format!("Failed to re-download '{filename}' from '{repo_id}'"))?;
            validate_model_file(&path2)
                .with_context(|| format!("Model validation failed for '{filename}' from '{repo_id}'"))?;

            if let Some(cb) = progress { cb((offset + scale) as i32, ProgressType::Prepare, label); }
            return Ok(path2);
        }

        if let Some(cb) = progress { cb((offset + scale) as i32, ProgressType::Prepare, label); }
        Ok(path)
    }

    /// Runs a single hf-hub download attempt. If the request used stored HuggingFace
    /// credentials and was rejected with HTTP 401 Unauthorized (e.g., an expired or
    /// revoked `~/.cache/huggingface/token`), rebuilds `api` without a token and retries
    /// immediately so public model repos still download cleanly.
    #[allow(clippy::too_many_arguments)]
    async fn download_hub_attempt(
        &self,
        api: &mut Api,
        using_token: &mut bool,
        cache_dir: &Path,
        repo_id: &str,
        filename: &str,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
        offset: f32,
        scale: f32,
        label: &str,
        cancel_token: &Arc<CancellationToken>,
    ) -> Result<PathBuf> {
        match self
            .download_with_stall_watchdog(
                api, repo_id, filename, progress, is_cancelled, offset, scale, label, cancel_token,
            )
            .await
        {
            Ok(path) => Ok(path),
            Err(e)
                if !cancel_token.is_cancelled()
                    && !is_cancelled.is_some_and(|f| f())
                    && *using_token
                    && is_hf_unauthorized(&e) =>
            {
                tracing::warn!(
                    "HuggingFace returned 401 Unauthorized for '{}' from '{}'; retrying without stored token",
                    filename, repo_id
                );
                self.cleanup_stale_locks().ok();
                let (anon_api, _) = build_hf_api(cache_dir.to_path_buf(), false, repo_id)?;
                *api = anon_api;
                *using_token = false;
                self.download_with_stall_watchdog(
                    api, repo_id, filename, progress, is_cancelled, offset, scale, label, cancel_token,
                )
                .await
            }
            Err(e) => Err(e),
        }
    }

    /// Runs an async hf-hub download while polling for progress/cancellation/stalls
    /// from the caller. Polling with a stall timeout turns a silent hang into a clear,
    /// recoverable error.
    async fn download_with_stall_watchdog(
        &self,
        api: &Api,
        repo_id: &str,
        filename: &str,
        progress: Option<&LabeledProgressFn>,
        is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
        offset: f32,
        scale: f32,
        label: &str,
        cancel_token: &Arc<CancellationToken>,
    ) -> Result<PathBuf> {
        const POLL_INTERVAL_MS: u64 = 500;

        let current = Arc::new(AtomicUsize::new(0));
        let total = Arc::new(AtomicUsize::new(0));
        let connected = Arc::new(AtomicBool::new(false));
        let cp = ChannelProgress { current: current.clone(), total: total.clone(), connected: connected.clone() };
        let repo = api.model(repo_id.to_string());
        let download = repo.download_with_progress(filename, cp);
        tokio::pin!(download);

        let mut last_seen = 0usize;
        let mut last_progress_at = Instant::now();
        let mut was_connected = false;
        let mut interval = tokio::time::interval(std::time::Duration::from_millis(POLL_INTERVAL_MS));

        loop {
            if let Some(is_cancelled) = is_cancelled {
                if is_cancelled() {
                    cancel_token.cancel();
                    bail!("Download cancelled");
                }
            }
            if cancel_token.is_cancelled() {
                bail!("Download cancelled");
            }

            tokio::select! {
                res = &mut download => {
                    let path = res.with_context(|| format!("Failed to download '{filename}' from '{repo_id}'"))?;
                    return Ok(path);
                }
                _ = interval.tick() => {
                    // The connection may take a while to establish (slow DNS/TLS/proxy),
                    // which is not itself a "stall" in the data-transfer sense. Reset the
                    // clock the moment we observe the connection has actually come up
                    // (hf-hub's `init` callback firing) so a slow connection start doesn't
                    // eat into the budget meant for genuine mid-transfer stalls. Connection
                    // establishment itself is still bounded by the same timeout, counted
                    // from the time the download future was created.
                    if !was_connected && connected.load(Ordering::Relaxed) {
                        was_connected = true;
                        last_progress_at = Instant::now();
                    }

                    let cur = current.load(Ordering::Relaxed);
                    let tot = total.load(Ordering::Relaxed);
                    if cur != last_seen {
                        last_seen = cur;
                        last_progress_at = Instant::now();
                        if let Some(cb) = progress {
                            let pct = if tot == 0 {
                                offset
                            } else {
                                offset + (cur as f32 / tot as f32) * scale
                            };
                            cb(pct as i32, ProgressType::Prepare, label);
                        }
                    }
                    if last_progress_at.elapsed().as_secs() > STALL_TIMEOUT_SECS {
                        bail!(
                            "Timed out downloading '{}' from '{}': no progress for {}s (network stalled). \
                             Check your connection / proxy / firewall and try again.",
                            filename, repo_id, STALL_TIMEOUT_SECS
                        );
                    }
                }
            }
        }
    }

    // Attempt to locate a cached file in the hf-hub cache layout without performing any network requests.
    // Cache layout: <cache_root>/models--{owner}--{repo}/snapshots/<rev>/{filename}
    // If a symlink is missing but the blob exists, recreate the symlink.
    fn find_cached_file(&self, repo_id: &str, filename: &str) -> Result<Option<PathBuf>> {
        let cache_root = self.model_cache_dir()?;
        let mut parts = repo_id.splitn(2, '/');
        let owner = parts.next().unwrap_or("");
        let repo = parts.next().unwrap_or("");
        if owner.is_empty() || repo.is_empty() {
            return Ok(None);
        }
        let base = cache_root.join(format!("models--{owner}--{repo}")).join("snapshots");
        if !base.exists() { return Ok(None); }

        // IMPORTANT: snapshots are revision-hash directories and fs::read_dir order is arbitrary.
        // If we return the first match, we can accidentally use an older model even after a newer
        // revision has been downloaded (same filename). Instead, pick the most recently modified
        // candidate.
        let mut best: Option<(SystemTime, PathBuf)> = None;
        for entry in fs::read_dir(&base).context("Failed to read snapshots dir")? {
            let entry = entry?;
            let snap = entry.path();
            if !snap.is_dir() {
                continue;
            }

            let candidate = snap.join(filename);
            if !candidate.exists() {
                continue;
            }

            let modified = fs::metadata(&candidate)
                .and_then(|m| m.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);

            match &best {
                None => best = Some((modified, candidate)),
                Some((best_modified, _)) => {
                    if modified > *best_modified {
                        best = Some((modified, candidate));
                    }
                }
            }
        }

        if let Some((_, path)) = best {
            return Ok(Some(path));
        }

        Ok(None)
    }

    fn find_cached_snapshot_with_files(&self, repo_id: &str, filenames: &[&str]) -> Result<Option<PathBuf>> {
        let cache_root = self.model_cache_dir()?;
        let mut parts = repo_id.splitn(2, '/');
        let owner = parts.next().unwrap_or("");
        let repo = parts.next().unwrap_or("");
        if owner.is_empty() || repo.is_empty() {
            return Ok(None);
        }

        let base = cache_root.join(format!("models--{owner}--{repo}")).join("snapshots");
        if !base.exists() {
            return Ok(None);
        }

        let mut best: Option<(SystemTime, PathBuf)> = None;
        for entry in fs::read_dir(&base).context("Failed to read snapshots dir")? {
            let entry = entry?;
            let snap = entry.path();
            if !snap.is_dir() {
                continue;
            }

            if !filenames.iter().all(|f| snap.join(f).exists()) {
                continue;
            }

            let modified = fs::metadata(&snap)
                .and_then(|m| m.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            match &best {
                None => best = Some((modified, snap)),
                Some((best_modified, _)) => {
                    if modified > *best_modified {
                        best = Some((modified, snap));
                    }
                }
            }
        }

        Ok(best.map(|(_, p)| p))
    }
}

// ---- Helpers to validate and clean cached model files ----
fn resolve_symlink_target(path: &Path) -> Result<PathBuf> {
    let metadata = fs::symlink_metadata(path).context("symlink_metadata failed")?;
    if metadata.file_type().is_symlink() {
        let target = fs::read_link(path).context("read_link failed")?;
        let base = path.parent().ok_or_else(|| eyre!("Failed to get parent directory"))?;
        Ok(if target.is_absolute() { target } else { base.join(target) })
    } else {
        Ok(path.to_path_buf())
    }
}

fn validate_model_file(path: &Path) -> Result<()> {
    let blob_path = resolve_symlink_target(path)?;
    validate_model_blob(&blob_path, path)
}

fn validate_model_blob(blob_path: &Path, path: &Path) -> Result<()> {
    if !blob_path.exists() {
        bail!("Model blob target does not exist: {}", blob_path.display());
    }
    let md = fs::metadata(blob_path).context("metadata failed")?;
    // IMPORTANT: use the *snapshot file* extension (the symlink name) to decide the threshold.
    // The resolved blob path in HF caches is typically a hash with no extension.
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    let stem = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    // whisper.cpp models use the ggml-{model}.bin naming convention. The VAD model
    // is also named ggml-*.bin, but is much smaller and uses a different binary
    // format, so keep Whisper-specific cache sanity checks away from it.
    let is_whisper_bin = ext == "bin" && stem.starts_with("ggml-") && !stem.contains("silero");
    let min_bytes: u64 = if is_whisper_bin {
        // Smallest Whisper model (tiny.en) is ~77 MB; 50 MB catches partial downloads that
        // would otherwise pass the old 100 KB floor and cause a native crash in whisper.cpp.
        50_000_000
    } else {
        match ext {
            "json" | "txt" => 1,
            _ => 100_000, // 100 KB
        }
    };
    if md.len() < min_bytes {
        bail!("Model blob seems too small ({} bytes): {}", md.len(), blob_path.display());
    }
    // This is only a cheap cache/download sanity check. whisper-rs/whisper.cpp
    // remains the authority on whether a model is actually compatible.

    if ext == "zip" || blob_path.extension().and_then(|e| e.to_str()) == Some("zip") {
        let file = fs::File::open(blob_path).context("open failed")?;
        let _ = zip::ZipArchive::new(file).context("invalid zip archive")?;
    }
    Ok(())
}

fn remove_snapshot_file_and_blob(path: &Path) -> Result<()> {
    if !path.exists() { return Ok(()); }
    let metadata = fs::symlink_metadata(path).context("symlink_metadata failed")?;
    if metadata.file_type().is_symlink() {
        let target_path = fs::read_link(path).context("read_link failed")?;
        let base = path.parent().ok_or_else(|| eyre!("Failed to get parent directory"))?;
        let blob_path = if target_path.is_absolute() { target_path } else { base.join(target_path) };
        if blob_path.exists() { let _ = fs::remove_file(&blob_path); }
        let _ = fs::remove_file(path);
    } else if metadata.is_dir() {
        let _ = fs::remove_dir_all(path);
    } else {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

/// Download a model with cancellation and progress, failing after
/// `STALL_TIMEOUT_SECS` without data (a stalled connection otherwise hangs
/// forever: reqwest has no read timeout), and reports `(bytes_done, total)`.
async fn download_to_with(
    dest_path: &Path,
    url: &str,
    is_cancelled: Option<&(dyn Fn() -> bool + Send + Sync)>,
    mut on_progress: impl FnMut(u64, Option<u64>),
) -> Result<()> {
    use futures::StreamExt;
    use std::io::{ErrorKind, Write};

    let parent = dest_path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    fs::create_dir_all(parent).context("Failed to create model directory")?;
    // Explicit client with a connect timeout so a dead/blocked endpoint fails fast
    // instead of hanging on connection setup. Callers that need a bound on the whole
    // transfer (e.g. ensure_vad_model) wrap this in tokio::time::timeout.
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(30))
        .build()
        .context("Failed to build HTTP client")?;
    let resp = client.get(url).send().await.context("Failed to GET url")?;
    if !resp.status().is_success() {
        bail!("Failed to download '{}': status {}", url, resp.status());
    }
    // A competing request may be staging the same model. Each one owns its
    // temporary file, and only a completed download can reach the cache path.
    let mut staged = tempfile::Builder::new()
        .prefix(".autosubs-download-")
        .suffix(".part")
        .tempfile_in(parent)
        .context("Failed to create temp download file")?;
    let total = resp.content_length();
    let mut done = 0;
    let mut stream = resp.bytes_stream();
    let mut tick = tokio::time::interval(std::time::Duration::from_millis(250));
    let mut last_data = Instant::now();
    loop {
        // StreamExt::next is cancel-safe when polled against the ticker.
        tokio::select! {
            chunk = stream.next() => {
                let Some(chunk) = chunk else { break };
                let chunk = chunk.context("Failed to read response chunk")?;
                staged.write_all(&chunk).context("Failed to write file")?;
                done += chunk.len() as u64;
                last_data = Instant::now();
                on_progress(done, total);
            }
            _ = tick.tick() => {
                if is_cancelled.is_some_and(|f| f()) {
                    bail!("Model download cancelled");
                }
                if last_data.elapsed().as_secs() > STALL_TIMEOUT_SECS {
                    bail!(
                        "Timed out downloading '{}': no data for {}s (network stalled). \
                         Check your connection and try again.",
                        url,
                        STALL_TIMEOUT_SECS
                    );
                }
            }
        }
    }
    if is_cancelled.is_some_and(|f| f()) {
        bail!("Model download cancelled");
    }
    validate_model_blob(staged.path(), dest_path)
        .with_context(|| format!("Model validation failed for {}", dest_path.display()))?;
    staged.as_file().sync_all().context("Failed to sync download file")?;

    // Keep a completed file published by another request. Repair an invalid
    // cache entry with an atomic replacement on both Windows and Unix.
    let published = match staged.persist_noclobber(dest_path) {
        Err(err)
            if err.error.kind() == ErrorKind::AlreadyExists
                && validate_model_file(dest_path).is_err() =>
        {
            err.file.persist(dest_path)
        }
        result => result,
    };
    match published {
        Ok(_) => Ok(()),
        Err(_) if validate_model_file(dest_path).is_ok() => Ok(()),
        Err(err) => Err(err.error)
            .with_context(|| format!("Failed to finalize download to {}", dest_path.display())),
    }
}

/// Build an `hf-hub` async API client pointed at `cache_dir` while honoring
/// `HF_ENDPOINT`. Returns `(api, using_token)` so callers know whether an
/// `Authorization` header may be sent and can fall back to anonymous requests
/// if stored credentials are rejected with HTTP 401.
fn build_hf_api(cache_dir: PathBuf, allow_token: bool, repo_id: &str) -> Result<(Api, bool)> {
    if !allow_token {
        let api = ApiBuilder::from_env()
            .with_cache_dir(cache_dir)
            .with_token(None)
            .build()
            .with_context(|| format!("Failed to build hf-hub API for repo '{repo_id}'"))?;
        return Ok((api, false));
    }

    let has_token = hf_hub::Cache::from_env().token().is_some()
        || std::env::var("HF_TOKEN").is_ok_and(|v| !v.trim().is_empty());

    match ApiBuilder::from_env()
        .with_cache_dir(cache_dir.clone())
        .build()
    {
        Ok(api) => Ok((api, has_token)),
        Err(ApiError::InvalidHeaderValue(_)) if has_token => {
            tracing::warn!(
                "Stored HuggingFace token contains invalid header characters; falling back to anonymous downloads"
            );
            let api = ApiBuilder::from_env()
                .with_cache_dir(cache_dir)
                .with_token(None)
                .build()
                .with_context(|| format!("Failed to build hf-hub API for repo '{repo_id}'"))?;
            Ok((api, false))
        }
        Err(e) => Err(e).with_context(|| format!("Failed to build hf-hub API for repo '{repo_id}'")),
    }
}

fn api_error_is_unauthorized(err: &ApiError) -> bool {
    match err {
        ApiError::RequestError(req) => req.status().map(|s| s.as_u16()) == Some(401),
        ApiError::TooManyRetries(inner) => api_error_is_unauthorized(inner),
        _ => false,
    }
}

fn is_hf_unauthorized(err: &eyre::Report) -> bool {
    err.chain().any(|cause| {
        cause
            .downcast_ref::<ApiError>()
            .is_some_and(api_error_is_unauthorized)
    })
}

/// Cache location of the Sortformer diarization model; see `ModelManager::sortformer_layout`.
struct SortformerLayout {
    subdir: &'static str,
    base: String,
    key: String,
    files: Vec<FileSpec>,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Serve an initial chunk, then wait for permission to send the rest.
    async fn serve_once(
        body: Vec<u8>,
        first: usize,
        finish: impl std::future::Future<Output = bool> + Send + 'static,
    ) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0u8; 1024];
            let _ = socket.read(&mut request).await;
            let total = body.len();
            let header = format!("HTTP/1.1 200 OK\r\nContent-Length: {total}\r\n\r\n");
            socket.write_all(header.as_bytes()).await.unwrap();
            socket.write_all(&body[..first]).await.unwrap();
            if finish.await {
                socket.write_all(&body[first..]).await.unwrap();
            }
        });
        format!("http://{addr}/model.onnx")
    }

    #[tokio::test]
    async fn flat_download_reports_progress_and_finalizes() {
        let url = serve_once(vec![7; 200_000], 50_000, std::future::ready(true)).await;
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("model.onnx");
        let mut last = (0, None);
        download_to_with(&dest, &url, None, |done, total| last = (done, total))
            .await
            .unwrap();
        assert_eq!(last, (200_000, Some(200_000)));
        assert_eq!(fs::metadata(&dest).unwrap().len(), 200_000);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn flat_download_cancels_while_the_transfer_is_stalled() {
        let url = serve_once(vec![7; 200_000], 50_000, std::future::pending()).await;
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("model.onnx");
        let started = Instant::now();
        let cancelled = move || started.elapsed() > std::time::Duration::from_millis(500);
        let err = download_to_with(&dest, &url, Some(&cancelled), |_, _| {})
            .await
            .unwrap_err();
        assert!(format!("{err:#}").contains("cancelled"), "{err:#}");
        assert!(started.elapsed() < std::time::Duration::from_secs(5));
        assert!(!dest.exists());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[derive(Clone, Copy)]
    enum FirstDownload {
        Valid,
        Cancelled,
        Short,
    }

    async fn check_concurrent_flat_downloads(first: FirstDownload) {
        use tokio::sync::{Notify, oneshot};

        let (first_size, first_error) = match first {
            FirstDownload::Valid => (200_000, None),
            FirstDownload::Cancelled => (200_000, Some("cancelled")),
            FirstDownload::Short => (50_000, Some("Model blob seems too small")),
        };
        let first_body = vec![7; first_size];
        let second_body = vec![9; 200_000];
        let (finish_first, finish_first_rx) = oneshot::channel();
        let (finish_second, finish_second_rx) = oneshot::channel();
        let first_url = serve_once(first_body.clone(), 10_000, async {
            finish_first_rx.await.is_ok()
        }).await;
        let second_url = serve_once(second_body.clone(), 10_000, async {
            finish_second_rx.await.is_ok()
        }).await;
        let first_progress = Notify::new();
        let second_progress = Notify::new();
        let first_finished = Notify::new();
        let cancelled = AtomicBool::new(false);
        let is_cancelled = || cancelled.load(Ordering::Relaxed);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("model.onnx");

        let first_request = async {
            let result = download_to_with(&dest, &first_url, Some(&is_cancelled), |_, _| {
                first_progress.notify_one();
            }).await;
            first_finished.notify_one();
            result
        };
        let second_request = async {
            first_progress.notified().await;
            download_to_with(&dest, &second_url, None, |_, _| second_progress.notify_one()).await
        };
        let finish = async {
            // Both requests have written a partial body and neither may publish yet.
            second_progress.notified().await;
            assert!(!dest.exists(), "an unfinished download reached the cache");
            assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);
            if matches!(first, FirstDownload::Cancelled) {
                cancelled.store(true, Ordering::Relaxed);
                first_finished.notified().await;
                drop(finish_first);
            } else {
                finish_first.send(()).unwrap();
                first_finished.notified().await;
            }

            if first_error.is_some() {
                assert!(!dest.exists(), "a failed download reached the cache");
                assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
            } else {
                assert!(fs::read(&dest).unwrap() == first_body, "first download did not publish");
            }
            finish_second.send(()).unwrap();
        };

        let (first_result, second_result, ()) = tokio::time::timeout(
            std::time::Duration::from_secs(10),
            async { tokio::join!(first_request, second_request, finish) },
        ).await.unwrap();
        let expected = if let Some(message) = first_error {
            let err = first_result.unwrap_err();
            assert!(format!("{err:#}").contains(message), "{err:#}");
            second_body
        } else {
            first_result.unwrap();
            first_body
        };
        second_result.unwrap();
        assert!(fs::read(&dest).unwrap() == expected, "wrong download was published");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn concurrent_flat_downloads_preserve_first_published_body() {
        check_concurrent_flat_downloads(FirstDownload::Valid).await;
    }

    #[tokio::test]
    async fn concurrent_flat_download_survives_cancelled_peer() {
        check_concurrent_flat_downloads(FirstDownload::Cancelled).await;
    }

    #[tokio::test]
    async fn concurrent_flat_download_survives_short_peer() {
        check_concurrent_flat_downloads(FirstDownload::Short).await;
    }

    #[test]
    fn pinned_files_use_revision_aware_downloader_even_without_renaming() {
        let mut entry = manifest::get("orukeet").unwrap().clone();
        let Source::Hf { files, .. } = &mut entry.source else { panic!("expected HF") };
        *files = vec![serde_json::from_str(r#"{"path":"config.json","revision":"abc123"}"#).unwrap()];
        assert!(ModelManager::flat_layout(&entry).is_some());
    }

    #[test]
    fn pin_and_file_changes_invalidate_cache_without_changing_legacy_paths() {
        let original = manifest::get("orukeet").unwrap();
        let key = ModelManager::flat_layout(original).unwrap();
        assert_eq!(key, ModelManager::flat_layout(&original.clone()).unwrap());
        for field in ["revision", "path", "dest", "repo"] {
            let mut changed = original.clone();
            let Source::Hf { files, .. } = &mut changed.source else { panic!("expected HF") };
            let FileSpec::Detailed(file) = &mut files[0] else { panic!("expected detailed file") };
            match field {
                "revision" => file.revision = Some("different-pin".into()),
                "path" => file.path = "new/config.json".into(),
                "dest" => file.dest = Some("other.json".into()),
                "repo" => file.repo = Some("other/model".into()),
                _ => unreachable!(),
            }
            assert_ne!(key, ModelManager::flat_layout(&changed).unwrap(), "{field}");
        }
        assert!(ModelManager::flat_layout(manifest::get("parakeet").unwrap()).is_none());
        assert_eq!(
            ModelManager::flat_layout(manifest::get("moonshine-tiny").unwrap()),
            Some(("moonshine", "tiny".into(), "tiny".into()))
        );
    }

    /// A superseded pin dir (`<base>-<sha256>`) must be deleted alongside the
    /// current key — otherwise a manifest revision bump orphans hundreds of MB
    /// that the UI can neither list nor delete.
    #[test]
    fn delete_flat_dir_removes_superseded_pin_dirs() {
        let cache_dir = std::env::temp_dir().join(format!(
            "autosubs-test-flat-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let manager = ModelManager::new(cache_dir.clone());

        let entry = manifest::get("orukeet").unwrap();
        let (subdir, base, key) = ModelManager::flat_layout(entry).unwrap();
        let stale = cache_dir
            .join(subdir)
            .join(format!("{base}-{}", "0".repeat(64)));
        let current = cache_dir.join(subdir).join(&key);
        // A sibling whose name shares the base prefix but isn't a hash must survive.
        let unrelated = cache_dir.join(subdir).join(format!("{base}-v2"));
        for dir in [&stale, &current, &unrelated] {
            fs::create_dir_all(dir).unwrap();
        }

        assert!(manager.delete_cached_model("orukeet"));
        assert!(!stale.exists() && !current.exists());
        assert!(unrelated.exists());
        let _ = fs::remove_dir_all(&cache_dir);
    }

    /// Cross-process safety: `ensure` must NOT remove superseded pin dirs.
    /// Another process sharing the cache (e.g. an older app version or the CLI)
    /// may still be loading from them, so only explicit deletion may sweep.
    #[tokio::test]
    async fn ensure_hf_flat_preserves_superseded_pin_dirs() {
        let cache_dir = std::env::temp_dir().join(format!(
            "autosubs-test-flat-ensure-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let manager = ModelManager::new(cache_dir.clone());

        let entry = manifest::get("orukeet").unwrap();
        let (subdir, base, key) = ModelManager::flat_layout(entry).unwrap();
        let model_dir = cache_dir.join(subdir).join(&key);
        fs::create_dir_all(&model_dir).unwrap();
        let Source::Hf { files, .. } = &entry.source else { panic!("expected HF") };
        for f in files {
            let ext = Path::new(f.dest())
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("");
            let size = if ext == "json" || ext == "txt" { 4 } else { 200_000 };
            fs::write(model_dir.join(f.dest()), vec![0u8; size]).unwrap();
        }
        let stale = cache_dir
            .join(subdir)
            .join(format!("{base}-{}", "1".repeat(64)));
        fs::create_dir_all(&stale).unwrap();

        manager.ensure_model(entry, None, None).await.unwrap();
        assert!(stale.exists());
        let _ = fs::remove_dir_all(&cache_dir);
    }

    /// Regression test for the "stuck at 0% forever" bug: a download attempt for a file
    /// that doesn't exist must return an error promptly, not hang indefinitely.
    ///
    /// Ignored by default because it makes a real HTTP request to huggingface.co, making
    /// it sensitive to network availability in CI. Run explicitly with
    /// `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn download_watchdog_fails_fast_for_missing_file() {
        let cache_dir = std::env::temp_dir().join(format!(
            "autosubs-test-cache-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let manager = ModelManager::new(cache_dir.clone());
        let api = ApiBuilder::from_env()
            .with_cache_dir(manager.model_cache_dir().unwrap())
            .build()
            .expect("failed to build hf-hub API");
        let cancel_token = Arc::new(CancellationToken::new());

        let start = Instant::now();
        let result = manager
            .download_with_stall_watchdog(
                &api,
                WHISPER_REPO_ID,
                "this-file-does-not-exist.bin",
                None,
                None,
                0.0,
                100.0,
                "test",
                &cancel_token,
            )
            .await;

        let _ = fs::remove_dir_all(&cache_dir);

        assert!(result.is_err(), "expected an error for a nonexistent file");
        // Bound against the watchdog's own stall timeout (rather than an arbitrary
        // shorter value) so a slow-but-reachable HF response can't cause a false failure.
        assert!(
            start.elapsed() < std::time::Duration::from_secs(STALL_TIMEOUT_SECS),
            "download watchdog should fail fast instead of hanging"
        );
    }

    static HF_ENV_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    struct HfEnvGuard {
        saved: Vec<(&'static str, Option<std::ffi::OsString>)>,
    }

    impl HfEnvGuard {
        fn set(vars: &[(&'static str, Option<&str>)]) -> Self {
            let mut saved = Vec::with_capacity(vars.len());
            for &(key, val) in vars {
                saved.push((key, std::env::var_os(key)));
                // SAFETY: Callers hold `HF_ENV_LOCK`, serializing all env mutations in tests.
                unsafe {
                    match val {
                        Some(v) => std::env::set_var(key, v),
                        None => std::env::remove_var(key),
                    }
                }
            }
            Self { saved }
        }
    }

    impl Drop for HfEnvGuard {
        fn drop(&mut self) {
            for (key, val) in self.saved.drain(..).rev() {
                // SAFETY: `HF_ENV_LOCK` is still held until the guard drops.
                unsafe {
                    match val {
                        Some(v) => std::env::set_var(key, v),
                        None => std::env::remove_var(key),
                    }
                }
            }
        }
    }

    #[derive(Clone, Copy)]
    enum MockAuthPolicy {
        /// Mimics public HuggingFace repos: reject any Authorization header with 401,
        /// allow unauthenticated requests.
        RejectAnyAuth,
        /// Mimics a private mirror: require a specific Bearer token, reject everything else.
        RequireBearer(&'static str),
        /// Mimics a genuinely private/gated repo: reject all requests with 401.
        AlwaysUnauthorized,
    }

    /// Minimal HTTP server implementing the `Range` + metadata headers that `hf-hub` expects.
    async fn spawn_mock_hf_server(
        body: Vec<u8>,
        policy: MockAuthPolicy,
    ) -> (String, Arc<AtomicUsize>, tokio::task::JoinHandle<()>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let requests = Arc::new(AtomicUsize::new(0));
        let req_count = requests.clone();

        let handle = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let body = body.clone();
                let req_count = req_count.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut tmp = [0u8; 1024];
                    loop {
                        let Ok(n) = socket.read(&mut tmp).await else {
                            return;
                        };
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&tmp[..n]);
                        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                            break;
                        }
                    }

                    req_count.fetch_add(1, Ordering::SeqCst);
                    let req = String::from_utf8_lossy(&buf);
                    let mut auth_header: Option<String> = None;
                    let mut range_header: Option<String> = None;
                    for line in req.lines().skip(1) {
                        if let Some((k, v)) = line.split_once(':') {
                            if k.eq_ignore_ascii_case("authorization") {
                                auth_header = Some(v.trim().to_string());
                            } else if k.eq_ignore_ascii_case("range") {
                                range_header = Some(v.trim().to_string());
                            }
                        }
                    }

                    let authorized = match policy {
                        MockAuthPolicy::RejectAnyAuth => auth_header.is_none(),
                        MockAuthPolicy::RequireBearer(expected) => {
                            auth_header.as_deref() == Some(&format!("Bearer {expected}"))
                        }
                        MockAuthPolicy::AlwaysUnauthorized => false,
                    };

                    if !authorized {
                        let resp = "HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                        let _ = socket.write_all(resp.as_bytes()).await;
                        return;
                    }

                    let total = body.len();
                    let (start, end) = range_header
                        .as_deref()
                        .and_then(|r| r.strip_prefix("bytes="))
                        .and_then(|r| r.split_once('-'))
                        .and_then(|(s, e)| {
                            let s = s.parse::<usize>().ok()?;
                            let e = e.parse::<usize>().ok()?.min(total.saturating_sub(1));
                            Some((s, e))
                        })
                        .unwrap_or((0, total.saturating_sub(1)));

                    let slice = &body[start..=end];
                    let resp = format!(
                        "HTTP/1.1 206 Partial Content\r\n\
                         ETag: \"mock-etag-1\"\r\n\
                         x-repo-commit: 0123456789abcdef0123456789abcdef01234567\r\n\
                         Content-Range: bytes {start}-{end}/{total}\r\n\
                         Content-Length: {}\r\n\
                         Connection: close\r\n\r\n",
                        slice.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.write_all(slice).await;
                });
            }
        });

        (format!("http://{addr}"), requests, handle)
    }

    #[tokio::test]
    async fn ensure_hub_model_falls_back_to_anonymous_when_stale_token_returns_401() {
        let _lock = HF_ENV_LOCK.lock().await;
        let payload = br#"{"ok":true,"source":"public"}"#.to_vec();
        let (endpoint, requests, server) =
            spawn_mock_hf_server(payload.clone(), MockAuthPolicy::RejectAnyAuth).await;

        let tmp = tempfile::tempdir().unwrap();
        let hf_home = tmp.path().join("hf-home");
        fs::create_dir_all(&hf_home).unwrap();
        fs::write(hf_home.join("token"), "hf_expired_stale_token\n").unwrap();

        let _env = HfEnvGuard::set(&[
            ("HF_ENDPOINT", Some(&endpoint)),
            ("HF_HOME", Some(hf_home.to_str().unwrap())),
            ("HF_HUB_CACHE", None),
            ("HF_TOKEN", None),
        ]);

        let manager = ModelManager::new(tmp.path().join("models"));
        let path = manager
            .ensure_hub_model("owner/public-repo", "vocab.json", None, None, 0.0, 100.0, "test")
            .await
            .expect("stale token 401 should fall back to anonymous download");

        assert_eq!(fs::read(&path).unwrap(), payload);
        // 1 failed auth metadata request + 1 anonymous metadata + 1 anonymous range fetch.
        assert_eq!(requests.load(Ordering::SeqCst), 3);
        server.abort();
    }

    #[tokio::test]
    async fn ensure_hub_model_keeps_valid_token_when_mirror_requires_auth() {
        let _lock = HF_ENV_LOCK.lock().await;
        let payload = br#"{"ok":true,"source":"private-mirror"}"#.to_vec();
        let (endpoint, requests, server) =
            spawn_mock_hf_server(payload.clone(), MockAuthPolicy::RequireBearer("hf_valid_token"))
                .await;

        let tmp = tempfile::tempdir().unwrap();
        let hf_home = tmp.path().join("hf-home");
        fs::create_dir_all(&hf_home).unwrap();
        fs::write(hf_home.join("token"), "hf_valid_token\n").unwrap();

        let _env = HfEnvGuard::set(&[
            ("HF_ENDPOINT", Some(&endpoint)),
            ("HF_HOME", Some(hf_home.to_str().unwrap())),
            ("HF_HUB_CACHE", None),
            ("HF_TOKEN", None),
        ]);

        let manager = ModelManager::new(tmp.path().join("models"));
        let path = manager
            .ensure_hub_model("owner/private-repo", "vocab.json", None, None, 0.0, 100.0, "test")
            .await
            .expect("valid token should succeed against an auth-requiring mirror");

        assert_eq!(fs::read(&path).unwrap(), payload);
        // 1 authenticated metadata + 1 authenticated range fetch.
        assert_eq!(requests.load(Ordering::SeqCst), 2);
        server.abort();
    }

    #[tokio::test]
    async fn ensure_hub_model_fails_fast_when_401_persists_without_token() {
        let _lock = HF_ENV_LOCK.lock().await;
        let (endpoint, requests, server) =
            spawn_mock_hf_server(b"{}".to_vec(), MockAuthPolicy::AlwaysUnauthorized).await;

        let tmp = tempfile::tempdir().unwrap();
        let hf_home = tmp.path().join("hf-home");
        fs::create_dir_all(&hf_home).unwrap();
        fs::write(hf_home.join("token"), "hf_bad_token\n").unwrap();

        let _env = HfEnvGuard::set(&[
            ("HF_ENDPOINT", Some(&endpoint)),
            ("HF_HOME", Some(hf_home.to_str().unwrap())),
            ("HF_HUB_CACHE", None),
            ("HF_TOKEN", None),
        ]);

        let manager = ModelManager::new(tmp.path().join("models"));
        let err = manager
            .ensure_hub_model("owner/gated-repo", "vocab.json", None, None, 0.0, 100.0, "test")
            .await
            .expect_err("genuinely unauthorized repo must return an error");

        assert!(is_hf_unauthorized(&err), "expected 401 error, got: {err:#}");
        // Exactly 2 requests: 1 with token + 1 anonymous fallback, no retry-backoff loop.
        assert_eq!(requests.load(Ordering::SeqCst), 2);
        server.abort();
    }

    #[tokio::test]
    async fn ensure_hub_model_does_not_retry_401_when_no_token_is_present() {
        let _lock = HF_ENV_LOCK.lock().await;
        let (endpoint, requests, server) =
            spawn_mock_hf_server(b"{}".to_vec(), MockAuthPolicy::AlwaysUnauthorized).await;

        let tmp = tempfile::tempdir().unwrap();
        let hf_home = tmp.path().join("hf-home");
        fs::create_dir_all(&hf_home).unwrap();

        let _env = HfEnvGuard::set(&[
            ("HF_ENDPOINT", Some(&endpoint)),
            ("HF_HOME", Some(hf_home.to_str().unwrap())),
            ("HF_HUB_CACHE", None),
            ("HF_TOKEN", None),
        ]);

        let manager = ModelManager::new(tmp.path().join("models"));
        let err = manager
            .ensure_hub_model("owner/gated-repo", "vocab.json", None, None, 0.0, 100.0, "test")
            .await
            .expect_err("unauthorized repo without token must fail");

        assert!(is_hf_unauthorized(&err), "expected 401 error, got: {err:#}");
        // Only 1 request when no token was configured.
        assert_eq!(requests.load(Ordering::SeqCst), 1);
        server.abort();
    }

    #[tokio::test]
    async fn ensure_hub_model_falls_back_when_stored_token_has_invalid_header_bytes() {
        let _lock = HF_ENV_LOCK.lock().await;
        let payload = br#"{"ok":true,"source":"malformed-token"}"#.to_vec();
        let (endpoint, requests, server) =
            spawn_mock_hf_server(payload.clone(), MockAuthPolicy::RejectAnyAuth).await;

        let tmp = tempfile::tempdir().unwrap();
        let hf_home = tmp.path().join("hf-home");
        fs::create_dir_all(&hf_home).unwrap();
        // Embedded newline is rejected by http::HeaderValue::from_str.
        fs::write(hf_home.join("token"), "hf_bad\nline2").unwrap();

        let _env = HfEnvGuard::set(&[
            ("HF_ENDPOINT", Some(&endpoint)),
            ("HF_HOME", Some(hf_home.to_str().unwrap())),
            ("HF_HUB_CACHE", None),
            ("HF_TOKEN", None),
        ]);

        let manager = ModelManager::new(tmp.path().join("models"));
        let path = manager
            .ensure_hub_model("owner/public-repo", "vocab.json", None, None, 0.0, 100.0, "test")
            .await
            .expect("malformed token file should fall back to anonymous download");

        assert_eq!(fs::read(&path).unwrap(), payload);
        // Built anonymously up front: 1 metadata + 1 range fetch.
        assert_eq!(requests.load(Ordering::SeqCst), 2);
        server.abort();
    }
}
