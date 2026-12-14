//! Full-context GigaAM Multilingual-v2 RNN-T INT8 inference.
//! Ported from transcribe-rs a8cc5a66eba4b1f5d9436802041b785f1126e6d6 (MIT, see LICENSE-transcribe-rs).

use std::path::Path;

use ndarray::{Array2, ArrayView3, Axis, Ix3};
use ort::{inputs, session::Session, value::TensorRef};
use sentencepiece_rs::SentencePieceProcessor;

use crate::vendor::features::log_mel_spectrogram;
use crate::vendor::onnx::{Quantization, session::create_cpu_session};
use crate::vendor::{TranscribeError, TranscriptionResult};

const PREFIX: &str = "multilingual_v2_rnnt";
const SAMPLE_RATE: usize = 16_000;
const WINDOW_LENGTH: usize = 320;
const HOP_LENGTH: usize = 160;
const MEL_BINS: usize = 64;
const LANGUAGE_SLOTS: usize = 32;
const MAX_SAMPLES: usize = 30 * SAMPLE_RATE;
const CPU_INTRA_OP_THREADS: usize = 3;

/// The reference front end's exact window and filterbank as little-endian f32:
/// the window (320 values), then the filterbank as [64 mels][161 bins].
/// Extracted from `multilingual_v2_rnnt_mel.npz` of the pinned package (revision
/// 2ba2f3882940b11703320abcbf3163b0247a57ef, sha256 8c6fe983296b38324dc41bff809d65dd9199d064f7873936d0b9e71f2e53784d).
/// Kept bit-exact: the crate's computed filterbank differs by ~1e-5, enough to
/// change formatting decisions (digits vs words, punctuation) on some clips.
const MEL_FRONTEND: &[u8] = include_bytes!("mel_frontend.f32");

// The released encoder uses slot 0 for automatic conditioning, then these slots in order.
const LANGUAGES: &[&str] = &[
    "ru", "en", "kk", "ky", "uz", "be", "fr", "es", "ba", "ka", "hy", "ro", "tk", "az", "tg", "de",
    "it", "nl", "pl", "pt", "tt",
];

#[derive(Debug, Clone, Default)]
pub struct GigaamMultilingualV2Params {
    /// Single source-language code. None and "auto" select automatic conditioning.
    pub language: Option<String>,
}

pub struct GigaamMultilingualV2Model {
    encoder: Session,
    advance: Session,
    tokenizer: SentencePieceProcessor,
    window: Vec<f32>,
    filterbank: Array2<f32>,
}

fn mel_frontend() -> (Vec<f32>, Array2<f32>) {
    let values: Vec<f32> = (0..MEL_FRONTEND.len() / 4)
        .map(|i| {
            let b = &MEL_FRONTEND[4 * i..4 * i + 4];
            f32::from_le_bytes([b[0], b[1], b[2], b[3]])
        })
        .collect();
    let bins = WINDOW_LENGTH / 2 + 1;
    assert_eq!(values.len(), WINDOW_LENGTH + MEL_BINS * bins);
    let (window, filterbank) = values.split_at(WINDOW_LENGTH);
    let filterbank = Array2::from_shape_vec((MEL_BINS, bins), filterbank.to_vec())
        .expect("embedded filterbank shape");
    (window.to_vec(), filterbank)
}

impl GigaamMultilingualV2Model {
    /// Load the published full-context INT8 package. The model emits the formatted E2E head.
    pub fn load(model_dir: &Path, quantization: &Quantization) -> Result<Self, TranscribeError> {
        if *quantization != Quantization::Int8 {
            return Err(TranscribeError::Config(
                "GigaAM Multilingual-v2 requires the INT8 package".into(),
            ));
        }
        let encoder = model_dir.join(format!("{PREFIX}_encoder.int8.onnx"));
        let advance = model_dir.join(format!("{PREFIX}_advance.onnx"));
        let tokenizer = model_dir.join(format!("{PREFIX}_e2e_tokenizer.model"));
        for path in [&encoder, &advance, &tokenizer] {
            if !path.is_file() {
                return Err(TranscribeError::ModelNotFound(path.clone()));
            }
        }

        let tokenizer = SentencePieceProcessor::open(tokenizer)
            .map_err(|err| TranscribeError::Config(format!("GigaAM E2E tokenizer: {err}")))?;
        let (window, filterbank) = mel_frontend();
        Ok(Self {
            // Core ML can claim operators in this INT8 graph but fail at execution.
            encoder: create_cpu_session(&encoder, CPU_INTRA_OP_THREADS)?,
            advance: create_cpu_session(&advance, CPU_INTRA_OP_THREADS)?,
            tokenizer,
            window,
            filterbank,
        })
    }

    pub fn transcribe_with(
        &mut self,
        samples: &[f32],
        params: &GigaamMultilingualV2Params,
    ) -> Result<TranscriptionResult, TranscribeError> {
        self.infer(samples, params.language.as_deref())
    }

    fn infer(
        &mut self,
        samples: &[f32],
        language: Option<&str>,
    ) -> Result<TranscriptionResult, TranscribeError> {
        let mut language_vector = Array2::<f32>::zeros((1, LANGUAGE_SLOTS));
        language_vector[[0, language_slot(language)?]] = 1.0;
        if samples.len() < WINDOW_LENGTH {
            return Ok(TranscriptionResult {
                text: String::new(),
                segments: None,
            });
        }
        if samples.len() > MAX_SAMPLES {
            return Err(TranscribeError::Audio(
                "GigaAM Multilingual-v2 requires clips of at most 30 seconds".into(),
            ));
        }

        let features = log_mel_spectrogram(samples, HOP_LENGTH, &self.window, &self.filterbank);
        let frame_count = features.nrows() as i64;
        let features = features
            .reversed_axes()
            .as_standard_layout()
            .into_owned()
            .insert_axis(Axis(0));
        let lengths = ndarray::arr1(&[frame_count]);
        let mut encoded = self.encoder.run(inputs! {
            "audio_signal" => TensorRef::from_array_view(features.view())?,
            "length" => TensorRef::from_array_view(lengths.view())?,
            "language_vector" => TensorRef::from_array_view(language_vector.view())?,
        })?;
        let projected = encoded
            .remove("head_outputs")
            .ok_or_else(|| TranscribeError::Inference("Missing GigaAM head_outputs".into()))?;
        let lengths = encoded
            .remove("encoded_len")
            .ok_or_else(|| TranscribeError::Inference("Missing GigaAM encoded_len".into()))?;
        let decoded = self
            .advance
            .run(inputs! { "projected" => projected, "lengths" => lengths })?;
        let tokens = decoded
            .get("tokens")
            .ok_or_else(|| TranscribeError::Inference("Missing GigaAM tokens".into()))?
            .try_extract_array::<i64>()?
            .into_dimensionality::<Ix3>()?;
        let ids = formatted_token_ids(tokens)?;
        let text = self
            .tokenizer
            .decode_ids(&ids)
            .map_err(|err| TranscribeError::Inference(format!("GigaAM E2E decode: {err}")))?;
        Ok(TranscriptionResult {
            text,
            segments: None,
        })
    }
}

fn formatted_token_ids(tokens: ArrayView3<'_, i64>) -> Result<Vec<usize>, TranscribeError> {
    if tokens.shape()[1..] != [2, 1] {
        return Err(TranscribeError::Inference(
            "Invalid GigaAM token dimensions".into(),
        ));
    }
    // Advance emits [step, head, batch]. The published head order is E2E, raw.
    Ok(tokens
        .slice(ndarray::s![.., 0, 0])
        .iter()
        .filter(|&&id| id >= 0)
        .map(|&id| id as usize)
        .collect())
}

fn language_slot(language: Option<&str>) -> Result<usize, TranscribeError> {
    match language.unwrap_or("auto") {
        "auto" => Ok(0),
        language => {
            let code = if language == "kz" { "kk" } else { language };
            LANGUAGES
                .iter()
                .position(|&item| item == code)
                .map(|index| index + 1)
                .ok_or_else(|| {
                    TranscribeError::Config(format!("Unsupported GigaAM language hint: {language}"))
                })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{TranscribeError, formatted_token_ids, language_slot, mel_frontend};

    #[test]
    fn embedded_mel_frontend_is_a_hann_window_and_htk_filterbank() {
        let (window, filterbank) = mel_frontend();
        assert_eq!(window.len(), 320);
        assert_eq!(filterbank.dim(), (64, 161));
        // Periodic Hann: zero at the start, one at the centre.
        assert_eq!(window[0], 0.0);
        assert!((window[160] - 1.0).abs() < 1e-6);
        // Every mel band is non-empty. Low bands are narrower than one FFT bin, so
        // their sampled peaks can sit well below one.
        for band in filterbank.rows() {
            let peak = band.iter().cloned().fold(0.0f32, f32::max);
            assert!(peak > 0.0 && peak <= 1.0, "{peak}");
            assert!(band.iter().all(|&v| v >= 0.0));
        }
    }

    #[test]
    fn formatted_tokens_use_the_e2e_head_and_skip_padding() {
        let tokens = ndarray::arr3(&[[[7], [21]], [[-1], [22]], [[9], [-1]]]);
        assert_eq!(formatted_token_ids(tokens.view()).unwrap(), vec![7, 9]);
    }

    #[test]
    fn language_slots_match_multilingual_v2_encoder() {
        // Slot 0 is automatic. The released encoder config assigns these to 1–21.
        let expected = [
            "ru", "en", "kk", "ky", "uz", "be", "fr", "es", "ba", "ka", "hy", "ro", "tk", "az",
            "tg", "de", "it", "nl", "pl", "pt", "tt",
        ];
        for (index, code) in expected.into_iter().enumerate() {
            assert_eq!(language_slot(Some(code)).unwrap(), index + 1, "{code}");
        }
        assert_eq!(language_slot(None).unwrap(), 0);
        assert_eq!(language_slot(Some("auto")).unwrap(), 0);
        assert_eq!(language_slot(Some("kz")).unwrap(), 3);
        assert!(matches!(
            language_slot(Some("xx")),
            Err(TranscribeError::Config(_))
        ));
    }
}
