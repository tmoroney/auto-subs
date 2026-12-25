use crate::types::{SpeechSegment, Segment, WordTimestamp, TranscribeOptions, LabeledProgressFn, NewSegmentFn, ProgressType};
use eyre::{Result, bail, WrapErr, OptionExt};
use std::path::Path;
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperSegment, DtwParameters, DtwMode, DtwModelPreset};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::Mutex;
use crate::utils::{calculate_dtw_mem_size, cs_to_s, find_low_energy_split, push_segment_clamped};

type ProgressCallbackType = once_cell::sync::Lazy<Mutex<Option<Box<dyn Fn(i32) + Send + Sync>>>>;
static PROGRESS_CALLBACK: ProgressCallbackType = once_cell::sync::Lazy::new(|| Mutex::new(None));

// Global cancellation state
pub static SHOULD_CANCEL: once_cell::sync::Lazy<Mutex<bool>> =
    once_cell::sync::Lazy::new(|| Mutex::new(false));

// Latest progress values updated from hot compute loops (blocking threads)
// Emission to the frontend is throttled via a periodic Tokio task.

fn setup_params(options: &TranscribeOptions) -> FullParams<'_, '_> {
    // Determine the beam size or best_of value, defaulting to 5
    let beam_size_or_best_of = options.advanced.as_ref().and_then(|a| a.best_of_or_beam_size).unwrap_or(5).max(1);

    // Decide on the sampling strategy
    let sampling_strategy = match options.advanced.as_ref().and_then(|a| a.sampling_strategy.as_deref()) {
        Some("greedy") => SamplingStrategy::Greedy {
            best_of: beam_size_or_best_of,
        },
        _ => SamplingStrategy::BeamSearch {
            beam_size: beam_size_or_best_of,
            patience: -1.0,
        },
    };
    tracing::debug!("sampling strategy: {:?}", sampling_strategy);

    // Create initial params
    let mut params = FullParams::new(sampling_strategy);

    // Basic config
    params.set_print_special(false);
    params.set_print_progress(true);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    params.set_suppress_blank(true);
    params.set_token_timestamps(true);
    // Let whisper.cpp run its native sub-segmentation and internal token-level
    // `previous_text` context. This is the single biggest quality lever for
    // inflected non-English languages (e.g. Russian).
    params.set_single_segment(false);

    // Set input language
    if let Some(ref lang) = options.lang {
        params.set_language(Some(lang));
    }

    // Set translation options (Whisper built-in to English).
    // Whisper can only natively translate to English, so we activate it only
    // when use_native_translation is requested and the target is "en".
    if options.use_native_translation.unwrap_or(false)
        && options.translate_target.as_deref() == Some("en")
    {
        params.set_translate(true);
    }

    if let Some(advanced) = options.advanced.as_ref() {
        if let Some(temp) = advanced.temperature {
            params.set_temperature(temp);
        }

        // Optional temperature (only greedy sampling supports temperature > 0)
        if advanced.sampling_strategy.as_deref() == Some("greedy") {
            if let Some(temp) = advanced.temperature {
                params.set_temperature(temp);
            }
        }

        // Optional max text context
        if let Some(ctx) = advanced.max_text_ctx {
            params.set_n_max_text_ctx(ctx);
        }

        // Optional initial prompt
        if let Some(ref prompt) = advanced.init_prompt {
            params.set_initial_prompt(prompt);
        }

        // Optional thread count
        if let Some(threads) = advanced.n_threads {
            params.set_n_threads(threads);
        }

        if let Some(suppress) = advanced.suppress_non_speech_tokens {
            params.set_suppress_nst(suppress);
        }

        if let Some(thold) = advanced.entropy_threshold {
            params.set_entropy_thold(thold);
        }
    }

    params
}

/// The DTW alignment-head preset for a whisper.cpp model name.
fn dtw_preset(name: &str) -> Option<DtwModelPreset> {
    Some(match name {
        "tiny.en" => DtwModelPreset::TinyEn,
        "tiny" => DtwModelPreset::Tiny,
        "base.en" => DtwModelPreset::BaseEn,
        "base" => DtwModelPreset::Base,
        "small.en" => DtwModelPreset::SmallEn,
        "small" => DtwModelPreset::Small,
        "medium.en" => DtwModelPreset::MediumEn,
        "medium" => DtwModelPreset::Medium,
        "large-v1" => DtwModelPreset::LargeV1,
        "large-v2" => DtwModelPreset::LargeV2,
        "large-v3" => DtwModelPreset::LargeV3,
        "large-v3-turbo" => DtwModelPreset::LargeV3Turbo,
        _ => return None,
    })
}

/// The whisper.cpp model whose DTW preset fits this model.
///
/// Catalogue models are known by name. An imported file has an opaque id, so
/// its header decides; a shape that matches no base model gets `None`, which
/// turns DTW off rather than applying another model's alignment heads.
fn dtw_base_model<'a>(model_name: &'a str, model_path: &Path) -> Option<&'a str> {
    if dtw_preset(model_name).is_some() {
        return Some(model_name);
    }
    match crate::ggml_header::WhisperHeader::read(model_path) {
        Ok(header) => {
            let base = header.base_model();
            if base.is_none() {
                tracing::warn!("DTW disabled: model header {:?} matches no known Whisper model", header);
            }
            base
        }
        Err(e) => {
            tracing::warn!("DTW disabled: couldn't read model header ({})", e);
            None
        }
    }
}

pub fn create_context(
    model_path: &Path,
    model_name: &str,
    gpu_device: Option<i32>,
    use_gpu: Option<bool>,
    enable_dtw: Option<bool>,
    enable_flash_attn: Option<bool>,
) -> Result<WhisperContext> {
    tracing::debug!("open model...");
    if !model_path.exists() {
        bail!("whisper file doesn't exist")
    }
    let mut ctx_params = WhisperContextParameters::default();

    // On Intel Macs, whisper.cpp's Metal backend frequently aborts the process
    // inside ggml_metal_synchronize (failed command buffers / OOM). Default to
    // CPU-only there; if the user explicitly toggles GPU off we respect that too.
    let default_use_gpu = !cfg!(all(target_os = "macos", target_arch = "x86_64"));
    let effective_use_gpu = use_gpu.unwrap_or(default_use_gpu);
    ctx_params.use_gpu = effective_use_gpu;

    if cfg!(all(target_os = "macos", target_arch = "x86_64")) && effective_use_gpu {
        tracing::warn!("GPU requested on Intel Mac; forcing CPU to avoid Metal/ggml aborts");
        ctx_params.use_gpu = false;
    }

    // Set GPU device if explicitly specified
    if let Some(gpu_device) = gpu_device {
        ctx_params.gpu_device = gpu_device; // GPU device id, default 0
    }

    // Set DTW parameters if enabled and the model's alignment heads are known
    let dtw_base = match enable_dtw {
        Some(true) => dtw_base_model(model_name, model_path)
            .and_then(|base| dtw_preset(base).map(|preset| (base, preset))),
        _ => None,
    };
    let dtw_on = dtw_base.is_some();
    if let Some((base, model_preset)) = dtw_base {
        ctx_params.flash_attn(false); // DTW requires flash_attn off
        let dtw_mem_size = calculate_dtw_mem_size(base);
        tracing::info!("DTW enabled ({}): allocating {} MB for DTW memory", base, dtw_mem_size / 1024 / 1024);
        ctx_params.dtw_parameters(DtwParameters {
            mode: DtwMode::ModelPreset { model_preset },
            dtw_mem_size,
        });
    } else {
        // Enable flash attention if DTW is disabled (and GPU is available)
        if enable_flash_attn.unwrap_or(true) && ctx_params.use_gpu {
            ctx_params.flash_attn(true);
        }
    }

    tracing::info!(
        "whisper context initialized: gpu={}, device={:?}, flash_attn={}, dtw={}",
        ctx_params.use_gpu,
        ctx_params.gpu_device,
        ctx_params.flash_attn,
        dtw_on
    );
    let model_path = model_path
        .to_str()
        .ok_or_eyre("can't convert model option to str")?;
    tracing::debug!("creating whisper context with model path {}", model_path);
    let ctx_unwind_result = catch_unwind(AssertUnwindSafe(|| {
        WhisperContext::new_with_params(model_path, ctx_params).context("failed to open model")
    }));
    match ctx_unwind_result {
        Err(error) => {
            bail!("create whisper context crash: {:?}", error)
        }
        Ok(ctx_result) => {
            let ctx = ctx_result?;
            tracing::debug!("created context successfuly");
            Ok(ctx)
        }
    }
}

use crate::utils::interpolate_word_timestamps;

// Returns true if `s` is *only* a control marker like "[_BEG_]" or "[_TT_320]".
fn is_whole_control_token(s: &str) -> bool {
    let t = s.trim_matches('\0').trim();
    if !(t.starts_with("[_") && t.ends_with(']')) { return false; }
    // ensure inner is all A–Z / 0–9 / '_' (how whisper.cpp prints its markers)
    let inner = &t[2..t.len()-1];
    !inner.is_empty() && inner.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
}

// Strips embedded control markers from tokens (e.g., remove "[_TT_320]" from middle of text)
fn strip_embedded_control_markers(s: &str) -> String {
    let mut result = String::new();
    let mut i = 0;
    let chars: Vec<char> = s.chars().collect();
    while i < chars.len() {
        if i + 1 < chars.len() && chars[i] == '[' && chars[i + 1] == '_' {
            // Find the closing ']'
            let mut j = i + 2;
            while j < chars.len() && chars[j] != ']' {
                j += 1;
            }
            if j < chars.len() {
                // Check if it's a valid control marker
                let marker: String = chars[i..=j].iter().collect();
                if is_whole_control_token(&marker) {
                    // Skip this marker
                    i = j + 1;
                    continue;
                }
            }
        }
        result.push(chars[i]);
        i += 1;
    }
    result
}

fn get_token_timestamps(seg: &WhisperSegment) -> Vec<WordTimestamp> {
    #[derive(Clone)]
    struct Tok {
        text: String,
        p: f32,
        t0: f64,
        t1: f64,
        anchor: Option<f64>,
    }

    let n = seg.n_tokens() as usize;
    let mut toks: Vec<Tok> = Vec::with_capacity(n);

    // Whisper's BPE tokenizer routinely splits a single multi-byte UTF-8
    // codepoint (Hangul, CJK, emoji, …) across multiple consecutive tokens.
    // Decoding each token in isolation would replace partial byte sequences
    // with U+FFFD, so we accumulate bytes and only decode at codepoint
    // boundaries — mirroring how whisper.cpp produces segment-level text.
    let mut pending: Vec<u8> = Vec::new();
    let mut pend_t0: Option<f64> = None;
    let mut pend_t1: f64 = 0.0;
    let mut pend_anchor: Option<f64> = None;
    let mut pend_probs: Vec<f32> = Vec::new();

    for i in 0..n {
        let Some(tok) = seg.get_token(i as i32) else { continue };
        let Ok(raw_bytes) = tok.to_bytes() else { continue };

        // Defensive: trim any trailing NULs.
        let mut end = raw_bytes.len();
        while end > 0 && raw_bytes[end - 1] == 0 { end -= 1; }
        let bytes = &raw_bytes[..end];
        if bytes.is_empty() { continue; }

        // Whole control markers like "[_BEG_]" / "[_TT_320]" are pure ASCII;
        // detect on raw bytes and skip without touching the pending buffer.
        if let Ok(s) = std::str::from_utf8(bytes) {
            if is_whole_control_token(s) { continue; }
        }

        let td = tok.token_data();
        let anchor = if td.t_dtw >= 0 { Some(cs_to_s(td.t_dtw)) } else { None };
        let t0 = cs_to_s(td.t0);
        let t1 = cs_to_s(td.t1);

        if pending.is_empty() { pend_t0 = Some(t0); }
        pending.extend_from_slice(bytes);
        pend_t1 = t1;
        if anchor.is_some() { pend_anchor = anchor; }
        pend_probs.push(td.p);

        // If the buffer now ends on a complete codepoint, flush it.
        if let Ok(decoded) = std::str::from_utf8(&pending) {
            let clean = strip_embedded_control_markers(decoded);
            if !clean.trim_matches('\0').trim().is_empty() {
                let mean_p = pend_probs.iter().sum::<f32>() / pend_probs.len() as f32;
                toks.push(Tok {
                    text: clean,
                    p: mean_p,
                    t0: pend_t0.unwrap_or(t0),
                    t1: pend_t1,
                    anchor: pend_anchor,
                });
            }
            pending.clear();
            pend_t0 = None;
            pend_anchor = None;
            pend_probs.clear();
        }
    }

    // Tail: if anything is left mid-codepoint at the end of the segment,
    // decode lossily so we don't silently drop characters.
    if !pending.is_empty() {
        let decoded = String::from_utf8_lossy(&pending).into_owned();
        let clean = strip_embedded_control_markers(&decoded);
        if !clean.trim_matches('\0').trim().is_empty() {
            let mean_p = if pend_probs.is_empty() {
                0.0
            } else {
                pend_probs.iter().sum::<f32>() / pend_probs.len() as f32
            };
            toks.push(Tok {
                text: clean,
                p: mean_p,
                t0: pend_t0.unwrap_or(0.0),
                t1: pend_t1,
                anchor: pend_anchor,
            });
        }
    }

    if toks.is_empty() {
        return Vec::new();
    }

    // Token bounds via DTW midpoints when anchors exist; fallback to t0/t1.
    let mut bounds = Vec::with_capacity(toks.len());
    for i in 0..toks.len() {
        let a_prev = i.checked_sub(1).and_then(|j| toks.get(j)).and_then(|t| t.anchor);
        let a_here = toks[i].anchor;
        let a_next = toks.get(i + 1).and_then(|t| t.anchor);

        let start = match (a_prev, a_here) {
            (Some(l), Some(c)) => 0.5 * (l + c),
            _ => toks[i].t0,
        };
        let end = match (a_here, a_next) {
            (Some(c), Some(r)) => 0.5 * (c + r),
            _ => toks[i].t1,
        };
        bounds.push((start, end));
    }

    // Emit one entry per token as a token-level span; leave word grouping to formatting.rs
    let mut spans = Vec::<WordTimestamp>::new();
    for (i, t) in toks.iter().enumerate() {
        let (s, e) = bounds[i];
        spans.push(WordTimestamp {
            text: t.text.clone(),
            start: s,
            end: e,
            probability: Some(t.p),
        });
    }
    spans
}

/// Whisper's encoder context is ~30s of audio; passing a longer buffer makes
/// ggml abort inside `whisper_full`, which kills the whole app. Split any VAD
/// segment longer than this at a low-energy point so speech isn't cut mid-word.
const MAX_WHISPER_CHUNK_SECONDS: f64 = 30.0;

fn split_overlong_segments(speech_segments: Vec<SpeechSegment>) -> Vec<SpeechSegment> {
    const SAMPLE_RATE: f64 = 16000.0;
    const SEARCH_WINDOW_SECONDS: f64 = 0.5;

    let max_samples = (MAX_WHISPER_CHUNK_SECONDS * SAMPLE_RATE) as usize;
    let search_window = (SEARCH_WINDOW_SECONDS * SAMPLE_RATE) as usize;

    let mut out = Vec::with_capacity(speech_segments.len());
    for segment in speech_segments {
        if segment.samples.len() <= max_samples {
            out.push(segment);
            continue;
        }
        let mut start = 0usize;
        while start < segment.samples.len() {
            let target = (start + max_samples).min(segment.samples.len());
            let split = if target == segment.samples.len() {
                target
            } else {
                find_low_energy_split(&segment.samples, start, target, search_window)
                    .max(start + 1)
            };
            out.push(SpeechSegment {
                start: segment.start + start as f64 / SAMPLE_RATE,
                end: segment.start + split as f64 / SAMPLE_RATE,
                samples: segment.samples[start..split].to_vec(),
                speaker_id: segment.speaker_id.clone(),
            });
            start = split;
        }
        tracing::info!(
            "split {:.2}s speech segment into smaller chunks for Whisper",
            segment.end - segment.start
        );
    }
    out
}

// Pass in path to normalised mono 16k PCM16 audio file
pub async fn run_transcription_pipeline(
    ctx: WhisperContext,
    speech_segments: Vec<SpeechSegment>,
    options: TranscribeOptions,
    progress_callback: Option<&LabeledProgressFn>,
    new_segment_callback: Option<&NewSegmentFn>,
    abort_callback: Option<Box<dyn Fn() -> bool + Send + Sync>>,
) -> Result<(Vec<Segment>, Option<String>)> {
    tracing::debug!("Transcribe called with {:?}", options);

    let speech_segments = split_overlong_segments(speech_segments);

    // Create Whisper state
    let mut state = ctx.create_state().context("failed to create state")?;
    let mut params = setup_params(&options);


    // DEFINE ABORT CALLBACK
    if let Some(abort_callback) = abort_callback {
        params.set_abort_callback_safe(abort_callback);
    }

    // DEFINE PROGRESS CALLBACK (no-op bridge; per-segment progress is emitted below)
    params.set_progress_callback_safe(|progress| {
        if let Ok(mut cb) = PROGRESS_CALLBACK.lock() {
            if let Some(cb) = cb.as_mut() { cb(progress); }
        }
    });

    let mut empty_segments = 0;
    let mut total_chars = 0;

    // Apply this offset directly when producing segment and word timestamps
    let user_offset = options.offset.unwrap_or(0.0);

    // List for subtitle segments
    let mut segments: Vec<Segment> = Vec::with_capacity(speech_segments.len());
    let mut detected_lang: Option<String> = None;


    if let Some(lang) = options.lang.as_deref() {
        if lang != "auto" {
            detected_lang = Some(lang.to_string());
        }
    }

    let mut seg_index = 0usize;
    for (i, speech_segment) in speech_segments.iter().enumerate() {
        let original_samples = speech_segment.samples.clone();

        // Convert integer samples to float for Whisper
        let mut samples = vec![0.0f32; original_samples.len()];
        whisper_rs::convert_integer_to_float_audio(&original_samples, &mut samples)?;

        // Note: we deliberately do NOT chain a manual `initial_prompt` across
        // VAD chunks. With `single_segment=false`, whisper.cpp handles
        // cross-segment context internally at the token level, which is
        // higher-quality than re-injecting stale text across silence gaps
        // (especially harmful for inflected languages like Russian).
        // User-supplied glossary via `advanced.init_prompt` is still applied
        // in `setup_params`.

        // Transcribe the segment
        state.full(params.clone(), &samples).context("failed to transcribe")?;

        // If no language was specified, detect it
        if detected_lang.is_none() {
            let id = state.full_lang_id_from_state();
            detected_lang = Some(whisper_rs::get_lang_str(id).unwrap_or("en").to_string()); // convert id to language code
        }

        let num_segments = state.full_n_segments();
        tracing::debug!("found {} sentence segments", num_segments);

        // Base offset for this chunk relative to the full audio timeline,
        // including any user-specified global offset
        let base_offset = speech_segment.start + user_offset;

        for seg in state.as_iter() {
            // Get the transcribed text from the state
            let mut text: String = seg.to_str().unwrap().to_string();
            text = text.trim_start().to_string(); // remove Whisper's typical leading space

            // Use the segment's start/end times (convert from centiseconds to seconds)
            // and offset by the speech segment's start to get absolute times
            let approx_start = base_offset + cs_to_s(seg.start_timestamp());
            let approx_end = base_offset + cs_to_s(seg.end_timestamp());
    
            tracing::debug!(
                "Seg approx [{:.2}-{:.2}] text_len={} text={:?}",
                approx_start, approx_end, text.len(), text
            );
    
            if text.trim().is_empty() {
                // With `single_segment=false`, whisper.cpp may emit trailing
                // empty sub-segments from padded-silence regions. Skip them
                // entirely rather than committing empty cues.
                empty_segments += 1;
                tracing::debug!(
                    "Skipping empty/whitespace seg in [{:.2}-{:.2}]",
                    approx_start, approx_end
                );
                continue;
            }
        
            // Choose word timestamps strategy and apply offset where needed in one place
            let translated = options.use_native_translation.unwrap_or(false)
                && options.translate_target.as_deref() == Some("en");
            let word_timestamps: Vec<WordTimestamp> = if translated {
                // Interpolated times are already absolute via approx_* (which include base_offset)
                interpolate_word_timestamps(&text, approx_start, approx_end)
            } else {
                let mut w = get_token_timestamps(&seg);
                for t in &mut w { t.start += base_offset; t.end += base_offset; } // Offset all word timestamps by base_offset
                w
            };

            // Derive segment bounds with sensible fallbacks, and include words if any
            let seg_start = word_timestamps.first().map(|w| w.start).unwrap_or(approx_start);
            let seg_end = word_timestamps.last().map(|w| w.end).unwrap_or(approx_end);
            tracing::debug!(
                "Seg word_timestamps count={} bounds [{:.2}-{:.2}]",
                word_timestamps.len(), seg_start, seg_end
            );
            let words_opt = (!word_timestamps.is_empty()).then_some(word_timestamps);
        
            // Embedding and speaker identification (speaker diarization) - if enabled
            let mut speaker_id = None;
            if num_segments > 0 {
                speaker_id = speech_segment.speaker_id.clone();
            }

            total_chars += text.len();

            let segment = Segment {
                speaker_id,
                start: seg_start,
                end: seg_end,
                text,
                words: words_opt,
            };

            // Emit new segment to callback
            if let Some(cb) = new_segment_callback {
                cb(seg_index, &segment, crate::types::SegmentStage::Transcribe);
                seg_index += 1;
            }

            // Emit progress update to callback
            if let Some(progress_callback) = progress_callback {
                tracing::trace!("progress: {} * {} / 100", i, speech_segments.len());
                let progress = ((i + 1) as f64 / speech_segments.len() as f64 * 100.0) as i32;
                progress_callback(progress, ProgressType::Transcribe, "progressSteps.transcribe");
            }
            push_segment_clamped(&mut segments, segment);
        }
    }

    tracing::debug!("Empty segments: {}", empty_segments);
    tracing::debug!("Total characters: {}", total_chars);
    tracing::debug!("Segments: {}", segments.len());

    // Clear progress bridge to avoid dangling references beyond this async call
    if let Ok(mut slot) = PROGRESS_CALLBACK.lock() { *slot = None; }

    Ok((segments, detected_lang))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seg(start: f64, seconds: f64) -> SpeechSegment {
        let len = (seconds * 16000.0) as usize;
        SpeechSegment {
            start,
            end: start + seconds,
            samples: vec![0i16; len],
            speaker_id: Some("S1".into()),
        }
    }

    // whisper-rs has no getters, so read the params through their Debug output.
    fn assert_params(advanced: Option<crate::types::AdvancedTranscribe>, expected: [&str; 3]) {
        let options = TranscribeOptions { advanced, ..Default::default() };
        let params = format!("{:?}", setup_params(&options));
        for field in expected {
            assert!(params.contains(field), "missing `{field}` in {params}");
        }
    }

    #[test]
    fn decoder_options_reach_whisper_and_default_when_omitted() {
        let defaults = ["beam_size: 5,", "entropy_thold: 2.4,", "suppress_nst: false,"];
        assert_params(None, defaults);
        assert_params(Some(Default::default()), defaults);
        assert_params(
            Some(crate::types::AdvancedTranscribe {
                best_of_or_beam_size: Some(8),
                entropy_threshold: Some(1.6),
                suppress_non_speech_tokens: Some(true),
                ..Default::default()
            }),
            ["beam_size: 8,", "entropy_thold: 1.6,", "suppress_nst: true,"],
        );
    }

    #[test]
    fn short_segments_pass_through() {
        let out = split_overlong_segments(vec![seg(0.0, 10.0), seg(20.0, 30.0)]);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].start, 0.0);
        assert_eq!(out[0].end, 10.0);
        assert_eq!(out[1].speaker_id.as_deref(), Some("S1"));
    }

    #[test]
    fn overlong_segment_is_split_contiguously_within_cap() {
        let out = split_overlong_segments(vec![seg(5.0, 75.0)]);
        assert!(out.len() >= 3, "75s should split into at least 3 chunks, got {}", out.len());
        let max_samples = (MAX_WHISPER_CHUNK_SECONDS * 16000.0) as usize;
        for chunk in &out {
            assert!(chunk.samples.len() <= max_samples);
            assert!((chunk.start + chunk.samples.len() as f64 / 16000.0 - chunk.end).abs() < 1e-9);
            assert_eq!(chunk.speaker_id.as_deref(), Some("S1"));
        }
        // Chunks are contiguous and cover the original range.
        assert_eq!(out[0].start, 5.0);
        assert_eq!(out.last().unwrap().end, 80.0);
        for w in out.windows(2) {
            assert_eq!(w[0].end, w[1].start);
        }
    }

    #[test]
    fn dtw_base_comes_from_the_name_or_the_header() {
        use crate::ggml_header::synthetic_header;
        let dir = std::env::temp_dir().join(format!("dtw-base-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let missing = dir.join("missing.bin");

        // Catalogue names don't need the file.
        assert_eq!(dtw_base_model("small", &missing), Some("small"));
        assert_eq!(dtw_base_model("large-v3-turbo", &missing), Some("large-v3-turbo"));

        // An imported model's header picks the preset.
        let fine_tune = dir.join("fine-tune.bin");
        std::fs::write(&fine_tune, synthetic_header(51866, 32, 32, 128)).unwrap();
        assert_eq!(dtw_base_model("custom:abc", &fine_tune), Some("large-v3"));
        assert!(dtw_preset("large-v2").is_some());

        // Unknown shape, unreadable or non-GGML file: DTW off.
        let distil = dir.join("distil.bin");
        std::fs::write(&distil, synthetic_header(51866, 32, 2, 128)).unwrap();
        assert_eq!(dtw_base_model("custom:def", &distil), None);
        assert_eq!(dtw_base_model("custom:ghi", &missing), None);
        let ct2 = dir.join("model.bin");
        std::fs::write(&ct2, b"not a ggml file at all, but long enough to read a header").unwrap();
        assert_eq!(dtw_base_model("custom:jkl", &ct2), None);

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
