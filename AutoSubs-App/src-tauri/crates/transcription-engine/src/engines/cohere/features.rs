//! Log-mel front end for Cohere Transcribe 2.0 ONNX encoders, which take
//! features instead of raw audio. Mirrors transformers'
//! `CohereAsrFeatureExtractor` with dither disabled: whole-signal
//! pre-emphasis, a centered 512-point STFT with a symmetric 400-sample Hann
//! window and zero padding, Slaney mel filters, `ln(x + 2^-24)`, then
//! per-bin normalization over the valid frames.

use ndarray::Array3;
use rustfft::{num_complex::Complex, FftPlanner};

pub const NUM_MELS: usize = 128;
const SAMPLE_RATE: f64 = 16_000.0;
const N_FFT: usize = 512;
const WIN_LENGTH: usize = 400;
const HOP_LENGTH: usize = 160;
const PREEMPHASIS: f32 = 0.97;
const LOG_ZERO_GUARD: f32 = 5.960_464_5e-8; // 2^-24
const NORM_EPS: f32 = 1e-5;

/// Returns features shaped `[1, NUM_MELS, frames]`.
pub fn log_mel(samples: &[f32]) -> Array3<f32> {
    let n = samples.len();
    let num_frames = 1 + n / HOP_LENGTH;
    let valid_frames = n / HOP_LENGTH;

    let pad = N_FFT / 2;
    let mut padded = vec![0.0f32; n + 2 * pad];
    for (i, &s) in samples.iter().enumerate() {
        padded[pad + i] = if i == 0 { s } else { s - PREEMPHASIS * samples[i - 1] };
    }

    let window = centered_hann();
    let filters = mel_filters();
    let fft = FftPlanner::<f32>::new().plan_fft_forward(N_FFT);
    let mut buffer = vec![Complex::new(0.0f32, 0.0); N_FFT];
    let mut power = vec![0.0f32; N_FFT / 2 + 1];
    let mut features = Array3::<f32>::zeros((1, NUM_MELS, num_frames));

    for t in 0..num_frames {
        let frame = &padded[t * HOP_LENGTH..t * HOP_LENGTH + N_FFT];
        for ((b, &x), &w) in buffer.iter_mut().zip(frame).zip(&window) {
            *b = Complex::new(x * w, 0.0);
        }
        fft.process(&mut buffer);
        for (p, c) in power.iter_mut().zip(&buffer) {
            *p = c.norm_sqr();
        }
        for (m, (start, weights)) in filters.iter().enumerate() {
            let energy: f32 = weights
                .iter()
                .zip(&power[*start..])
                .map(|(w, p)| w * p)
                .sum();
            features[[0, m, t]] = (energy + LOG_ZERO_GUARD).ln();
        }
    }

    for m in 0..NUM_MELS {
        let mut row = features.slice_mut(ndarray::s![0, m, ..]);
        if valid_frames == 0 {
            row.fill(0.0);
            continue;
        }
        let mean = row.iter().take(valid_frames).sum::<f32>() / valid_frames as f32;
        let variance = row
            .iter()
            .take(valid_frames)
            .map(|x| (x - mean) * (x - mean))
            .sum::<f32>()
            / (valid_frames.saturating_sub(1).max(1)) as f32;
        let std = variance.sqrt() + NORM_EPS;
        for (t, x) in row.iter_mut().enumerate() {
            *x = if t < valid_frames { (*x - mean) / std } else { 0.0 };
        }
    }

    features
}

/// Symmetric (`periodic=False`) Hann window, zero-padded to `N_FFT` and
/// centered as `torch.stft` does when `win_length < n_fft`.
fn centered_hann() -> Vec<f32> {
    let offset = (N_FFT - WIN_LENGTH) / 2;
    let mut window = vec![0.0f32; N_FFT];
    for k in 0..WIN_LENGTH {
        let phase = 2.0 * std::f64::consts::PI * k as f64 / (WIN_LENGTH - 1) as f64;
        window[offset + k] = (0.5 - 0.5 * phase.cos()) as f32;
    }
    window
}

fn hz_to_mel(hz: f64) -> f64 {
    const MIN_LOG_HZ: f64 = 1000.0;
    let f_sp = 200.0 / 3.0;
    if hz >= MIN_LOG_HZ {
        MIN_LOG_HZ / f_sp + (hz / MIN_LOG_HZ).ln() / (6.4f64.ln() / 27.0)
    } else {
        hz / f_sp
    }
}

fn mel_to_hz(mel: f64) -> f64 {
    const MIN_LOG_HZ: f64 = 1000.0;
    let f_sp = 200.0 / 3.0;
    let min_log_mel = MIN_LOG_HZ / f_sp;
    if mel >= min_log_mel {
        MIN_LOG_HZ * ((6.4f64.ln() / 27.0) * (mel - min_log_mel)).exp()
    } else {
        mel * f_sp
    }
}

/// Slaney-scale, Slaney-normalized triangular filters (librosa defaults),
/// stored sparsely as `(first_fft_bin, weights)`.
fn mel_filters() -> Vec<(usize, Vec<f32>)> {
    let num_bins = N_FFT / 2 + 1;
    let nyquist = SAMPLE_RATE / 2.0;
    let fft_freqs: Vec<f64> = (0..num_bins)
        .map(|i| nyquist * i as f64 / (num_bins - 1) as f64)
        .collect();
    let mel_max = hz_to_mel(nyquist);
    let edges: Vec<f64> = (0..NUM_MELS + 2)
        .map(|i| mel_to_hz(mel_max * i as f64 / (NUM_MELS + 1) as f64))
        .collect();

    (0..NUM_MELS)
        .map(|m| {
            let (left, center, right) = (edges[m], edges[m + 1], edges[m + 2]);
            let norm = 2.0 / (right - left);
            let dense: Vec<f32> = fft_freqs
                .iter()
                .map(|&f| {
                    let lower = (f - left) / (center - left);
                    let upper = (right - f) / (right - center);
                    (lower.min(upper).max(0.0) * norm) as f32
                })
                .collect();
            let start = dense.iter().position(|&w| w > 0.0).unwrap_or(0);
            let end = dense.iter().rposition(|&w| w > 0.0).map_or(start, |e| e + 1);
            (start, dense[start..end].to_vec())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_count_matches_centered_stft() {
        assert_eq!(log_mel(&vec![0.1; 16_000]).shape(), &[1, NUM_MELS, 101]);
        assert_eq!(log_mel(&[]).shape(), &[1, NUM_MELS, 1]);
    }

    #[test]
    fn matches_transformers_feature_extractor() {
        // Reference values from transformers' CohereAsrFeatureExtractor
        // (dither=0) on the same synthetic signal.
        let samples: Vec<f32> = (0..16_080)
            .map(|i| {
                let i = i as f32;
                (i * 0.05).sin() * 0.3 + (i * 0.31).sin() * 0.1 + (i * i * 1e-6).sin() * 0.05
            })
            .collect();
        let features = log_mel(&samples);
        assert_eq!(features.shape(), &[1, NUM_MELS, 101]);
        let expected = [
            (0, 0, 1.425_543),
            (5, 1, 0.070_577),
            (20, 50, 0.385_844),
            (64, 30, -0.131_951),
            (100, 77, -0.124_012),
            (127, 99, -0.115_215),
            (40, 100, 0.0),
        ];
        for (m, t, want) in expected {
            let got = features[[0, m, t]];
            assert!((got - want).abs() < 2e-3, "mel {m} frame {t}: got {got}, want {want}");
        }
    }

    #[test]
    fn padding_frame_is_zero_and_valid_frames_are_normalized() {
        let samples: Vec<f32> = (0..16_080)
            .map(|i| (i as f32 * 0.05).sin() * 0.3 + (i as f32 * 0.31).sin() * 0.1)
            .collect();
        let features = log_mel(&samples);
        let valid = samples.len() / HOP_LENGTH;
        for m in [0, 40, 127] {
            let row = features.slice(ndarray::s![0, m, ..]);
            assert_eq!(row[valid], 0.0);
            let mean = row.iter().take(valid).sum::<f32>() / valid as f32;
            assert!(mean.abs() < 1e-3, "bin {m} mean {mean}");
        }
    }
}
