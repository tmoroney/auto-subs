//! Compile-time model manifest.
//!
//! The single source of truth for *where to download each model from* and the
//! display metadata shown in the UI lives in `AutoSubs-App/models.json`. That
//! file is embedded into the binary at build time via [`include_str!`] and
//! parsed once into [`MANIFEST`]. The same JSON is imported directly by the
//! frontend (`src/lib/models.ts`) so the two never drift.
//!
//! To add a model hosted on Hugging Face, add an entry to `models.json` — for
//! engines that already have a wrapper this requires no Rust changes.
//!
//! NOTE (step 1): this module currently only *describes* the existing models.
//! Wiring `model_manager` / `engine` routing to consume it happens in later
//! steps, so adding this module is a no-op at runtime.

use once_cell::sync::Lazy;
use serde::Deserialize;

/// Raw manifest JSON, embedded at compile time.
///
/// Path is relative to this source file:
/// `crates/transcription-engine/src/` → `../../../../models.json` is
/// `AutoSubs-App/models.json` (shared by the Rust crate and the Vite frontend).
pub const MANIFEST_JSON: &str = include_str!("../../../../models.json");

/// Parsed manifest. Panics at first access if `models.json` is malformed, which
/// — together with the tests below — turns a bad manifest into a build/test
/// failure rather than a runtime surprise.
pub static MANIFEST: Lazy<Manifest> = Lazy::new(|| {
    serde_json::from_str(MANIFEST_JSON)
        .expect("AutoSubs-App/models.json is malformed (compile-time model manifest)")
});

#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    #[serde(rename = "schemaVersion")]
    pub schema_version: u32,
    pub models: Vec<ModelEntry>,
    /// Voice-activity detection model (auto-downloaded, not user-selectable).
    pub vad: VadModel,
    /// Lightweight speaker diarization bundle (pyannote segmentation + embedding).
    pub diarize: DiarizeModel,
    /// Default speaker diarization model (Sortformer, a single ONNX file).
    #[serde(rename = "diarizeSortformer")]
    pub diarize_sortformer: DiarizeModel,
    pub aligner: AlignerModel,
}

/// Silero VAD model, fetched on demand during transcription.
#[derive(Debug, Clone, Deserialize)]
pub struct VadModel {
    /// `owner/name`.
    pub repo: String,
    /// Single model filename within the repo.
    pub file: String,
}

/// Speaker diarization bundle (a user-downloadable model with a UI card).
#[derive(Debug, Clone, Deserialize)]
pub struct DiarizeModel {
    /// Stable id used in cache list/delete (e.g. "speaker-diarize").
    pub id: String,
    /// `owner/name`.
    pub repo: String,
    /// The ONNX files that make up the bundle.
    pub files: Vec<String>,
    /// Immutable HF revision for `files`. Only the Sortformer entry uses it.
    #[serde(default)]
    pub revision: Option<String>,
    #[serde(default)]
    pub ui: Option<Ui>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AlignerModel {
    pub id: String,
    pub repo: String,
    pub files: Vec<FileSpec>,
    pub license: ModelLicense,
    pub ui: Ui,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ModelLicense {
    pub spdx: String,
    pub url: String,
    pub attribution: String,
    #[serde(rename = "commercialUse")]
    pub commercial_use: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ModelEntry {
    /// Stable identifier used everywhere: UI value, cache lookups, routing.
    pub id: String,
    /// Which transcribe-rs backend loads this model.
    pub engine: Engine,
    /// Quantization handed to the ONNX loaders (ignored by the Whisper engine).
    #[serde(default)]
    pub quantization: Option<Quant>,
    /// Moonshine variant key (e.g. "tiny", "tiny-ar"). Only set for Moonshine.
    #[serde(rename = "moonshineVariant", default)]
    pub moonshine_variant: Option<String>,
    /// Where the model files come from.
    pub source: Source,
    /// Display metadata consumed by the frontend. Optional for backend-only use.
    #[serde(default)]
    pub ui: Option<Ui>,
}

impl ModelEntry {
    /// The Hugging Face `owner/name` repo, if this model is sourced from HF.
    pub fn hf_repo(&self) -> Option<&str> {
        match &self.source {
            Source::Hf { repo, .. } => Some(repo.as_str()),
            Source::WhisperGgml { .. } => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Engine {
    Whisper,
    Parakeet,
    Moonshine,
    Canary,
    Cohere,
    Gigaam,
    SenseVoice,
    OmniAsr,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Quant {
    Int8,
    Int4,
    Fp16,
    Fp32,
}

/// Where a model's files come from.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum Source {
    /// Files fetched from a Hugging Face repo.
    Hf {
        /// `owner/name`.
        repo: String,
        /// Files to fetch (string = keep name, object = flatten/rename).
        files: Vec<FileSpec>,
    },
    /// A whisper.cpp GGML model — expands to `ggml-{model}.bin` from
    /// `ggerganov/whisper.cpp` (plus the optional CoreML encoder on macOS).
    WhisperGgml { model: String },
}

/// A single file to download. A plain string keeps the repo-relative name and
/// is fetched from the entry's source repo; a `{ path, dest?, repo? }` object
/// can flatten/rename (`dest`) and/or pull the file from a *different* HF repo
/// (`repo`) — e.g. Moonshine's nested layout + shared tokenizer, or Canary's
/// `nemo128.onnx` preprocessor which only ships in the Parakeet repo.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum FileSpec {
    Plain(String),
    Detailed(FileEntry),
}

#[derive(Debug, Clone, Deserialize)]
pub struct FileEntry {
    /// Repo-relative path to download.
    pub path: String,
    /// Local filename to store it as. Defaults to the basename of `path`.
    #[serde(default)]
    pub dest: Option<String>,
    /// HF repo to fetch from, overriding the entry's source repo.
    #[serde(default)]
    pub repo: Option<String>,
    /// Immutable HF revision; omitted entries keep the existing main branch.
    #[serde(default)]
    pub revision: Option<String>,
    /// Exact file size. Only checked for models cached in the flat layout.
    #[serde(default)]
    pub bytes: Option<u64>,
}

impl FileSpec {
    pub fn bytes(&self) -> Option<u64> {
        match self {
            FileSpec::Plain(_) => None,
            FileSpec::Detailed(f) => f.bytes,
        }
    }

    pub fn revision(&self) -> &str {
        match self {
            FileSpec::Plain(_) => "main",
            FileSpec::Detailed(f) => f.revision.as_deref().unwrap_or("main"),
        }
    }

    /// Repo-relative path to download.
    pub fn path(&self) -> &str {
        match self {
            FileSpec::Plain(p) => p,
            FileSpec::Detailed(f) => &f.path,
        }
    }

    /// Local filename the file should end up as (defaults to `path`'s basename).
    pub fn dest(&self) -> &str {
        match self {
            FileSpec::Plain(p) => p,
            FileSpec::Detailed(f) => match &f.dest {
                Some(d) => d,
                None => f.path.rsplit('/').next().unwrap_or(&f.path),
            },
        }
    }

    /// Per-file repo override, if any.
    pub fn repo(&self) -> Option<&str> {
        match self {
            FileSpec::Plain(_) => None,
            FileSpec::Detailed(f) => f.repo.as_deref(),
        }
    }

    /// Whether this file is flattened/renamed relative to its repo layout
    /// (an explicit `dest` differing from the basename, or a nested `path`).
    pub fn is_renamed(&self) -> bool {
        match self {
            FileSpec::Plain(_) => false,
            FileSpec::Detailed(f) => {
                let basename = f.path.rsplit('/').next().unwrap_or(&f.path);
                f.dest.as_deref().map(|d| d != basename).unwrap_or(false) || f.path.contains('/')
            }
        }
    }
}

#[cfg(test)]
mod orukeet_tests {
    use super::*;

    #[test]
    fn pinned_orukeet_uses_flat_parakeet_layout() {
        let model = MANIFEST.get("orukeet").unwrap();
        assert_eq!(model.engine, Engine::Parakeet);
        assert_eq!(model.quantization, Some(Quant::Int8));
        let Source::Hf { repo, files } = &model.source else { panic!("expected HF") };
        assert_eq!(repo, "oruk/orukeet");
        for file in files {
            assert!(file.is_renamed());
            assert_eq!(file.revision(), "1751fce6ecde442f14543cf1804800c49b3e415c");
        }
        for required in ["config.json", "encoder-model.int8.onnx", "decoder_joint-model.int8.onnx", "nemo128.onnx", "vocab.txt", "LICENSE-WEIGHTS.txt", "NOTICE.txt", "LICENSE-PREPROCESSOR.txt", "LICENSE-CONVERTER.txt"] {
            assert!(files.iter().any(|f| f.dest() == required));
        }
        let ui = model.ui.as_ref().unwrap();
        assert_eq!(ui.accuracy, Some(5.0));
        assert_eq!(ui.speed, Some(5.0));
        let LanguageSupport::Restricted { languages } = &ui.language_support else { panic!("expected restricted") };
        assert_eq!(ui.best_for.as_deref(), Some(languages.as_slice()));
        let old: FileSpec = serde_json::from_str(r#""config.json""#).unwrap();
        let renamed: FileSpec = serde_json::from_str(r#"{"path":"onnx/config.json","dest":"config.json"}"#).unwrap();
        assert_eq!(old.revision(), "main");
        assert_eq!(renamed.revision(), "main");
    }
}

/// Display metadata for the model picker. The picker derives its entire sort
/// order from these fields, so they are data rather than presentation: see the
/// `_ui_comment` in `models.json` for what each one means.
#[derive(Debug, Clone, Deserialize)]
pub struct Ui {
    /// Download size, formatted for display (e.g. "700MB").
    pub size: String,
    /// Peak memory at load. Optional because the auxiliary diarize/aligner
    /// models have no picker row; every entry in `models` must set it, which
    /// `model_ui_metadata_is_wellformed` enforces.
    #[serde(rename = "ramMb", default)]
    pub ram_mb: Option<u32>,
    pub image: String,
    /// 1-5, 5 = best in class. Half steps (e.g. 2.5) are allowed to break ties
    /// between models the whole-number scale can't separate. None omits the
    /// meter when no broad rating has been established.
    #[serde(default)]
    pub accuracy: Option<f32>,
    /// 1-5, 5 = fastest. None omits the meter for unrated models.
    #[serde(default)]
    pub speed: Option<f32>,
    /// Languages this model is a proven strong choice for. Absent means
    /// "derive from `language_support`" — the frontend applies that default,
    /// so an empty vec here is not the same as an explicit empty list.
    #[serde(rename = "bestFor", default)]
    pub best_for: Option<Vec<String>>,
    #[serde(rename = "languageSupport")]
    pub language_support: LanguageSupport,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LanguageSupport {
    Multilingual,
    SingleLanguage { language: String },
    Restricted { languages: Vec<String> },
}

impl LanguageSupport {
    /// Whether this model can transcribe `lang` at all (an ISO-639-1 code).
    /// Mirrors `modelSupportsLanguage` in `src/lib/models.ts` for a concrete
    /// language; auto-detection is a frontend concern and is not modelled here.
    pub fn supports(&self, lang: &str) -> bool {
        match self {
            LanguageSupport::Multilingual => true,
            LanguageSupport::SingleLanguage { language } => language == lang,
            LanguageSupport::Restricted { languages } => languages.iter().any(|l| l == lang),
        }
    }
}

// ---- Lookups ----

impl Manifest {
    pub fn get(&self, id: &str) -> Option<&ModelEntry> {
        self.models.iter().find(|m| m.id == id)
    }
}

/// Look up a model entry by id from the embedded manifest.
pub fn get(id: &str) -> Option<&'static ModelEntry> {
    MANIFEST.get(id)
}

/// The engine that loads a given model id, if known.
pub fn engine_for(id: &str) -> Option<Engine> {
    MANIFEST.get(id).map(|m| m.engine)
}

/// The VAD model.
pub fn vad() -> &'static VadModel {
    &MANIFEST.vad
}

/// The lightweight (pyannote) speaker-diarization bundle.
pub fn diarize() -> &'static DiarizeModel {
    &MANIFEST.diarize
}

/// The default (Sortformer) speaker-diarization model.
pub fn diarize_sortformer() -> &'static DiarizeModel {
    &MANIFEST.diarize_sortformer
}

pub fn aligner() -> &'static AlignerModel {
    &MANIFEST.aligner
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_parses_and_is_nonempty() {
        let m = &*MANIFEST;
        assert_eq!(m.schema_version, 1);
        assert!(!m.models.is_empty(), "manifest has no models");
    }

    #[test]
    fn model_ids_are_unique() {
        let mut seen = std::collections::HashSet::new();
        for e in &MANIFEST.models {
            assert!(seen.insert(e.id.as_str()), "duplicate model id: {}", e.id);
        }
    }

    #[test]
    fn hf_sources_are_wellformed() {
        for e in &MANIFEST.models {
            if let Source::Hf { repo, files } = &e.source {
                assert!(repo.contains('/'), "{}: hf repo must be owner/name", e.id);
                assert!(!files.is_empty(), "{}: hf source needs >=1 file", e.id);
                for f in files {
                    assert!(!f.path().is_empty(), "{}: empty file path", e.id);
                    assert!(!f.dest().is_empty(), "{}: empty file dest", e.id);
                }
            }
        }
    }

    #[test]
    fn whisper_engine_uses_ggml_source() {
        for e in &MANIFEST.models {
            if e.engine == Engine::Whisper {
                assert!(
                    matches!(e.source, Source::WhisperGgml { .. }),
                    "{}: whisper engine expects a whisper-ggml source",
                    e.id
                );
            }
        }
    }

    #[test]
    fn vad_and_diarize_are_wellformed() {
        let v = vad();
        assert!(v.repo.contains('/'), "vad repo must be owner/name");
        assert!(!v.file.is_empty(), "vad file must be set");
        let d = diarize();
        assert!(d.repo.contains('/'), "diarize repo must be owner/name");
        assert!(!d.id.is_empty(), "diarize id must be set");
        assert!(!d.files.is_empty(), "diarize needs >=1 file");
        let s = diarize_sortformer();
        assert!(s.repo.contains('/'), "sortformer repo must be owner/name");
        assert_eq!(s.files.len(), 1, "sortformer is a single ONNX file");
        assert_ne!(s.id, d.id, "diarize models need distinct ids");
        let rev = s.revision.as_deref().expect("sortformer model must be pinned");
        assert!(
            rev.len() == 40 && rev.bytes().all(|b| b.is_ascii_hexdigit()),
            "sortformer revision must be a full commit hash"
        );
    }

    #[test]
    fn aligner_is_wellformed() {
        let a = aligner();
        assert!(!a.id.is_empty(), "aligner id must be set");
        assert_eq!(
            a.repo.split('/').count(),
            2,
            "aligner repo must be owner/name"
        );
        assert_eq!(
            a.files
                .iter()
                .filter(|f| f.path().ends_with(".onnx"))
                .count(),
            1,
            "aligner needs exactly one ONNX artifact"
        );
        for required in ["vocab.json", "config.json", "preprocessor_config.json"] {
            assert!(
                a.files.iter().any(|f| f.path() == required),
                "aligner is missing {required}"
            );
        }
        assert_eq!(a.license.spdx, "CC-BY-NC-4.0");
        assert!(!a.license.commercial_use);
        assert!(a.license.url.starts_with("https://"));
        assert!(!a.license.attribution.is_empty());
        assert_eq!(a.ui.size, "317MB");
        assert!(a.ui.ram_mb.is_some());
        assert!(!a.ui.image.is_empty());
        assert!(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../../public")
                .join(&a.ui.image)
                .is_file(),
            "aligner image must exist in public/"
        );
        assert!((1.0f32..=5.0).contains(&a.ui.accuracy.unwrap()));
    }

    /// The picker's ordering is derived purely from `ui`, so a model missing
    /// `ramMb`/`speed` — or claiming to be "best for" a language it cannot
    /// transcribe — would sort wrongly at runtime with no other symptom.
    /// Catch both at build time instead.
    #[test]
    fn model_ui_metadata_is_wellformed() {
        // The meter draws five segments, so a rating has to land on a whole or
        // half step to be represented exactly. 2.5 renders as a half segment;
        // 2.6 would render identically to 2.5 while sorting differently.
        let is_half_step = |v: f32| (v * 2.0).fract() == 0.0;

        for e in &MANIFEST.models {
            let ui = e
                .ui
                .as_ref()
                .unwrap_or_else(|| panic!("{}: selectable models need a ui block", e.id));
            for rating in [ui.accuracy, ui.speed].into_iter().flatten() {
                assert!((1.0f32..=5.0).contains(&rating) && is_half_step(rating),
                    "{}: ratings must be 1-5 in steps of 0.5", e.id);
            }
            if ui.accuracy.is_none() || ui.speed.is_none() {
                assert_eq!(ui.best_for.as_deref(), Some([].as_slice()),
                    "{}: unrated models must not claim a bestFor language", e.id);
            }
            let ram = ui
                .ram_mb
                .unwrap_or_else(|| panic!("{}: missing ramMb", e.id));
            assert!(ram > 0, "{}: ramMb must be > 0", e.id);

            if let Some(best) = &ui.best_for {
                for lang in best {
                    assert!(
                        ui.language_support.supports(lang),
                        "{}: bestFor lists '{}', which languageSupport excludes",
                        e.id,
                        lang
                    );
                }
            }
        }
    }

    #[test]
    fn every_model_engine_has_a_wrapper() {
        // Engines wired up in engine.rs. Adding a manifest row for an engine
        // without a transcribe wrapper would fail transcription at runtime, so
        // guard it here. Update this set when a new engine wrapper lands.
        for e in &MANIFEST.models {
            assert!(
                matches!(
                    e.engine,
                    Engine::Whisper
                        | Engine::Parakeet
                        | Engine::Moonshine
                        | Engine::SenseVoice
                        | Engine::Canary
                        | Engine::Cohere
                        | Engine::Gigaam
                        | Engine::OmniAsr
                ),
                "model '{}' uses engine {:?} which has no wrapper yet",
                e.id,
                e.engine
            );
        }
    }

    #[test]
    fn moonshine_entries_have_a_variant() {
        for e in &MANIFEST.models {
            if e.engine == Engine::Moonshine {
                assert!(
                    e.moonshine_variant.is_some(),
                    "{}: moonshine entry needs a moonshineVariant",
                    e.id
                );
            }
        }
    }
}
