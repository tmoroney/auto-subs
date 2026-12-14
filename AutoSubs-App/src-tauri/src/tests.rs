use crate::transcription_api::{FrontendTranscribeOptions, density_char_limits, transcribe_audio};
use std::fs;
use tauri::test::{mock_builder, mock_context, noop_assets};

#[cfg(test)]
mod tests {
    use super::*;

    // Both integration fixtures drive the same process-wide transcription API.
    static TRANSCRIPTION_TEST: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    #[test]
    fn density_char_limits_profiles() {
        let en = density_char_limits("en".into());
        assert_eq!((en.less, en.standard, en.more), (27, 38, 49));

        let ja = density_char_limits("ja".into());
        assert_eq!((ja.less, ja.standard, ja.more), (14, 20, 26));

        let auto = density_char_limits("auto".into());
        assert_eq!((auto.less, auto.standard, auto.more), (en.less, en.standard, en.more));
    }

    #[test]
    fn caption_styles_resolve_per_language() {
        use crate::transcription_api::caption_styles;
        let en = caption_styles(Some("en".into()), None);
        assert_eq!((en.film.max_lines_per_subtitle, en.film.custom_density_unit, en.film.amount), (2, "chars", 42));
        assert_eq!(en.film.reading_speed, 20.0);
        assert_eq!((en.social.custom_density_unit, en.social.amount), ("words", 3));
        assert_eq!((en.youtube.max_lines_per_subtitle, en.youtube.amount), (1, 42));

        let ja = caption_styles(Some("ja".into()), None);
        assert_eq!((ja.film.amount, ja.film.reading_speed), (16, 7.0));
        assert_eq!(caption_styles(Some("auto".into()), None).film, en.film);

        // A transcript whose model reported no language gets its text's script.
        let detected = caption_styles(Some("auto".into()), Some("今日はいい天気ですね".into()));
        assert_eq!(detected.film, ja.film);
        // A reported language wins over the text.
        assert_eq!(caption_styles(Some("en".into()), Some("今日は".into())).film, en.film);
    }

    #[test]
    fn partial_timing_waits_for_the_style() {
        use crate::transcription_api::FrontendCueTiming;
        // A maximum alone is checked once the style's minimum is known.
        let max_only = FrontendCueTiming { max_cue_duration: Some(0.9), ..Default::default() };
        assert!(max_only.to_engine().is_ok());
        let crossed = FrontendCueTiming { min_cue_duration: Some(4.0), max_cue_duration: Some(2.0), ..Default::default() };
        assert!(crossed.to_engine().is_err());
        let negative = FrontendCueTiming { min_cue_gap: Some(-1.0), ..Default::default() };
        assert!(negative.to_engine().is_err());
    }

    #[test]
    fn reformat_keeps_the_media_end_across_ipc_calls() {
        use tauri::{
            WebviewWindowBuilder,
            ipc::{CallbackFn, InvokeBody},
            test::{INVOKE_KEY, get_ipc_response},
            webview::InvokeRequest,
        };
        let app = mock_builder()
            .invoke_handler(tauri::generate_handler![crate::transcription_api::reformat_subtitles])
            .build(mock_context(noop_assets()))
            .unwrap();
        let view = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let reformat = |segments, options| {
            get_ipc_response(
                &view,
                InvokeRequest {
                    cmd: "reformat_subtitles".into(),
                    callback: CallbackFn(0),
                    error: CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: InvokeBody::Json(serde_json::json!({
                        "segments": segments, "options": options
                    })),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.into(),
                },
            )
            .unwrap()
            .deserialize::<serde_json::Value>()
            .unwrap()
        };
        let raw = serde_json::json!([{ "start": 41.7, "end": 41.9, "text": "Ending" }]);
        let prepared = reformat(raw.clone(), serde_json::json!({
            "mediaEnd": 42.0, "textDensity": "custom", "customMaxCharsPerLine": 100000
        }));
        assert_eq!(prepared[0]["end"], 42.0);
        let displayed = reformat(prepared, serde_json::json!({
            "mediaEnd": 42.0, "textDensity": "single", "textCase": "uppercase"
        }));
        assert_eq!(displayed[0]["text"], "ENDING");
        assert_eq!(displayed[0]["end"], 42.0);
        assert_eq!(reformat(raw.clone(), serde_json::json!({"mediaEnd": 43.2}))[0]["end"], 42.7);
        assert_eq!(reformat(raw, serde_json::json!({}))[0]["end"], 42.7);
    }

    // run with cargo test transcribe_audio_smoke -- --nocapture
    #[tokio::test(flavor = "multi_thread")]
    async fn transcribe_audio_smoke() {
        let _test = TRANSCRIPTION_TEST.lock().await;
        let app = mock_builder()
            .plugin(tauri_plugin_shell::init())
            .build(mock_context(noop_assets()))
            .expect("failed to build test app");
        let handle = app.handle().clone();

        // Use a portable test asset path (avoid absolute machine paths)
        let wav = format!("{}/tests/data/test-audio.wav", env!("CARGO_MANIFEST_DIR"));

        let options = FrontendTranscribeOptions {
            audio_path: wav,
            offset: None,
            model: "tiny.en".into(),
            lang: Some("en".into()),
            translate: Some(false),
            target_language: None,
            enable_dtw: Some(false),
            enable_gpu: Some(true),
            enable_diarize: Some(false),
            enable_forced_alignment: Some(false),
            enable_vad: None,
            vad_threshold: None,
            max_speakers: None,
            diarize_backend: None,
            density: None,
            max_lines: None,
            custom_max_chars_per_line: None,
            custom_max_words_per_line: None,
            timing: Default::default(),
            caption_style: None,
            text_case: None,
            remove_punctuation: None,
            censored_words: None,
            censor_style: None,
            custom_prompt: None,
            asr_model_path: None,
            vad_model_path: None,
            diarize_segment_path: None,
            diarize_embedding_path: None,
            diarize_sortformer_path: None,
            aligner_model_dir: None,
        };

        let res = transcribe_audio(handle, options).await;
        assert!(res.is_ok(), "transcription failed: {:?}", res.err());

        // Save resulting transcript to tests/data for inspection
        if let Ok(transcript) = res {
            let out_path = format!(
                "{}/tests/data/transcript-smoke.json",
                env!("CARGO_MANIFEST_DIR")
            );
            let json =
                serde_json::to_string_pretty(&transcript).expect("failed to serialize transcript");
            fs::write(&out_path, json).expect("failed to write transcript file");
            eprintln!("Saved transcript to {}", out_path);
        }
    }

    // Runs transcription while ensuring VAD model is present; saves a VAD transcript snapshot.
    // run with: cargo test transcribe_audio_with_vad -- --nocapture
    #[tokio::test(flavor = "multi_thread")]
    async fn transcribe_audio_with_vad() {
        let _test = TRANSCRIPTION_TEST.lock().await;
        let app = mock_builder()
            .plugin(tauri_plugin_shell::init())
            .build(mock_context(noop_assets()))
            .expect("failed to build test app");
        let handle = app.handle().clone();

        let wav = format!("{}/tests/data/jfk.wav", env!("CARGO_MANIFEST_DIR"));

        let options = FrontendTranscribeOptions {
            audio_path: wav,
            offset: None,
            model: "tiny.en".into(),
            lang: Some("en".into()),
            translate: Some(false),
            target_language: None,
            enable_dtw: Some(true),
            enable_gpu: Some(true),
            enable_diarize: Some(true),
            enable_forced_alignment: Some(false),
            enable_vad: Some(true),
            vad_threshold: None,
            max_speakers: None,
            diarize_backend: None,
            density: None,
            max_lines: None,
            custom_max_chars_per_line: None,
            custom_max_words_per_line: None,
            timing: Default::default(),
            caption_style: None,
            text_case: None,
            remove_punctuation: None,
            censored_words: None,
            censor_style: None,
            custom_prompt: None,
            asr_model_path: None,
            vad_model_path: None,
            diarize_segment_path: None,
            diarize_embedding_path: None,
            diarize_sortformer_path: None,
            aligner_model_dir: None,
        };

        let res = transcribe_audio(handle, options).await;
        assert!(res.is_ok(), "VAD transcription failed: {:?}", res.err());

        if let Ok(transcript) = res {
            let out_path = format!(
                "{}/tests/data/transcript-vad.json",
                env!("CARGO_MANIFEST_DIR")
            );
            let json = serde_json::to_string_pretty(&transcript)
                .expect("failed to serialize VAD transcript");
            fs::write(&out_path, json).expect("failed to write VAD transcript file");
            eprintln!("Saved VAD transcript to {}", out_path);
        }
    }
}
