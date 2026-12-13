// Subtitle post-processing for timestamped transcription output.
//
// Pipeline: normalize engine tokens, establish speaker/pause/sentence boundaries,
// apply content transforms, wrap at punctuation or balanced legal boundaries,
// then schedule minimum display duration without overlapping the next cue.
//
// Input words are assumed to be chronological. Punctuation may be attached or
// emitted as standalone tokens; both forms are normalized here.

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use crate::types::{WordTimestamp, Segment};
use unicode_segmentation::UnicodeSegmentation;
use once_cell::sync::Lazy;
use regex::Regex;

/// Matches any run of characters that are NOT letters, digits, whitespace, apostrophe, or
/// asterisk. The asterisk is preserved so that censor markers (e.g. "f******k") survive
/// an optional punctuation-removal pass. This is a superset of the old JS regex
/// `[^\p{L}\p{N}\s']+`, which accidentally stripped censor asterisks.
static PUNCT_RE: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"[^\p{L}\p{N}\s'*]+").expect("valid punctuation regex"));

/// Internal working token type used during processing.
#[derive(Clone, Debug)]
struct Tok {
    pub word: String,
    pub punc: String,
    pub start: f64,
    pub end: f64,
    pub prob: Option<f32>,
    pub speaker: Option<String>,
    pub leading_space: bool, // whether original token text began with a space/newline
    /// True if this token is the first word of a new whisper segment that was
    /// preceded by a meaningful pause. Used to force line + cue breaks so the
    /// formatter respects whisper's natural utterance boundaries instead of
    /// re-merging short utterances across silence gaps.
    pub segment_break: bool,
    /// False for the second and later characters of a word that was split
    /// into characters (no-space scripts); splitting a subtitle there cuts a word.
    pub word_start: bool,
}

/// Minimum inter-segment silence (seconds) for a whisper segment boundary to
/// be promoted to a forced cue break. Below this we assume whisper sub-split
/// the same phrase rather than detecting a real pause.
const SEGMENT_BREAK_GAP_SEC: f64 = 0.3;

/// Maximum gap between two tokens for the right token to be treated as a BPE
/// sub-word continuation of the left token. Larger gaps are treated as separate
/// words, which prevents a token that merely has no leading space from being
/// treated as a continuation and suppressing sentence-end line breaks.
const SUBWORD_GAP_SEC: f64 = 0.03;

#[inline]
fn round3(x: f64) -> f64 { (x * 1000.0).round() / 1000.0 }

/// User-facing text density control that scales `max_chars_per_line`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum TextDensity {
    Less,
    Standard,
    More,
    Single,
    Custom,
}

impl Default for TextDensity {
    fn default() -> Self { Self::Standard }
}

/// User-facing case transform applied after structural line-wrapping.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TextCase {
    None,
    Lowercase,
    Uppercase,
    Titlecase,
}

impl Default for TextCase {
    fn default() -> Self { Self::None }
}

/// Which letters to replace when a word matches the censor list.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CensorStyle {
    #[default]
    Middle,
    Whole,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PostProcessConfig {
    /// Max characters per rendered line (CPL)
    pub max_chars_per_line: usize, // e.g., 38
    /// Max lines per subtitle cue (commonly 2)
    pub max_lines: usize,          // e.g., 2
    /// If a pause between words >= this, we consider it a strong split candidate
    pub split_gap_sec: f64,        // e.g., 0.5
    /// Minimum duration per subtitle cue
    pub min_sub_dur: f64,          // e.g., 1.0
    /// Maximum duration per subtitle cue
    pub max_sub_dur: f64,          // e.g., 6.0
    pub insert_interword_space: bool,   // false for CJK
    pub enforce_kinsoku: bool,          // true for JA
    /// When true, emit one word per subtitle cue (set by TextDensity::Single)
    pub single_word: bool,
    /// Content formatting: case transform applied to rendered words.
    #[serde(default)]
    pub text_case: TextCase,
    /// Content formatting: strip non-letter/digit/whitespace/apostrophe characters from rendered text.
    #[serde(default)]
    pub remove_punctuation: bool,
    /// Content formatting: case-insensitive list of words to censor.
    #[serde(default)]
    pub censored_words: Vec<String>,
    #[serde(default)]
    pub censor_style: CensorStyle,
    /// Max words per rendered line (Custom density "words" unit). `None` = char limit only.
    #[serde(default)]
    pub max_words_per_line: Option<usize>,
    /// Reading speed limit in characters per second. A cue that would read
    /// faster stays on screen longer, into the silence after it. `None` = off.
    #[serde(default)]
    pub max_chars_per_sec: Option<f64>,
    /// Minimum time between one cue's end and the next cue's start, so the
    /// viewer sees the change. 0 lets cues touch.
    #[serde(default)]
    pub min_gap_sec: f64,
}

/// Timing limits requested by the caller. Each `None` keeps the profile default.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct CueTiming {
    /// Characters per second; `Some(0.0)` or `None` turns the limit off.
    pub max_chars_per_sec: Option<f64>,
    /// Shortest time a cue stays on screen, in seconds.
    pub min_duration: Option<f64>,
    /// Longest time a cue stays on screen, in seconds; longer speech splits.
    pub max_duration: Option<f64>,
    /// Minimum gap between cues, in seconds.
    pub min_gap: Option<f64>,
}

impl Default for PostProcessConfig {
    fn default() -> Self {
        Self {
            max_chars_per_line: 38,
            max_lines: 1,
            split_gap_sec: 0.5,
            min_sub_dur: 1.0,
            max_sub_dur: 6.0,
            insert_interword_space: true,
            enforce_kinsoku: false,
            single_word: false,
            text_case: TextCase::None,
            remove_punctuation: false,
            censored_words: Vec::new(),
            censor_style: CensorStyle::default(),
            max_words_per_line: None,
            max_chars_per_sec: None,
            min_gap_sec: 0.0,
        }
    }
}

impl PostProcessConfig {
    /// Build a config from a ScriptProfile preset.
    pub fn with_profile(p: ScriptProfile) -> Self {
        let mut cfg = Self::default();
        apply_profile(&mut cfg, p);
        cfg
    }

    /// Build a config from a language code by inferring the appropriate ScriptProfile.
    pub fn for_language(lang: &str) -> Self {
        Self::with_profile(profile_for_lang(lang))
    }

    /// Build a config by scanning the transcribed text for the dominant script.
    /// Used when the engine reports no detected language (e.g. `language = "auto"`
    /// with SenseVoice/Canary/Cohere/Parakeet), so CJK/Korean/RTL/Indic/SE-Asian
    /// output is not formatted with Latin spacing/wrapping rules.
    pub fn for_text(text: &str) -> Self {
        Self::with_profile(profile_for_text(text))
    }

    /// Scale `max_chars_per_line` by density factor (~0.7 / 1.0 / 1.3).
    pub fn apply_density(&mut self, density: TextDensity) {
        match density {
            TextDensity::Single => {
                self.single_word = true;
            }
            TextDensity::Custom => {
                // Custom density doesn't modify max_chars_per_line here;
                // it should be set directly by the caller using custom_max_chars_per_line
            }
            other => {
                let factor = match other {
                    TextDensity::Less => 0.7,
                    TextDensity::Standard => 1.0,
                    TextDensity::More => 1.3,
                    TextDensity::Single | TextDensity::Custom => unreachable!(),
                };
                self.max_chars_per_line = ((self.max_chars_per_line as f64) * factor).round() as usize;
            }
        }
    }

    /// Apply the Custom density limit. Words take priority when given, but only for
    /// scripts that separate words with spaces; for no-space scripts (CJK, Thai…)
    /// tokens are single characters, so fall back to the char limit / profile CPL.
    pub fn apply_custom_limit(&mut self, max_chars: Option<usize>, max_words: Option<usize>) {
        match max_words.filter(|w| *w >= 1) {
            Some(w) if self.insert_interword_space => {
                self.max_words_per_line = Some(w);
                self.max_chars_per_line = usize::MAX;
            }
            _ => {
                if let Some(c) = max_chars {
                    // A character limit replaces any word limit set before (by a style).
                    self.max_words_per_line = None;
                    self.max_chars_per_line = c;
                }
            }
        }
    }

    /// Apply caller timing limits, rejecting values the scheduler can't honour.
    pub fn apply_timing(&mut self, timing: &CueTiming) -> Result<(), String> {
        let check = |name: &str, value: Option<f64>, max: f64| match value {
            Some(v) if !v.is_finite() || v < 0.0 || v > max => {
                Err(format!("{name} must be between 0 and {max}, got {v}"))
            }
            _ => Ok(()),
        };
        check("reading speed", timing.max_chars_per_sec, 100.0)?;
        check("minimum duration", timing.min_duration, 10.0)?;
        check("maximum duration", timing.max_duration, 60.0)?;
        check("minimum gap", timing.min_gap, 2.0)?;

        let min_duration = timing.min_duration.unwrap_or(self.min_sub_dur);
        let max_duration = timing.max_duration.unwrap_or(self.max_sub_dur);
        if max_duration > 0.0 && max_duration < min_duration {
            return Err(format!(
                "maximum duration ({max_duration}s) is shorter than the minimum ({min_duration}s)"
            ));
        }
        if let Some(cps) = timing.max_chars_per_sec {
            self.max_chars_per_sec = (cps > 0.0).then_some(cps);
        }
        self.min_sub_dur = min_duration;
        self.max_sub_dur = max_duration;
        if let Some(gap) = timing.min_gap {
            self.min_gap_sec = gap;
        }
        Ok(())
    }

    /// Apply a caption style's layout and timing for a script, replacing any
    /// line count, line limit and timing set before.
    pub fn apply_style(&mut self, style: FormatStyle, script: StyleScript) -> Result<(), String> {
        let values = style_values(style, script);
        self.single_word = false;
        self.max_lines = values.lines;
        self.max_words_per_line = None;
        self.apply_custom_limit(values.max_chars_per_line, values.max_words_per_line);
        self.apply_timing(&values.timing)
    }

    /// Convenience constructors for common profiles
    pub fn latin() -> Self { Self::with_profile(ScriptProfile::Latin) }
    pub fn cjk() -> Self { Self::with_profile(ScriptProfile::CJK) }
    pub fn korean() -> Self { Self::with_profile(ScriptProfile::Korean) }
    pub fn se_asian_no_space() -> Self { Self::with_profile(ScriptProfile::SEAsianNoSpace) }
    pub fn rtl() -> Self { Self::with_profile(ScriptProfile::RTL) }
    pub fn indic() -> Self { Self::with_profile(ScriptProfile::Indic) }
}

/// A named caption style. The formatter picks its line layout and timing for
/// the script of the text, so one style works in every language.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FormatStyle {
    /// One line a subtitle for long-form online video: Film's line length
    /// and timing on a single line.
    Youtube,
    /// Short single lines for short-form video (Shorts, Reels, TikTok).
    Social,
    /// Broadcast television, after the BBC's guidelines.
    Broadcast,
    /// Film and streaming, after Netflix's timed text style guides.
    Film,
}

impl FormatStyle {
    pub const ALL: [FormatStyle; 4] =
        [FormatStyle::Youtube, FormatStyle::Social, FormatStyle::Broadcast, FormatStyle::Film];
}

/// Writing systems whose subtitle guidelines differ. Finer than
/// [`ScriptProfile`]: Japanese and Chinese wrap alike but read at very
/// different speeds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StyleScript { Latin, Japanese, Chinese, Korean, Thai, Arabic, Indic }

/// The script to take style values for: from the language code, or for
/// `auto` (and unknown codes the engine reports as such) from the text.
pub fn style_script(lang: &str, text: &str) -> StyleScript {
    let primary = lang.split(['-', '_']).next().unwrap_or(lang).to_ascii_lowercase();
    match primary.as_str() {
        "ja" => StyleScript::Japanese,
        "zh" | "yue" => StyleScript::Chinese,
        "auto" | "" | "none" => match profile_for_text(text) {
            ScriptProfile::CJK if has_kana(text) => StyleScript::Japanese,
            ScriptProfile::CJK => StyleScript::Chinese,
            ScriptProfile::Korean => StyleScript::Korean,
            ScriptProfile::SEAsianNoSpace => StyleScript::Thai,
            ScriptProfile::RTL => StyleScript::Arabic,
            ScriptProfile::Indic => StyleScript::Indic,
            ScriptProfile::Latin => StyleScript::Latin,
        },
        _ => match profile_for_lang(&primary) {
            ScriptProfile::CJK => StyleScript::Chinese,
            ScriptProfile::Korean => StyleScript::Korean,
            ScriptProfile::SEAsianNoSpace => StyleScript::Thai,
            ScriptProfile::RTL => StyleScript::Arabic,
            ScriptProfile::Indic => StyleScript::Indic,
            ScriptProfile::Latin => StyleScript::Latin,
        },
    }
}

fn has_kana(text: &str) -> bool {
    text.chars().any(|c| matches!(c as u32, 0x3040..=0x30FF))
}

/// What a style resolves to for one script.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StyleValues {
    pub lines: usize,
    /// Line limit in characters, or `None` when the limit is in words.
    pub max_chars_per_line: Option<usize>,
    pub max_words_per_line: Option<usize>,
    pub timing: CueTiming,
}

/// A style's layout and timing for a script.
///
/// Values are per writing system, not per language: every language maps to
/// one of these scripts (unknown ones to Latin, or by the script of the text),
/// so no language goes without values.
///
/// Film follows the SDH (same-language caption) sections of Netflix's timed
/// text style guides for adult programs. AutoSubs transcribes speech nearly
/// word for word, which is what SDH limits are set for; translated subtitle
/// limits assume condensed text and read slower. Latin 42 characters a line
/// at 20 a second (English, German, Dutch, Danish, Portuguese and others
/// agree); Japanese 16 at 7; Chinese 18 at 11; Korean 16 at 14; Thai 35 at 20;
/// Hindi 42 at 25, used for every Indic script. The Arabic guide couldn't be
/// read, so Arabic and Hebrew take the Latin values. On screen 5/6 s to 7 s,
/// with a two-frame gap at 24 fps. Korean counts spaces and Latin characters
/// as half a character, which isn't modelled, so its lines come out a little
/// short.
///
/// Broadcast follows the BBC for Latin script: 37 characters a line. The BBC
/// reads at 160 to 180 words a minute by condensing text; verbatim speech
/// mostly can't, so the limit is 17 a second. The BBC's guide covers English
/// only, so other scripts use the Film values.
///
/// YouTube has no published guideline. It is Film on one line: Netflix's
/// limits are per line, so a single line within them stays readable, and it
/// adapts to every script without figures of its own.
///
/// Social is one short line: three words in scripts that space words, a few
/// characters in those that don't. Its timing is Film's.
pub fn style_values(style: FormatStyle, script: StyleScript) -> StyleValues {
    let (film_chars, film_cps) = match script {
        StyleScript::Latin => (42, 20.0),
        StyleScript::Japanese => (16, 7.0),
        StyleScript::Chinese => (18, 11.0),
        StyleScript::Korean => (16, 14.0),
        StyleScript::Thai => (35, 20.0),
        StyleScript::Arabic => (42, 20.0),
        StyleScript::Indic => (42, 25.0),
    };
    let film_timing = CueTiming {
        max_chars_per_sec: Some(film_cps),
        min_duration: Some(0.833),
        max_duration: Some(7.0),
        min_gap: Some(0.083),
    };
    match style {
        FormatStyle::Film => StyleValues {
            lines: 2,
            max_chars_per_line: Some(film_chars),
            max_words_per_line: None,
            timing: film_timing,
        },
        FormatStyle::Broadcast if script == StyleScript::Latin => StyleValues {
            lines: 2,
            max_chars_per_line: Some(37),
            max_words_per_line: None,
            timing: CueTiming {
                max_chars_per_sec: Some(17.0),
                min_duration: Some(1.0),
                max_duration: Some(7.0),
                min_gap: Some(0.08),
            },
        },
        FormatStyle::Broadcast => style_values(FormatStyle::Film, script),
        FormatStyle::Youtube => StyleValues { lines: 1, ..style_values(FormatStyle::Film, script) },
        FormatStyle::Social => {
            let (chars, words) = match script {
                StyleScript::Japanese | StyleScript::Chinese => (Some(8), None),
                StyleScript::Thai => (Some(15), None),
                _ => (None, Some(3)),
            };
            StyleValues { lines: 1, max_chars_per_line: chars, max_words_per_line: words, timing: film_timing }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScriptProfile { Latin, CJK, Korean, SEAsianNoSpace, RTL, Indic }

pub fn apply_profile(cfg: &mut PostProcessConfig, p: ScriptProfile) {
    match p {
        ScriptProfile::Latin => {
            cfg.max_chars_per_line = 38; // previously 36..=40; pick 38
            cfg.insert_interword_space = true;
            cfg.enforce_kinsoku = false;
        }
        ScriptProfile::CJK => {
            cfg.max_chars_per_line = 20; // previously 16..=22; pick 20
            cfg.insert_interword_space = false;
            cfg.enforce_kinsoku = true; // simple blacklist rules
        }
        ScriptProfile::Korean => {
            // Korean uses Hangul (CJK-width characters) but, unlike Chinese/Japanese,
            // separates words with spaces (eojeol). Treat width like CJK but keep spaces.
            cfg.max_chars_per_line = 22;
            cfg.insert_interword_space = true;
            cfg.enforce_kinsoku = false; // kinsoku is a Japanese convention
        }
        ScriptProfile::SEAsianNoSpace => { // Thai, Khmer, Lao, etc.
            cfg.max_chars_per_line = 22; // previously 18..=26; pick 22
            cfg.insert_interword_space = true; // tokens likely presegmented
            cfg.enforce_kinsoku = false;
        }
        ScriptProfile::RTL => { // Arabic, Hebrew
            cfg.max_chars_per_line = 28; // previously 24..=32; pick 28
            cfg.insert_interword_space = true;
            cfg.enforce_kinsoku = false;
        }
        ScriptProfile::Indic => {
            cfg.max_chars_per_line = 30; // previously 26..=34; pick 30
            cfg.insert_interword_space = true;
            cfg.enforce_kinsoku = false;
        }
    }
}

pub fn profile_for_lang(lang: &str) -> ScriptProfile {
    let primary = lang
        .split(['-', '_'])
        .next()
        .unwrap_or(lang)
        .to_ascii_lowercase();
    match primary.as_str() {
        // CJK (Chinese & Japanese — no inter-word spaces)
        "zh" | "ja" => ScriptProfile::CJK,
        // Korean uses Hangul but separates words with spaces (eojeol)
        "ko" => ScriptProfile::Korean,
        // SE Asian no-space
        "th" | "lo" | "km" | "my" => ScriptProfile::SEAsianNoSpace,
        // RTL
        "ar" | "fa" | "ur" | "he" => ScriptProfile::RTL,
        // Indic
        "hi" | "bn" | "ta" | "te" | "ml" | "mr" | "gu" | "pa" | "kn" | "or" | "si" => ScriptProfile::Indic,
        // default
        _ => ScriptProfile::Latin,
    }
}

/// Infer a `ScriptProfile` by scanning the transcribed text and returning the
/// dominant writing-system profile. Used when the engine
/// does not surface a detected language (e.g. SenseVoice/Canary/Cohere/Parakeet
/// with `language = "auto"`), so CJK/Korean/RTL/Indic/SE-Asian output is not
/// accidentally formatted with Latin spacing/wrapping rules.
///
/// Latin and Cyrillic both use inter-word spaces and map to `Latin`, so
/// European/Cyrillic output (e.g. Parakeet) correctly keeps Latin formatting.
pub fn profile_for_text(text: &str) -> ScriptProfile {
    let mut cjk = 0u32;
    let mut korean = 0u32;
    let mut rtl = 0u32;
    let mut se_asian = 0u32;
    let mut indic = 0u32;
    let mut spaced = 0u32;

    for c in text.chars() {
        let cp = c as u32;
        // CJK: Unified Ideographs + Hiragana + Katakana + CJK punctuation
        if (0x4E00..=0x9FFF).contains(&cp)
            || (0x3040..=0x309F).contains(&cp)
            || (0x30A0..=0x30FF).contains(&cp)
            || (0x3400..=0x4DBF).contains(&cp)
            || (0xF900..=0xFAFF).contains(&cp)
            || (0xFF66..=0xFF9F).contains(&cp)
        {
            cjk += 1;
        }
        // Hangul syllables + Jamo
        else if (0xAC00..=0xD7AF).contains(&cp)
            || (0x1100..=0x11FF).contains(&cp)
            || (0x3130..=0x318F).contains(&cp)
        {
            korean += 1;
        }
        // Arabic + Hebrew (RTL)
        else if (0x0600..=0x06FF).contains(&cp)
            || (0x0750..=0x077F).contains(&cp)
            || (0x0590..=0x05FF).contains(&cp)
            || (0xFB50..=0xFDFF).contains(&cp)
            || (0xFE70..=0xFEFF).contains(&cp)
        {
            rtl += 1;
        }
        // Thai + Lao + Khmer + Myanmar (SE Asian, no inter-word spaces)
        else if (0x0E00..=0x0E7F).contains(&cp)
            || (0x0E80..=0x0EFF).contains(&cp)
            || (0x1780..=0x17FF).contains(&cp)
            || (0x1000..=0x109F).contains(&cp)
        {
            se_asian += 1;
        }
        // Indic: Devanagari + Bengali + Tamil + Telugu + Malayalam + others
        else if (0x0900..=0x097F).contains(&cp)
            || (0x0980..=0x09FF).contains(&cp)
            || (0x0A00..=0x0A7F).contains(&cp)
            || (0x0A80..=0x0AFF).contains(&cp)
            || (0x0B00..=0x0B7F).contains(&cp)
            || (0x0B80..=0x0BFF).contains(&cp)
            || (0x0C00..=0x0C7F).contains(&cp)
            || (0x0C80..=0x0CFF).contains(&cp)
            || (0x0D00..=0x0D7F).contains(&cp)
            || (0x0D80..=0x0DFF).contains(&cp)
        {
            indic += 1;
        } else if c.is_alphabetic() {
            // Latin, Cyrillic, Greek, and other scripts that use spaces. This
            // count is essential: one CJK character in an otherwise English
            // transcript must not disable all inter-word spacing.
            spaced += 1;
        }
    }

    let best_non_latin = [
        (cjk, ScriptProfile::CJK),
        (korean, ScriptProfile::Korean),
        (rtl, ScriptProfile::RTL),
        (se_asian, ScriptProfile::SEAsianNoSpace),
        (indic, ScriptProfile::Indic),
    ]
    .into_iter()
    .max_by_key(|&(n, _)| n);

    match best_non_latin {
        // Ties intentionally preserve spaces for mixed-script text.
        Some((n, profile)) if n > spaced => profile,
        // No dominant non-Latin script: preserve spaces conservatively.
        _ => ScriptProfile::Latin,
    }
}

/// Main entry: post-process timestamped transcription segments into readable cues.
pub fn process_segments(
    segments: &[Segment],
    cfg: &PostProcessConfig,
) -> Vec<Segment> {
    process_segments_until(segments, cfg, f64::INFINITY)
}

/// Format cues using the media end on the same timeline as the segments.
pub fn process_segments_until(
    segments: &[Segment],
    cfg: &PostProcessConfig,
    media_end: f64,
) -> Vec<Segment> {
    // 1) Normalize all engine outputs into real word tokens. Segment text is
    //    tokenized as a fallback for engines that do not provide word data.
    let mut all: Vec<(Option<String>, WordTimestamp, bool)> = Vec::new();
    let mut prev_end: Option<f64> = None;
    for (seg_idx, seg) in segments.iter().enumerate() {
        let speaker = seg.speaker_id.clone();
        let words: Vec<WordTimestamp> = match &seg.words {
            Some(ws) if !ws.is_empty() => ws.clone(),
            _ => {
                let fallback_end = if seg.end > seg.start {
                    seg.end
                } else {
                    seg.start + cfg.min_sub_dur.max(0.0)
                };
                interpolate_segment_words(
                    &seg.text,
                    seg.start,
                    fallback_end,
                    cfg.insert_interword_space,
                )
            }
        };
        let words = if cfg.insert_interword_space {
            restore_number_boundaries(words, &seg.text)
        } else {
            words
        };
        for (w_idx, w) in words.into_iter().enumerate() {
            let is_first_in_seg = w_idx == 0;
            let segment_break = is_first_in_seg
                && seg_idx > 0
                && prev_end.map(|pe| (w.start - pe) >= SEGMENT_BREAK_GAP_SEC).unwrap_or(false);
            prev_end = Some(w.end);
            all.push((speaker.clone(), w, segment_break));
        }
    }
    if all.is_empty() { return Vec::new(); }

    // 2) Separate trailing punctuation and preserve the engine's explicit
    //    leading-space marker. That marker identifies both word boundaries and
    //    BPE continuation pieces.
    let mut toks: Vec<Tok> = Vec::with_capacity(all.len());
    for (speaker, w, segment_break) in all.into_iter() {
        let (core_raw, punc_raw) = split_trailing_punct(&w.text);
        // Capture whether this token originally had a leading space/newline indicator
        let leading_space = core_raw.starts_with(' ') || core_raw.starts_with('\n');
        // Trim those indicators from core so rendering can decide spacing
        let core_trimmed = core_raw.trim_start_matches(|c| c == ' ' || c == '\n');
        let (core, punc) = (core_trimmed, punc_raw);
        // Remove Unicode replacement characters that may appear due to lossy decoding
        let core = core.replace('\u{FFFD}', "");
        let punc = punc.replace('\u{FFFD}', "");
        if core.is_empty() && punc.is_empty() { continue; }
        toks.push(Tok {
            word: core,
            punc,
            start: w.start,
            end: w.end,
            prob: w.probability,
            speaker,
            leading_space,
            segment_break,
            word_start: true,
        });
    }

    // 3) Merge BPE continuation pieces, but never across speakers or meaningful
    //    segment boundaries.
    merge_continuations(&mut toks, cfg.insert_interword_space);
    if !cfg.insert_interword_space {
        split_no_space_tokens(&mut toks);
    }

    // 4) Repair invalid timestamps without changing recognized word identity.
    sanitize_word_times(&mut toks);

    let censor_set = build_censor_set(&cfg.censored_words);

    // Fast path: single-word mode emits one cue per normalized word.
    if cfg.single_word {
        let mut cues: Vec<Segment> = toks.into_iter().map(|mut t| {
            apply_content_formatting(&mut t, cfg, &censor_set);
            remove_punctuation(&mut t, cfg);
            segment_from_lines(&[std::slice::from_ref(&t)], cfg)
        }).collect();
        schedule_cues(&mut cues, cfg, media_end);
        return cues;
    }

    // 5) Transform every word once, before measuring. Case conversion can
    //    change a word's width, so it must happen before any line fitting.
    let mut toks = toks;
    for t in &mut toks {
        apply_content_formatting(t, cfg, &censor_set);
    }

    // 6) Choose where each subtitle starts and ends for readability, then
    //    break each subtitle's text into lines. Both use the punctuation
    //    (sentence ends, commas) and count it in line widths, so removing
    //    punctuation never moves a split: it only changes the text shown.
    let layout: Vec<(std::ops::Range<usize>, Vec<usize>)> = split_into_cues(&toks, cfg, media_end)
        .into_iter()
        .map(|range| {
            let lines = wrap_group(&toks[range.clone()], cfg).iter().map(|line| line.len()).collect();
            (range, lines)
        })
        .collect();

    // 7) Remove punctuation from the laid-out text.
    for t in &mut toks {
        remove_punctuation(t, cfg);
    }
    let mut cues = Vec::with_capacity(layout.len());
    for (range, line_lengths) in layout {
        let mut lines = Vec::with_capacity(line_lengths.len());
        let mut start = range.start;
        for len in line_lengths {
            lines.push(&toks[start..start + len]);
            start += len;
        }
        cues.push(segment_from_lines(&lines, cfg));
    }

    // 8) Display timing (minimum and maximum duration, reading speed, gaps)
    //    is a scheduling concern and therefore runs last, while also clamping
    //    any natural overlap between adjacent cues.
    schedule_cues(&mut cues, cfg, media_end);

    cues
}

// === Implementation details ===

/// Word timestamps sometimes combine a word and the following number even
/// though the engine's transcript separates them. Trust the transcript only
/// for this explicit boundary, and divide the token's time between both words.
fn restore_number_boundaries(words: Vec<WordTimestamp>, transcript: &str) -> Vec<WordTimestamp> {
    // Transcript tokens with edge punctuation removed. Comparing whole tokens
    // keeps a candidate split honest: the separated pair must appear as two
    // real transcript words, not as a substring of a longer word ("the 1000"
    // inside "breathe 1000") or a prefix of a longer number ("the 10005").
    let transcript_tokens: Vec<&str> = transcript
        .split_whitespace()
        .map(|token| token.trim_matches(|c: char| !c.is_alphanumeric()))
        .filter(|token| !token.is_empty())
        .collect();
    let mut restored = Vec::with_capacity(words.len());
    for word in words {
        let boundary = word.text.char_indices().find_map(|(index, digit)| {
            (digit.is_ascii_digit()
                && word.text[..index].chars().last().is_some_and(char::is_alphabetic))
                .then_some(index)
        });
        if let Some(index) = boundary {
            let (left, right) = word.text.split_at(index);
            let merged = word.text.trim_matches(|c: char| !c.is_alphanumeric());
            let left_text = left.trim_matches(|c: char| !c.is_alphanumeric());
            let right_text = right.trim_matches(|c: char| !c.is_alphanumeric());
            if !transcript_tokens.contains(&merged)
                && transcript_tokens
                    .windows(2)
                    .any(|pair| pair[0] == left_text && pair[1] == right_text)
            {
                let left_chars = left_text.chars().count();
                let total_chars = left_chars + right_text.chars().count();
                let split_time = word.start
                    + (word.end - word.start).max(0.0) * left_chars as f64 / total_chars as f64;
                let mut first = word.clone();
                first.text = left.to_string();
                first.end = split_time;
                let second_text = format!(" {right}");
                let mut second = word;
                second.text = second_text;
                second.start = split_time;
                restored.push(first);
                restored.push(second);
                continue;
            }
        }
        restored.push(word);
    }
    restored
}

fn interpolate_segment_words(
    text: &str,
    start: f64,
    end: f64,
    uses_spaces: bool,
) -> Vec<WordTimestamp> {
    let words: Vec<&str> = if uses_spaces {
        text.split_whitespace().collect()
    } else {
        UnicodeSegmentation::graphemes(text.trim(), true)
            .filter(|grapheme| !grapheme.chars().all(char::is_whitespace))
            .collect()
    };
    if words.is_empty() {
        return Vec::new();
    }

    let duration = (end - start).max(0.0);
    let weights: Vec<usize> = words
        .iter()
        .map(|word| word.chars().count().max(1))
        .collect();
    let total_weight: usize = weights.iter().sum();
    let mut consumed = 0usize;

    words
        .iter()
        .enumerate()
        .map(|(index, word)| {
            let word_start = start + duration * consumed as f64 / total_weight as f64;
            consumed += weights[index];
            let word_end = start + duration * consumed as f64 / total_weight as f64;
            WordTimestamp {
                text: if uses_spaces && index > 0 {
                    format!(" {word}")
                } else {
                    (*word).to_string()
                },
                start: word_start,
                end: word_end,
                probability: None,
            }
        })
        .collect()
}

// ---- Content formatting (case, punctuation removal, censoring) ----

fn build_censor_set(words: &[String]) -> HashSet<String> {
    words
        .iter()
        .map(|w| w.trim().to_lowercase())
        .filter(|w| !w.is_empty())
        .collect()
}

/// Strip punctuation characters as defined by [`PUNCT_RE`] (non-letter/digit/whitespace/apostrophe).
fn strip_punct_chars(s: &str) -> String {
    PUNCT_RE.replace_all(s, "").into_owned()
}

/// Middle keeps the first and last letters of words longer than three characters.
/// Whole masks every character; both styles fully mask short words.
fn censored_replacement(clean: &str, style: CensorStyle) -> String {
    let chars: Vec<char> = clean.chars().collect();
    let n = chars.len();
    if n == 0 {
        return String::new();
    }
    if style == CensorStyle::Middle && n > 3 {
        let mut out = String::with_capacity(n);
        out.push(chars[0]);
        for _ in 0..(n - 2) { out.push('*'); }
        out.push(chars[n - 1]);
        out
    } else {
        "*".repeat(n)
    }
}

/// Title-case a Latin token: lowercase the whole token, then uppercase the first
/// letter of each word. Apostrophes and censorship asterisks are treated as part
/// of a word, so "don't" and "h**l" become "Don't" and "H**l", while hyphen-
/// and slash-delimited compounds (e.g. "well-known", "mother/father") still get
/// each part capitalised.
fn titlecase_latin(s: &str) -> String {
    fn is_word_char(c: char) -> bool {
        c.is_alphanumeric() || c == '_' || c == '\'' || c == '\u{2019}' || c == '*'
    }

    let lower = s.to_lowercase();
    let mut out = String::with_capacity(lower.len());
    let mut prev_is_word = false;
    for c in lower.chars() {
        let word = is_word_char(c);
        if word && !prev_is_word {
            for uc in c.to_uppercase() { out.push(uc); }
        } else {
            out.push(c);
        }
        prev_is_word = word;
    }
    out
}

/// Apply content formatting to a single token in place: 1) censor (if the core
/// word matches), 2) case transform. Punctuation removal is separate and runs
/// after layout; see [`remove_punctuation`].
fn apply_content_formatting(t: &mut Tok, cfg: &PostProcessConfig, censor_set: &HashSet<String>) {
    // 1) Censor: check if the cleaned word (punctuation stripped, lowercased) is in the set.
    if !censor_set.is_empty() {
        let clean = strip_punct_chars(&t.word);
        let clean_trim = clean.trim();
        if !clean_trim.is_empty() && censor_set.contains(&clean_trim.to_lowercase()) {
            let replacement = censored_replacement(clean_trim, cfg.censor_style);
            // Replace the first occurrence of `clean_trim` within `t.word` to preserve any
            // surrounding characters (e.g. internal apostrophes) — mirrors JS `word.replace(clean, censored)`.
            if let Some(idx) = t.word.find(clean_trim) {
                let mut new_word = String::with_capacity(t.word.len());
                new_word.push_str(&t.word[..idx]);
                new_word.push_str(&replacement);
                new_word.push_str(&t.word[idx + clean_trim.len()..]);
                t.word = new_word;
            } else {
                t.word = replacement;
            }
        }
    }

    // 2) Apply case transform to the word (punctuation is case-insensitive in practice).
    match cfg.text_case {
        TextCase::None => {}
        TextCase::Lowercase => { t.word = t.word.to_lowercase(); }
        TextCase::Uppercase => { t.word = t.word.to_uppercase(); }
        TextCase::Titlecase => { t.word = titlecase_latin(&t.word); }
    }
}

/// Remove punctuation: clear the trailing punctuation field and strip any
/// non-letter/digit/whitespace/apostrophe characters from the word body.
/// Runs after subtitles and lines are laid out, so it only changes the text.
fn remove_punctuation(t: &mut Tok, cfg: &PostProcessConfig) {
    if cfg.remove_punctuation {
        t.punc.clear();
        if !t.word.is_empty() {
            t.word = strip_punct_chars(&t.word);
        }
    }
}

/// Unicode-aware "is this a plain alphabetic word fragment" check used for
/// subword-continuation merging. Accepts any alphabetic codepoint (Latin,
/// Cyrillic, Greek, Armenian, etc.) plus apostrophe-like marks that commonly
/// appear inside words.
#[inline]
fn is_letter_word(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_alphabetic() || c == '\'' || c == '\u{2019}')
}

/// Merge tokens where the right token is a continuation piece (no leading space)
/// and both sides look like alphabetic words. This avoids outputs like
/// "trans" + "human" + "ism" and instead yields "transhumanism", and equally
/// fixes Cyrillic/Greek/etc. BPE fragments that Whisper emits without a leading
/// space (e.g. "при" + "ветствую" -> "приветствую").
fn merge_continuations(toks: &mut Vec<Tok>, uses_spaces: bool) {
    if toks.is_empty() { return; }
    let mut out: Vec<Tok> = Vec::with_capacity(toks.len());
    for t in std::mem::take(toks).into_iter() {
        if let Some(prev) = out.last_mut() {
            // Token adjacency is not stronger than an utterance or speaker
            // boundary. In particular, diarized segments often touch with no
            // measurable gap.
            if t.segment_break || prev.speaker != t.speaker {
                out.push(t);
                continue;
            }
            // Case 1: punctuation-only token -> append its punc to previous's
            // punc field rather than absorbing prev.punc into the word body.
            // This preserves terminal markers like "." when followed by a
            // closing quote/bracket (e.g. `같아요.` + `"` -> punc=`."`).
            if t.word.is_empty() && !t.punc.is_empty() {
                prev.punc.push_str(&t.punc);
                prev.end = prev.end.max(t.end);
                continue;
            }
            let right_cont = !t.leading_space;
            let both_letter_word = is_letter_word(&prev.word) && is_letter_word(&t.word);
            let no_prev_punc = prev.punc.is_empty();
            // Only merge if the boundary is essentially contiguous (tiny gap)
            let tiny_gap = (t.start - prev.end) <= SUBWORD_GAP_SEC;
            if uses_spaces && right_cont && both_letter_word && no_prev_punc && tiny_gap {
                // Merge t into prev without inserting a space.
                let merged = join_tokens(prev, &t, /*insert_space*/ false);
                prev.word = merged.0;
                prev.punc = merged.1;
                prev.end = prev.end.max(t.end);
                // leading_space remains from prev (merged.2)
                continue;
            }
        }
        out.push(t);
    }
    *toks = out;
}

/// No-space scripts can arrive as tokenizer fragments, words, or an entire
/// sentence in one timestamp. Grapheme tokens provide stable legal break
/// boundaries regardless of the upstream engine's tokenization.
fn split_no_space_tokens(toks: &mut Vec<Tok>) {
    let mut out = Vec::new();
    for token in std::mem::take(toks) {
        let graphemes: Vec<&str> = UnicodeSegmentation::graphemes(token.word.as_str(), true).collect();
        if graphemes.len() <= 1 {
            out.push(token);
            continue;
        }

        let duration = (token.end - token.start).max(0.0);
        let count = graphemes.len();
        for (index, grapheme) in graphemes.into_iter().enumerate() {
            out.push(Tok {
                word: grapheme.to_string(),
                punc: if index + 1 == count { token.punc.clone() } else { String::new() },
                start: token.start + duration * index as f64 / count as f64,
                end: token.start + duration * (index + 1) as f64 / count as f64,
                prob: token.prob,
                speaker: token.speaker.clone(),
                leading_space: index == 0 && token.leading_space,
                segment_break: index == 0 && token.segment_break,
                word_start: index == 0 && token.word_start,
            });
        }
    }
    *toks = out;
}

fn split_trailing_punct(s: &str) -> (&str, &str) {
    let is_punc = |c: char| matches!(c,
        '.' | '!' | '?' | ',' | ';' | ':' | '…' | '。' | '！' | '？' | '、' | '，' |
        '،' | '؛' | '؟' | '—' | '–' | ')' | ']' | '}' | '"' | '”' | '’' | '»'
    );
    // Walk backwards by char to correctly handle multi-byte Unicode punctuation
    let cut = s.char_indices().rev()
        .take_while(|&(_, c)| is_punc(c))
        .last()
        .map(|(idx, _)| idx)
        .unwrap_or(s.len());
    if cut < s.len() { (&s[..cut], &s[cut..]) } else { (s, "") }
}

fn is_terminal_punct(p: &str) -> bool {
    // Match if any character in the punc string is a sentence terminator.
    // Looser than equality so combos like `."`, `?)`, `…"` still trigger
    // line breaks when a closing quote/bracket trails the terminator.
    p.chars().any(|c| matches!(c, '.' | '!' | '?' | '…' | '。' | '！' | '？' | '؟'))
}

fn is_comma_like(p: &str) -> bool {
    p.chars().any(|c| matches!(c, ',' | '，' | '、' | ';' | '،' | '؛'))
}

fn sanitize_word_times(toks: &mut [Tok]) {
    for tok in toks {
        if !tok.start.is_finite() {
            tok.start = 0.0;
        }
        if !tok.end.is_finite() {
            tok.end = tok.start;
        }
        tok.start = tok.start.max(0.0);
        tok.end = tok.end.max(tok.start);
    }
}

fn join_tokens(a: &Tok, b: &Tok, insert_space: bool) -> (String, String, bool) {
    let mut s = String::new();
    if !a.word.is_empty() { s.push_str(&a.word); }
    if !a.punc.is_empty() { s.push_str(&a.punc); }
    if insert_space && b.leading_space && !b.word.is_empty() && !s.ends_with(' ') { s.push(' '); }
    s.push_str(&b.word);
    let p = b.punc.clone();
    // Leading-space flag for merged token should be the first component's flag
    (s, p, a.leading_space)
}

fn render_token(t: &Tok) -> String {
    let mut s = String::new();
    if t.leading_space { s.push(' '); }
    s.push_str(&t.word);
    s.push_str(&t.punc);
    s
}

/// Display width of a string in grapheme clusters. ASCII text is one grapheme
/// per byte, except CR LF, which is a single cluster.
fn grapheme_count(s: &str) -> usize {
    if s.is_ascii() && !s.contains('\r') {
        s.len()
    } else {
        UnicodeSegmentation::graphemes(s, true).count()
    }
}

/// Wrap one already-bounded cue group. Text remains on one line while it fits;
/// when it overflows, a legal boundary is selected using punctuation, pauses,
/// and line balance. No language dictionary is required.
fn wrap_group<'a>(tokens: &'a [Tok], cfg: &PostProcessConfig) -> Vec<&'a [Tok]> {
    let cap = cfg.max_chars_per_line.max(1);
    let wcap = cfg.max_words_per_line.unwrap_or(usize::MAX).max(1);

    let leading_space = |t: &Tok| usize::from(cfg.insert_interword_space && t.leading_space);
    let mut widths = Vec::with_capacity(tokens.len() + 1);
    let mut width = 0;
    widths.push(width);
    for t in tokens {
        width += leading_space(t) + grapheme_count(&t.word) + grapheme_count(&t.punc);
        widths.push(width);
    }

    let mut lines = Vec::new();
    let mut start = 0;
    while start < tokens.len() {
        let remaining = &tokens[start..];
        // The prefix sum includes separators, but the start of a line doesn't.
        let base = widths[start] + leading_space(&remaining[0]);
        let line_width = |len| widths[start + len] - base;
        let split = if remaining.len() == 1
            || (remaining.len() <= wcap && line_width(remaining.len()) <= cap)
        {
            remaining.len()
        } else {
            choose_line_break(remaining, cfg, cap, wcap, line_width)
        };
        // Each pass must consume at least one token, or the loop never ends.
        debug_assert!(split >= 1 && split <= remaining.len());
        lines.push(&remaining[..split]);
        start += split;
    }
    lines
}

fn choose_line_break(
    tokens: &[Tok],
    cfg: &PostProcessConfig,
    cap: usize,
    wcap: usize,
    line_width: impl Fn(usize) -> usize,
) -> usize {
    let fitting_breaks = || {
        (1..tokens.len().min(wcap.saturating_add(1)))
            .map(|index| (index, line_width(index)))
            .take_while(|&(_, width)| width <= cap)
    };
    let mut candidates = Vec::new();
    for (index, width) in fitting_breaks() {
        if cfg.insert_interword_space && !tokens[index].leading_space {
            continue;
        }
        if cfg.enforce_kinsoku && !is_kinsoku_break(tokens, index) {
            continue;
        }
        candidates.push((index, width, break_priority(tokens, index, cfg)));
    }

    // If no preferred boundary fits, use a fitting token boundary instead of
    // spilling one token per line (e.g. markerless text under a spaced profile).
    if candidates.is_empty() {
        candidates.extend(fitting_breaks().map(|(index, width)| (index, width, 0)));
    }

    let total_len = line_width(tokens.len());
    let line_count = total_len
        .div_ceil(cap)
        .max(tokens.len().div_ceil(wcap))
        .max(1);
    let target = total_len.div_ceil(line_count);
    let natural_tolerance = cap.min(total_len) / 3;

    candidates
        .iter()
        .filter(|(_, len, priority)| {
            *priority > 0 && len.abs_diff(target) <= natural_tolerance
        })
        .max_by_key(|(_, len, priority)| (*priority, usize::MAX - len.abs_diff(target)))
        .or_else(|| candidates.iter().min_by_key(|(_, len, _)| len.abs_diff(target)))
        .map(|(index, _, _)| *index)
        .unwrap_or(1)
}

fn break_priority(tokens: &[Tok], index: usize, cfg: &PostProcessConfig) -> u8 {
    let left = &tokens[index - 1];
    let right = &tokens[index];
    if is_terminal_punct(&left.punc) {
        3
    } else if is_comma_like(&left.punc) || right.start - left.end >= cfg.split_gap_sec * 0.5 {
        2
    } else {
        0
    }
}

/// Characters that must NOT appear at the start of a line (Japanese kinsoku shori).
/// Includes closing punctuation, small kana, prolonged sound mark, etc.
fn violates_kinsoku_start(c: char) -> bool {
    matches!(c,
        '。' | '、' | '，' | '.' | ',' | '!' | '?' | '！' | '？' | '…' |
        '）' | ')' | '」' | '』' | '】' | '〉' | '》' | '｝' | ']' | '}' |
        'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ' | 'っ' | 'ゃ' | 'ゅ' | 'ょ' | 'ゎ' |
        'ァ' | 'ィ' | 'ゥ' | 'ェ' | 'ォ' | 'ッ' | 'ャ' | 'ュ' | 'ョ' | 'ヮ' | 'ー'
    )
}

fn violates_kinsoku_end(c: char) -> bool {
    matches!(c,
        '（' | '(' | '「' | '『' | '【' | '〈' | '《' | '｛' | '[' | '{'
    )
}

fn is_kinsoku_break(tokens: &[Tok], index: usize) -> bool {
    let left_char = tokens[index - 1]
        .punc
        .chars()
        .last()
        .or_else(|| tokens[index - 1].word.chars().last());
    let right_char = tokens[index]
        .word
        .chars()
        .next()
        .or_else(|| tokens[index].punc.chars().next());

    !left_char.is_some_and(violates_kinsoku_end)
        && !right_char.is_some_and(violates_kinsoku_start)
}

/// Speech separated by a pause this long can always be held on screen until
/// the next subtitle; shorter gaps are closed when scheduling.
const CLOSE_GAP_SEC: f64 = 0.5;

/// Reading speed the splitter aims for when the caller sets no limit.
const DEFAULT_TARGET_CPS: f64 = 20.0;

// Costs the splitter trades off, in arbitrary units. A subtitle costs
// `CUE_COST`, so text shares a subtitle unless that makes it worse to read.
const CUE_COST: f64 = 1.0;
const BREAK_COST_SENTENCE: f64 = 0.0;
const BREAK_COST_CLAUSE: f64 = 1.0;
const BREAK_COST_PAUSE: f64 = 1.5;
const BREAK_COST_PLAIN: f64 = 3.0;
const FRAGMENT_COST: f64 = 6.0;
// Words a subtitle may hold. Far more than any readable subtitle; it bounds the
// splitter's work when a loose limit and dense timestamps (a crafted file) leave nothing else to.
const MAX_CUE_TOKENS: usize = 200;
const DANGLING_COST: f64 = 3.0;
const INSIDE_WORD_COST: f64 = 3.0;
const SHORT_DURATION_COST: f64 = 4.0;
const READING_SPEED_COST: f64 = 12.0;

/// Choose subtitle boundaries: a list of token ranges, one per subtitle.
///
/// Speaker changes, engine segment breaks and long pauses always start a new
/// subtitle. Between them, every way of splitting the words is scored and the
/// cheapest is kept (dynamic programming over split points). A subtitle must
/// fit in `max_lines` lines and last no longer than the maximum duration; it
/// costs more when it reads faster than the reading speed, stays up for less
/// than the minimum duration, is a short scrap of a sentence, or ends at a
/// weak point (mid-clause rather than at a sentence end, comma or pause).
fn split_into_cues(toks: &[Tok], cfg: &PostProcessConfig, media_end: f64) -> Vec<std::ops::Range<usize>> {
    let mut cues = Vec::new();
    let mut block_start = 0;
    for index in 1..=toks.len() {
        let hard = index == toks.len() || {
            let (previous, token) = (&toks[index - 1], &toks[index]);
            previous.speaker != token.speaker
                || token.segment_break
                || token.start - previous.end >= cfg.split_gap_sec
        };
        if hard {
            let hold_until = toks.get(index).map_or(media_end, |t| t.start.min(media_end));
            split_block(toks, block_start..index, hold_until, cfg, &mut cues);
            block_start = index;
        }
    }
    cues
}

/// Split one run of speech with no hard boundary inside it. `hold_until` is
/// when the next run starts: the last subtitle may stay up until then.
fn split_block(
    toks: &[Tok],
    block: std::ops::Range<usize>,
    hold_until: f64,
    cfg: &PostProcessConfig,
    cues: &mut Vec<std::ops::Range<usize>>,
) {
    let (first, end) = (block.start, block.end);
    let n = end - first;
    // Prefer legal split points; if they leave no way through (a long run of
    // word pieces with no space), split anywhere rather than overflow.
    let mut from = split_points(toks, first, end, hold_until, cfg, true);
    if from.is_none() {
        from = split_points(toks, first, end, hold_until, cfg, false);
    }
    let from = from.expect("splitting anywhere always succeeds: one token always fits");
    let mut bounds = Vec::new();
    let mut k = n;
    while k > 0 {
        bounds.push((first + from[k])..(first + k));
        k = from[k];
    }
    cues.extend(bounds.into_iter().rev());
}

/// For each prefix length k of the block, where its last subtitle starts in
/// the cheapest split. `None` when the block can't be split at legal points.
fn split_points(
    toks: &[Tok],
    first: usize,
    end: usize,
    hold_until: f64,
    cfg: &PostProcessConfig,
    legal_only: bool,
) -> Option<Vec<usize>> {
    let n = end - first;
    let breakable = |index: usize| !legal_only || can_break_before(toks, index, cfg);
    // best[k]: cheapest cost of splitting toks[first..first + k]; from[k]: where its last subtitle starts.
    let mut best = vec![f64::INFINITY; n + 1];
    let mut from = vec![0usize; n + 1];
    best[0] = 0.0;
    let widest = toks[first..end].iter().map(|t| grapheme_count(&t.word) + grapheme_count(&t.punc)).max().unwrap_or(0);
    for i in 0..n {
        if !best[i].is_finite() || (i > 0 && !breakable(first + i)) {
            continue;
        }
        // The range's width on one line, kept as words are added so each step is cheap.
        let mut width = 0;
        for j in (i + 1)..=n {
            if j - i > MAX_CUE_TOKENS {
                break;
            }
            let added = &toks[first + j - 1];
            width += usize::from(j - i > 1 && cfg.insert_interword_space && added.leading_space)
                + grapheme_count(&added.word)
                + grapheme_count(&added.punc);
            if j < n && !breakable(first + j) {
                continue;
            }
            let range = (first + i)..(first + j);
            let duration = added.end - toks[first + i].start;
            let in_time = cfg.max_sub_dur <= 0.0 || duration <= cfg.max_sub_dur;
            // On one line the wrapper keeps it whole, so only a longer range needs wrapping.
            let one_line = in_time
                && width <= cfg.max_chars_per_line
                && j - i <= cfg.max_words_per_line.unwrap_or(usize::MAX).max(1);
            if j - i > 1 && !one_line && !fits(toks, range.clone(), cfg) {
                // The wrapper's balanced breaks can make a longer subtitle fit
                // when a shorter one doesn't, so stop only past what any layout holds.
                if cannot_fit(j - i, width, in_time, widest, cfg) {
                    break;
                }
                continue;
            }
            let cost = best[i] + cue_cost(toks, range, width, first, end, hold_until, cfg);
            if cost < best[j] {
                best[j] = cost;
                from[j] = i;
            }
        }
    }
    best[n].is_finite().then_some(from)
}

/// Whether a subtitle may start at this token. In spaced scripts a token with
/// no leading space continues the previous word, unless that word ended a
/// sentence; in Japanese, kinsoku rules forbid some characters at the start
/// or end of a line.
fn can_break_before(toks: &[Tok], index: usize, cfg: &PostProcessConfig) -> bool {
    let joined = cfg.insert_interword_space
        && !toks[index].leading_space
        && !is_terminal_punct(&toks[index - 1].punc);
    !joined && !(cfg.enforce_kinsoku && !is_kinsoku_break(toks, index))
}

/// A subtitle fits when its words wrap into `max_lines` lines and it is
/// spoken within the maximum duration.
fn fits(toks: &[Tok], range: std::ops::Range<usize>, cfg: &PostProcessConfig) -> bool {
    let slice = &toks[range];
    let duration = slice[slice.len() - 1].end - slice[0].start;
    if cfg.max_sub_dur > 0.0 && duration > cfg.max_sub_dur {
        return false;
    }
    let lines = wrap_group(slice, cfg);
    lines.len() <= cfg.max_lines.max(1)
        && lines.iter().all(|line| line.len() == 1 || line_width(line, cfg) <= cfg.max_chars_per_line)
}

/// Whether no subtitle that starts with this range can fit, however it wraps:
/// it is spoken for too long, or has more words or characters than its lines
/// hold. Each grows as words are added, so the range only gets further away.
fn cannot_fit(count: usize, width: usize, in_time: bool, widest: usize, cfg: &PostProcessConfig) -> bool {
    let lines = cfg.max_lines.max(1);
    let words_cap = cfg.max_words_per_line.unwrap_or(usize::MAX).max(1);
    // A line may hold one token wider than the limit, so allow for the widest.
    let line_cap = cfg.max_chars_per_line.max(widest);
    !in_time
        || count > lines.saturating_mul(words_cap)
        || width > lines.saturating_mul(line_cap).saturating_add(lines - 1)
}

fn line_width(line: &[Tok], cfg: &PostProcessConfig) -> usize {
    line.iter()
        .enumerate()
        .map(|(index, t)| {
            usize::from(index > 0 && cfg.insert_interword_space && t.leading_space)
                + grapheme_count(&t.word)
                + grapheme_count(&t.punc)
        })
        .sum()
}

/// What one subtitle covering `range` costs, given the block it sits in.
fn cue_cost(
    toks: &[Tok],
    range: std::ops::Range<usize>,
    chars: usize,
    block_start: usize,
    block_end: usize,
    hold_until: f64,
    cfg: &PostProcessConfig,
) -> f64 {
    let slice = &toks[range.clone()];
    let start = slice[0].start;
    let last = &slice[slice.len() - 1];
    let chars = chars as f64;

    // How long it can stay up: until the next subtitle, less the gap, or for
    // the last one in a block, into the pause after it.
    let next_start = if range.end < block_end { toks[range.end].start } else { hold_until };
    let mut shown = (next_start - cfg.min_gap_sec.max(0.0)).max(last.end) - start;
    if cfg.max_sub_dur > 0.0 {
        shown = shown.min(cfg.max_sub_dur.max(last.end - start));
    }
    let shown = shown.max(1e-3);

    let mut cost = CUE_COST;

    // Where it ends. The end of a block is a natural boundary.
    if range.end < block_end {
        let gap = toks[range.end].start - last.end;
        cost += if is_terminal_punct(&last.punc) {
            BREAK_COST_SENTENCE
        } else if is_comma_like(&last.punc) {
            BREAK_COST_CLAUSE
        } else if gap >= cfg.split_gap_sec * 0.5 {
            BREAK_COST_PAUSE
        } else {
            BREAK_COST_PLAIN
        };
        if !toks[range.end].word_start {
            cost += INSIDE_WORD_COST;
        }
    }

    // Reading speed, judged on the time it can be shown.
    let target = cfg.max_chars_per_sec.filter(|c| *c > 0.0).unwrap_or(DEFAULT_TARGET_CPS);
    let over = chars / shown / target - 1.0;
    if over > 0.0 {
        cost += READING_SPEED_COST * over * over;
    }

    // Too short to register.
    if cfg.min_sub_dur > 0.0 && shown < cfg.min_sub_dur {
        cost += SHORT_DURATION_COST * (1.0 - shown / cfg.min_sub_dur);
    }

    // A sentence's first or last few words stranded at an edge of the
    // subtitle, the rest of the sentence in the next or previous one:
    // "...speaks like that. This" or "of tow. Right. I think".
    // Only the words within a stub of each edge matter, so the scans stop there.
    let stub = (cfg.max_chars_per_line.min(60) as f64 / 4.0).max(1.0);
    let token_width = |t: &Tok| (grapheme_count(&t.word) + grapheme_count(&t.punc)) as f64;
    let separator = |t: &Tok| if cfg.insert_interword_space && t.leading_space { 1.0 } else { 0.0 };
    if !is_terminal_punct(&last.punc) && range.end < block_end {
        // Width of the words after the sentence's end, built from the last word back.
        let mut after = 0.0;
        for k in (0..slice.len()).rev() {
            if is_terminal_punct(&slice[k].punc) {
                if k + 1 < slice.len() && after < stub {
                    cost += DANGLING_COST;
                }
                break;
            }
            after += token_width(&slice[k]) + if k + 1 < slice.len() { separator(&slice[k + 1]) } else { 0.0 };
            if after >= stub {
                break;
            }
        }
    }
    if range.start > block_start && !is_terminal_punct(&toks[range.start - 1].punc) {
        let mut before = 0.0;
        for (k, t) in slice.iter().enumerate() {
            before += token_width(t) + if k > 0 { separator(t) } else { 0.0 };
            if is_terminal_punct(&t.punc) {
                if k + 1 < slice.len() && before < stub {
                    cost += DANGLING_COST;
                }
                break;
            }
            if before >= stub {
                break;
            }
        }
    }

    // A scrap of a sentence: short, and not a whole sentence on its own.
    let starts_clean = range.start == block_start || is_terminal_punct(&toks[range.start - 1].punc);
    let ends_clean = range.end == block_end || is_terminal_punct(&last.punc);
    if !(starts_clean && ends_clean) {
        let room = if cfg.max_chars_per_line == usize::MAX {
            // Word limits: judge by words instead of characters.
            let words = cfg.max_words_per_line.unwrap_or(1) as f64;
            (slice.len() as f64) / words
        } else {
            chars / cfg.max_chars_per_line.max(1) as f64
        };
        if room < 0.5 {
            cost += FRAGMENT_COST * (1.0 - 2.0 * room);
        }
    }
    cost
}

fn segment_from_lines(lines: &[&[Tok]], cfg: &PostProcessConfig) -> Segment {
    let first = lines.first().and_then(|line| line.first());
    let start = first.map_or(0.0, |token| token.start);
    let end = lines.last().and_then(|line| line.last()).map_or(start, |token| token.end);
    let speaker_id = first.and_then(|token| token.speaker.clone());
    let mut text = String::new();
    for (line_idx, line) in lines.iter().enumerate() {
        if line_idx > 0 { text.push('\n'); }
        for (word_idx, token) in line.iter().enumerate() {
            if cfg.insert_interword_space && token.leading_space && word_idx > 0 {
                text.push(' ');
            }
            text.push_str(&token.word);
            text.push_str(&token.punc);
        }
    }
    let words = lines
        .iter()
        .flat_map(|line| line.iter())
        .map(|token| WordTimestamp {
            text: render_token(token),
            start: round3(token.start),
            end: round3(token.end),
            probability: token.prob,
        })
        .collect();

    Segment {
        start: round3(start),
        end: round3(end),
        text,
        words: Some(words),
        speaker_id,
    }
}

/// Decide how long each cue stays on screen. A cue is held for at least the
/// minimum duration and long enough to read at the reading speed, but never
/// past the maximum duration (unless its own speech is longer), the media end,
/// or the next cue less the minimum gap. A gap shorter than half a second is
/// closed down to the minimum gap. Holding a cue only uses the silence after
/// it, so speech that is simply too fast still reads too fast.
fn schedule_cues(cues: &mut [Segment], cfg: &PostProcessConfig, media_end: f64) {
    let min_duration = cfg.min_sub_dur.max(0.0);
    let gap = cfg.min_gap_sec.max(0.0);
    for index in 0..cues.len() {
        let start = cues[index].start;
        let natural_end = cues[index].end;
        let next_start = cues.get(index + 1).map_or(media_end, |cue| cue.start.min(media_end));
        // Keep the gap when there's room; a cue squeezed below it touches the next.
        // The last cue has no next cue to keep a gap from, so it may run to the media end.
        let limit = if index + 1 < cues.len() && next_start - gap > start { next_start - gap } else { next_start };

        let mut desired_end = natural_end.max(start + min_duration);
        if let Some(cps) = cfg.max_chars_per_sec.filter(|cps| *cps > 0.0) {
            desired_end = desired_end.max(start + reading_chars(&cues[index].text) as f64 / cps);
        }
        // A short gap makes the screen blink between subtitles: close it, so
        // this subtitle stays up until the next (less the minimum gap).
        if index + 1 < cues.len() && next_start - desired_end < CLOSE_GAP_SEC {
            desired_end = desired_end.max(next_start);
        }
        if cfg.max_sub_dur > 0.0 {
            desired_end = desired_end.min((start + cfg.max_sub_dur).max(natural_end));
        }
        cues[index].end = round3(desired_end.min(limit).max(start));

        let cue_end = cues[index].end;
        if let Some(words) = cues[index].words.as_mut() {
            for word in words {
                word.end = word.end.min(cue_end);
                word.start = word.start.min(word.end);
            }
        }
    }
}

/// Characters a viewer reads: spaces and punctuation count, line breaks don't.
fn reading_chars(text: &str) -> usize {
    grapheme_count(&text.replace('\n', ""))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn timed_words(words: &[(&str, f64, f64)]) -> Segment {
        let words: Vec<WordTimestamp> = words
            .iter()
            .enumerate()
            .map(|(index, (text, start, end))| WordTimestamp {
                text: if index == 0 { text.to_string() } else { format!(" {text}") },
                start: *start,
                end: *end,
                probability: None,
            })
            .collect();
        Segment {
            start: words[0].start,
            end: words[words.len() - 1].end,
            text: words.iter().map(|w| w.text.as_str()).collect(),
            words: Some(words),
            speaker_id: None,
        }
    }

    #[test]
    fn reading_speed_holds_cue_into_following_silence() {
        // 24 characters spoken in 1 s, then 3 s of silence.
        let segments = [
            timed_words(&[("Quickly", 0.0, 0.3), ("spoken", 0.3, 0.6), ("sentence.", 0.6, 1.0)]),
            timed_words(&[("Next.", 4.0, 4.5)]),
        ];
        let mut cfg = PostProcessConfig::latin();
        cfg.apply_timing(&CueTiming { max_chars_per_sec: Some(10.0), ..Default::default() }).unwrap();
        let cues = process_segments(&segments, &cfg);
        assert_eq!(cues[0].text, "Quickly spoken sentence.");
        // 24 characters at 10 per second.
        assert_eq!(cues[0].end, 2.4);
        assert_eq!(cues[1].start, 4.0);
    }

    #[test]
    fn reading_speed_stops_at_next_cue_less_gap() {
        let segments = [
            timed_words(&[("Quickly", 0.0, 0.3), ("spoken", 0.3, 0.6), ("sentence.", 0.6, 1.0)]),
            timed_words(&[("Next.", 1.5, 2.0)]),
        ];
        let mut cfg = PostProcessConfig::latin();
        cfg.apply_timing(&CueTiming {
            max_chars_per_sec: Some(10.0),
            min_gap: Some(0.08),
            ..Default::default()
        })
        .unwrap();
        let cues = process_segments(&segments, &cfg);
        assert_eq!(cues[0].end, 1.42);
    }

    #[test]
    fn reading_speed_respects_max_duration() {
        let segments = [timed_words(&[("A", 0.0, 0.1), ("considerably", 0.1, 0.5), ("longer", 0.5, 0.8), ("line.", 0.8, 1.0)])];
        let mut cfg = PostProcessConfig::latin();
        cfg.apply_timing(&CueTiming {
            max_chars_per_sec: Some(2.0),
            max_duration: Some(5.0),
            ..Default::default()
        })
        .unwrap();
        let cues = process_segments(&segments, &cfg);
        assert_eq!(cues[0].end, 5.0);
    }

    #[test]
    fn min_gap_separates_touching_cues() {
        let segments = [
            timed_words(&[("First", 0.0, 0.6), ("one.", 0.6, 1.2)]),
            timed_words(&[("Second", 1.2, 1.8), ("one.", 1.8, 2.4)]),
        ];
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 12;
        cfg.apply_timing(&CueTiming { min_gap: Some(0.08), ..Default::default() }).unwrap();
        let cues = process_segments(&segments, &cfg);
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].end, 1.12);
        assert!(cues[0].words.as_ref().unwrap().iter().all(|w| w.end <= 1.12));
        assert_eq!(cues[1].start, 1.2);
    }

    #[test]
    fn min_gap_gives_way_when_cue_is_shorter_than_gap() {
        let segments = [
            timed_words(&[("Hi.", 0.0, 0.05)]),
            timed_words(&[("There.", 0.05, 0.5)]),
        ];
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 6;
        cfg.apply_timing(&CueTiming { min_gap: Some(0.08), min_duration: Some(0.0), ..Default::default() }).unwrap();
        let cues = process_segments(&segments, &cfg);
        assert_eq!(cues[0].end, 0.05);
    }

    #[test]
    fn timing_limits_split_long_speech() {
        let words: Vec<(String, f64, f64)> =
            (0..20).map(|i| (format!("w{i}"), i as f64 * 0.5, i as f64 * 0.5 + 0.4)).collect();
        let refs: Vec<(&str, f64, f64)> = words.iter().map(|(t, s, e)| (t.as_str(), *s, *e)).collect();
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 200;
        cfg.apply_timing(&CueTiming { max_duration: Some(3.0), ..Default::default() }).unwrap();
        let cues = process_segments(&[timed_words(&refs)], &cfg);
        assert!(cues.len() >= 3);
        assert!(cues.iter().all(|cue| cue.end - cue.start <= 3.0 + 1e-9));
    }

    #[test]
    fn partial_timing_is_checked_against_the_style() {
        // Film's minimum is 0.833 s, so a 0.9 s maximum alone is valid.
        let mut cfg = PostProcessConfig::latin();
        cfg.apply_style(FormatStyle::Film, StyleScript::Latin).unwrap();
        cfg.apply_timing(&CueTiming { max_duration: Some(0.9), ..Default::default() }).unwrap();
        assert_eq!(cfg.max_sub_dur, 0.9);
        assert!(cfg.apply_timing(&CueTiming { max_duration: Some(0.5), ..Default::default() }).is_err());
    }

    #[test]
    fn apply_timing_rejects_bad_values() {
        let mut cfg = PostProcessConfig::latin();
        assert!(cfg.apply_timing(&CueTiming { max_chars_per_sec: Some(f64::NAN), ..Default::default() }).is_err());
        assert!(cfg.apply_timing(&CueTiming { min_gap: Some(-1.0), ..Default::default() }).is_err());
        assert!(cfg
            .apply_timing(&CueTiming { min_duration: Some(4.0), max_duration: Some(2.0), ..Default::default() })
            .is_err());
        // A rejected call leaves the config untouched.
        assert_eq!(cfg.min_sub_dur, 1.0);
        assert_eq!(cfg.max_sub_dur, 6.0);
        cfg.apply_timing(&CueTiming { max_chars_per_sec: Some(0.0), ..Default::default() }).unwrap();
        assert_eq!(cfg.max_chars_per_sec, None);
    }

    #[test]
    fn restores_space_before_number_when_word_token_loses_it() {
        let segment = Segment {
            start: 0.0,
            end: 2.0,
            text: "I will hit the 1000 pound club".into(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "I".into(), start: 0.0, end: 0.1, probability: None },
                WordTimestamp { text: " will".into(), start: 0.1, end: 0.3, probability: None },
                WordTimestamp { text: " hit".into(), start: 0.3, end: 0.5, probability: None },
                WordTimestamp { text: " the1000".into(), start: 0.5, end: 1.1, probability: None },
                WordTimestamp { text: " pound".into(), start: 1.1, end: 1.5, probability: None },
                WordTimestamp { text: " club".into(), start: 1.5, end: 2.0, probability: None },
            ]),
        };
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 80;
        let cues = process_segments(&[segment], &cfg);
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].text, "I will hit the 1000 pound club");
        let words = cues[0].words.as_ref().unwrap();
        let number_index = words.iter().position(|word| word.text == " 1000").unwrap();
        assert_eq!(words[number_index - 1].text, " the");
        assert_eq!(words[number_index - 1].end, words[number_index].start);
        assert_eq!(words[number_index].end, 1.1);
    }

    #[test]
    fn keeps_number_attached_when_transcript_does() {
        let word = WordTimestamp {
            text: " version2".into(),
            start: 0.0,
            end: 0.5,
            probability: None,
        };
        let restored = restore_number_boundaries(vec![word], "Try version2 now");
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].text, " version2");

        let ambiguous = WordTimestamp {
            text: " the1000".into(),
            start: 0.0,
            end: 0.5,
            probability: None,
        };
        let restored = restore_number_boundaries(vec![ambiguous], "the1000 and the 1000");
        assert_eq!(restored.len(), 1);
    }

    #[test]
    fn number_boundary_requires_whole_transcript_tokens() {
        // "the 1000" is a substring of "breathe 1000" but not a token pair, so
        // a merged "the1000" timestamp token must be left alone.
        let word = WordTimestamp {
            text: " the1000".into(),
            start: 0.0,
            end: 0.5,
            probability: None,
        };
        let restored = restore_number_boundaries(vec![word], "breathe 1000 now");
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].text, " the1000");

        // A longer transcript number is not evidence for the token's digits.
        let word = WordTimestamp {
            text: " the1000".into(),
            start: 0.0,
            end: 0.5,
            probability: None,
        };
        let restored = restore_number_boundaries(vec![word], "the 10005 now");
        assert_eq!(restored.len(), 1);

        // Punctuation glued to either side still counts as a token boundary.
        let word = WordTimestamp {
            text: " the1000.".into(),
            start: 0.0,
            end: 0.5,
            probability: None,
        };
        let restored = restore_number_boundaries(vec![word], "hit the 1000.");
        assert_eq!(restored.len(), 2);
        assert_eq!(restored[0].text, " the");
        assert_eq!(restored[1].text, " 1000.");
    }

    #[test]
    fn basic_split() {
        let cfg = PostProcessConfig::default();

        // Build a pseudo segment and run
        let seg = Segment {
            start: 0.0,
            end: 1.1,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "I".into(), start: 0.00, end: 0.10, probability: None },
                WordTimestamp { text: " think".into(), start: 0.10, end: 0.38, probability: None },
                WordTimestamp { text: " I".into(), start: 0.50, end: 0.60, probability: None },
                WordTimestamp { text: " would".into(), start: 0.60, end: 0.80, probability: None },
                WordTimestamp { text: " like".into(), start: 0.80, end: 0.95, probability: None },
                WordTimestamp { text: " to".into(), start: 0.95, end: 1.05, probability: None },
                WordTimestamp { text: ".".into(), start: 1.05, end: 1.10, probability: None },
            ]),
        };
        let cues = process_segments(&[seg], &cfg);
        assert!(!cues.is_empty());
        // All words should appear across the cues
        let all_text: String = cues.iter().map(|c| c.text.as_str()).collect::<Vec<_>>().join(" ");
        let norm = all_text.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(norm.contains("I think"), "expected 'I think' in: {}", norm);
        assert!(norm.contains("would like to"), "expected 'would like to' in: {}", norm);
    }

    #[test]
    fn transhumanism_line_wrapping() {
        // Latin profile with standard density → CPL = 38
        let mut cfg = PostProcessConfig::latin();
        cfg.max_lines = 1; // one line per cue to test line-wrapping directly

        // "For us, transhumanism is of the utmost importance to the evolution
        //  of humanity and the continual growth of the human race,
        //  due to the present near future and long term threats
        //  that society is facing. Transhumanism will be the key to our survival,"
        let seg = Segment {
            start: 0.0,
            end: 18.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "For".into(),           start: 0.0, end: 0.3, probability: None },
                WordTimestamp { text: " us".into(),           start: 0.3, end: 0.5, probability: None },
                WordTimestamp { text: ",".into(),             start: 0.5, end: 0.5, probability: None },
                WordTimestamp { text: " transhumanism".into(),start: 0.6, end: 1.2, probability: None },
                WordTimestamp { text: " is".into(),           start: 1.2, end: 1.4, probability: None },
                WordTimestamp { text: " of".into(),           start: 1.4, end: 1.6, probability: None },
                WordTimestamp { text: " the".into(),          start: 1.6, end: 1.8, probability: None },
                WordTimestamp { text: " utmost".into(),       start: 1.8, end: 2.2, probability: None },
                WordTimestamp { text: " importance".into(),   start: 2.2, end: 2.8, probability: None },
                WordTimestamp { text: " to".into(),           start: 2.8, end: 3.0, probability: None },
                WordTimestamp { text: " the".into(),          start: 3.0, end: 3.2, probability: None },
                WordTimestamp { text: " evolution".into(),    start: 3.2, end: 3.8, probability: None },
                WordTimestamp { text: " of".into(),           start: 3.8, end: 4.0, probability: None },
                WordTimestamp { text: " humanity".into(),     start: 4.0, end: 4.5, probability: None },
                WordTimestamp { text: " and".into(),          start: 4.5, end: 4.7, probability: None },
                WordTimestamp { text: " the".into(),          start: 4.7, end: 4.9, probability: None },
                WordTimestamp { text: " continual".into(),    start: 4.9, end: 5.4, probability: None },
                WordTimestamp { text: " growth".into(),       start: 5.4, end: 5.8, probability: None },
                WordTimestamp { text: " of".into(),           start: 5.8, end: 6.0, probability: None },
                WordTimestamp { text: " the".into(),          start: 6.0, end: 6.2, probability: None },
                WordTimestamp { text: " human".into(),        start: 6.2, end: 6.5, probability: None },
                WordTimestamp { text: " race".into(),         start: 6.5, end: 6.8, probability: None },
                WordTimestamp { text: ",".into(),             start: 6.8, end: 6.8, probability: None },
                WordTimestamp { text: " due".into(),          start: 7.0, end: 7.3, probability: None },
                WordTimestamp { text: " to".into(),           start: 7.3, end: 7.5, probability: None },
                WordTimestamp { text: " the".into(),          start: 7.5, end: 7.7, probability: None },
                WordTimestamp { text: " present".into(),      start: 7.7, end: 8.1, probability: None },
                WordTimestamp { text: " near".into(),         start: 8.1, end: 8.4, probability: None },
                WordTimestamp { text: " future".into(),       start: 8.4, end: 8.8, probability: None },
                WordTimestamp { text: " and".into(),          start: 8.8, end: 9.0, probability: None },
                WordTimestamp { text: " long".into(),         start: 9.0, end: 9.3, probability: None },
                WordTimestamp { text: " term".into(),         start: 9.3, end: 9.6, probability: None },
                WordTimestamp { text: " threats".into(),      start: 9.6, end: 10.0, probability: None },
                WordTimestamp { text: " that".into(),         start: 10.0, end: 10.3, probability: None },
                WordTimestamp { text: " society".into(),      start: 10.3, end: 10.7, probability: None },
                WordTimestamp { text: " is".into(),           start: 10.7, end: 10.9, probability: None },
                WordTimestamp { text: " facing".into(),       start: 10.9, end: 11.3, probability: None },
                WordTimestamp { text: ".".into(),             start: 11.3, end: 11.4, probability: None },
                WordTimestamp { text: " Transhumanism".into(),start: 11.5, end: 12.2, probability: None },
                WordTimestamp { text: " will".into(),         start: 12.2, end: 12.5, probability: None },
                WordTimestamp { text: " be".into(),           start: 12.5, end: 12.7, probability: None },
                WordTimestamp { text: " the".into(),          start: 12.7, end: 12.9, probability: None },
                WordTimestamp { text: " key".into(),          start: 12.9, end: 13.2, probability: None },
                WordTimestamp { text: " to".into(),           start: 13.2, end: 13.4, probability: None },
                WordTimestamp { text: " our".into(),          start: 13.4, end: 13.6, probability: None },
                WordTimestamp { text: " survival".into(),     start: 13.6, end: 14.2, probability: None },
                WordTimestamp { text: ",".into(),             start: 14.2, end: 14.2, probability: None },
            ]),
        };

        let cues = process_segments(&[seg], &cfg);

        // Print all cues for visual inspection
        eprintln!("=== Transhumanism cues (CPL={}, max_lines={}) ===", cfg.max_chars_per_line, cfg.max_lines);
        for (i, cue) in cues.iter().enumerate() {
            eprintln!("  cue {}: {:?}", i, cue.text);
        }

        // No single-word orphan lines (a line with ≤ 8 chars is suspicious)
        let min_line_chars = 8;
        for cue in &cues {
            for line in cue.text.split('\n') {
                let trimmed = line.trim();
                // Allow very short lines only if they end with terminal punct (sentence ending)
                if trimmed.len() < min_line_chars && !trimmed.ends_with('.') && !trimmed.ends_with('!') && !trimmed.ends_with('?') {
                    panic!("orphan line ({} chars): {:?}", trimmed.len(), trimmed);
                }
            }
        }

        // Every cue line should be ≤ CPL
        for cue in &cues {
            for line in cue.text.split('\n') {
                assert!(line.len() <= cfg.max_chars_per_line,
                    "line too long ({} > {}): {:?}", line.len(), cfg.max_chars_per_line, line);
            }
        }

    }

    /// Build a segment whose word tokens mirror the engine's convention of a
    /// leading space on every word but the first (punctuation stays attached).
    fn segment_from_text(text: &str) -> Segment {
        let words = text
            .split_whitespace()
            .enumerate()
            .map(|(i, w)| WordTimestamp {
                text: if i == 0 { w.to_string() } else { format!(" {w}") },
                start: i as f64,
                end: i as f64 + 0.4,
                probability: None,
            })
            .collect();
        Segment {
            start: 0.0,
            end: 60.0,
            text: String::new(),
            speaker_id: None,
            words: Some(words),
        }
    }

    #[test]
    fn markerless_sample_wraps_when_one_line_no_longer_fits() {
        let text = "すべての言葉が、ぴったりのタイミングで画面に表示されます。";
        let segment = Segment {
            start: 0.0,
            end: 5.22,
            text: text.into(),
            speaker_id: None,
            words: Some(text.chars().enumerate().map(|(i, ch)| {
                let start = i as f64 * 0.18;
                WordTimestamp {
                    text: ch.to_string(),
                    start,
                    end: start + 0.14,
                    probability: None,
                }
            }).collect()),
        };

        let mut cfg = PostProcessConfig::latin();
        cfg.max_lines = 2;
        for limit in [27, 28, 29] {
            cfg.max_chars_per_line = limit;
            let cues = process_segments(std::slice::from_ref(&segment), &cfg);
            let lines: Vec<_> = cues.iter().flat_map(|cue| cue.text.lines()).collect();
            assert_eq!(cues.len(), 1, "{limit} CPL: {lines:?}");
            assert_eq!(lines.len(), 29_usize.div_ceil(limit), "{lines:?}");
            assert!(lines.iter().all(|line| (2..=limit).contains(&grapheme_count(line))));
            assert_eq!(lines.concat(), text);
        }
    }

    const LONG_SENTENCES: &str = "For us, transhumanism is of the utmost importance \
        to the evolution of humanity and the continual growth of the human race. \
        Transhumanism will be the key to our survival in the near future.";

    #[test]
    fn custom_word_limit_wraps_by_words() {
        let mut cfg = PostProcessConfig::latin();
        cfg.apply_custom_limit(None, Some(3));
        cfg.max_lines = 1;

        assert_eq!(cfg.max_words_per_line, Some(3));
        assert_eq!(cfg.max_chars_per_line, usize::MAX);

        let seg = segment_from_text(LONG_SENTENCES);
        let cues = process_segments(&[seg], &cfg);

        for cue in &cues {
            for line in cue.text.split('\n') {
                let count = line.split_whitespace().count();
                assert!(count <= 3, "line has {count} words (> 3): {line:?}");
            }
        }

        // No text is lost: the joined cue words equal the input words.
        let out_words: Vec<String> = cues
            .iter()
            .flat_map(|c| c.text.split_whitespace())
            .map(|w| w.to_string())
            .collect();
        let in_words: Vec<String> = LONG_SENTENCES
            .split_whitespace()
            .map(|w| w.to_string())
            .collect();
        assert_eq!(out_words, in_words);
    }

    #[test]
    fn custom_word_limit_one_word_per_line() {
        let mut cfg = PostProcessConfig::latin();
        cfg.apply_custom_limit(None, Some(1));
        cfg.max_lines = 1;

        let seg = segment_from_text(LONG_SENTENCES);
        let cues = process_segments(&[seg], &cfg);

        for cue in &cues {
            for line in cue.text.split('\n') {
                let count = line.split_whitespace().count();
                assert_eq!(count, 1, "line is not exactly 1 word: {line:?}");
            }
        }
    }

    #[test]
    fn custom_word_limit_ignored_for_cjk() {
        let mut cfg = PostProcessConfig::cjk();
        let cpl = cfg.max_chars_per_line;
        cfg.apply_custom_limit(None, Some(3));
        assert_eq!(cfg.max_words_per_line, None);
        assert_eq!(cfg.max_chars_per_line, cpl);
    }

    #[test]
    fn custom_char_limit_still_applies() {
        let mut cfg = PostProcessConfig::latin();
        cfg.apply_custom_limit(Some(20), None);
        assert_eq!(cfg.max_chars_per_line, 20);
        assert_eq!(cfg.max_words_per_line, None);
    }

    #[test]
    fn grapheme_count_fast_path_matches_segmentation() {
        for s in ["", "a", "abc", "a\r\nb", "\r", "\n", "e\u{301}", "日本", "👍🏽", "x\u{200D}y"] {
            let slow = UnicodeSegmentation::graphemes(s, true).count();
            assert_eq!(grapheme_count(s), slow, "{s:?}");
        }
    }

    #[test]
    fn wrapping_counts_graphemes_without_a_leading_separator() {
        let segment = segment_from_text("e\u{301}x a e\u{301}xy a");
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 5;
        cfg.max_lines = 2;
        cfg.split_gap_sec = 2.0;
        let cues = process_segments(&[segment], &cfg);
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].text, "e\u{301}x a\ne\u{301}xy a");
    }

    #[test]
    fn speaker_change_forces_cue_boundary() {
        let mut cfg = PostProcessConfig::default();
        cfg.max_lines = 2;

        let seg = Segment {
            start: 0.0,
            end: 4.0,
            text: String::new(),
            speaker_id: Some("A".into()),
            words: Some(vec![
                WordTimestamp { text: "Hello".into(),  start: 0.0, end: 0.5, probability: None },
                WordTimestamp { text: " world".into(), start: 0.5, end: 1.0, probability: None },
            ]),
        };
        let seg2 = Segment {
            start: 1.5,
            end: 4.0,
            text: String::new(),
            speaker_id: Some("B".into()),
            words: Some(vec![
                WordTimestamp { text: "Good".into(),    start: 1.5, end: 2.0, probability: None },
                WordTimestamp { text: " morning".into(),start: 2.0, end: 2.5, probability: None },
            ]),
        };

        let cues = process_segments(&[seg, seg2], &cfg);
        assert!(cues.len() >= 2, "expected separate cues for different speakers, got {}", cues.len());
        assert_eq!(cues[0].speaker_id, Some("A".into()));
        assert_eq!(cues[1].speaker_id, Some("B".into()));
    }

    #[test]
    fn cjk_comma_and_pause_breaking() {
        // CJK profile: CPL=20, no interword spaces
        let mut cfg = PostProcessConfig::cjk();
        cfg.max_lines = 1;

        // Longer Japanese text that exceeds CPL, forcing comma/pause-based breaks.
        // "私たちにとって、超人主義は最も重要な課題であり、社会の進化に不可欠なものです。"
        let seg = Segment {
            start: 0.0,
            end: 8.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "私たちにとって".into(),   start: 0.0, end: 1.0, probability: None },
                WordTimestamp { text: "、".into(),              start: 1.0, end: 1.0, probability: None },
                WordTimestamp { text: "超人主義は".into(),       start: 1.4, end: 2.5, probability: None },
                WordTimestamp { text: "最も重要な".into(),       start: 2.5, end: 3.2, probability: None },
                WordTimestamp { text: "課題であり".into(),       start: 3.2, end: 4.0, probability: None },
                WordTimestamp { text: "、".into(),              start: 4.0, end: 4.0, probability: None },
                // 0.4s pause after comma — above half of split_gap_sec
                WordTimestamp { text: "社会の進化に".into(),     start: 4.4, end: 5.5, probability: None },
                WordTimestamp { text: "不可欠な".into(),         start: 5.5, end: 6.3, probability: None },
                WordTimestamp { text: "ものです".into(),         start: 6.3, end: 7.0, probability: None },
                WordTimestamp { text: "。".into(),              start: 7.0, end: 7.1, probability: None },
            ]),
        };

        let cues = process_segments(&[seg], &cfg);

        eprintln!("=== CJK cues (CPL={}) ===", cfg.max_chars_per_line);
        for (i, cue) in cues.iter().enumerate() {
            eprintln!("  cue {}: {:?}", i, cue.text);
        }

        // Should break on commas and terminal punct (≥3 cues)
        assert!(cues.len() >= 3, "expected ≥3 cues for CJK, got {}: {:?}",
            cues.len(), cues.iter().map(|c| &c.text).collect::<Vec<_>>());

        // No line should exceed CPL (using grapheme count for CJK)
        for cue in &cues {
            for line in cue.text.split('\n') {
                let gc = UnicodeSegmentation::graphemes(line, true).count();
                assert!(gc <= cfg.max_chars_per_line + 2, // small tolerance for CJK punctuation
                    "CJK line too long ({} > {} graphemes): {:?}", gc, cfg.max_chars_per_line, line);
            }
        }
    }

    #[test]
    fn terminal_punct_forces_line_break() {
        // Too long for one line: the split falls at the sentence end.
        let mut cfg = PostProcessConfig::default();
        cfg.max_lines = 1;
        cfg.max_chars_per_line = 12;

        let seg = Segment {
            start: 0.0,
            end: 3.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "Hello".into(),   start: 0.0, end: 0.3, probability: None },
                WordTimestamp { text: ".".into(),       start: 0.3, end: 0.4, probability: None },
                WordTimestamp { text: " Goodbye".into(),start: 0.5, end: 1.0, probability: None },
                WordTimestamp { text: ".".into(),       start: 1.0, end: 1.1, probability: None },
            ]),
        };

        let cues = process_segments(&[seg], &cfg);
        let texts: Vec<&str> = cues.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(texts, ["Hello.", "Goodbye."]);
    }

    #[test]
    fn style_script_reads_the_language_or_the_text() {
        assert_eq!(style_script("ja", ""), StyleScript::Japanese);
        assert_eq!(style_script("zh-TW", ""), StyleScript::Chinese);
        assert_eq!(style_script("ko", ""), StyleScript::Korean);
        assert_eq!(style_script("hi", ""), StyleScript::Indic);
        assert_eq!(style_script("fr", ""), StyleScript::Latin);
        assert_eq!(style_script("auto", "今日はいい天気です"), StyleScript::Japanese);
        assert_eq!(style_script("auto", "今天天气很好"), StyleScript::Chinese);
        assert_eq!(style_script("auto", "Hello there"), StyleScript::Latin);
    }

    #[test]
    fn styles_adapt_to_the_script() {
        let mut cfg = PostProcessConfig::for_language("ja");
        cfg.apply_style(FormatStyle::Film, StyleScript::Japanese).unwrap();
        assert_eq!((cfg.max_lines, cfg.max_chars_per_line), (2, 16));
        assert_eq!(cfg.max_chars_per_sec, Some(7.0));

        let mut cfg = PostProcessConfig::for_language("en");
        cfg.apply_style(FormatStyle::Broadcast, StyleScript::Latin).unwrap();
        assert_eq!((cfg.max_lines, cfg.max_chars_per_line), (2, 37));
        assert_eq!(cfg.max_chars_per_sec, Some(17.0));

        // Social counts words where words are spaced, characters where not.
        let mut cfg = PostProcessConfig::for_language("en");
        cfg.apply_style(FormatStyle::Social, StyleScript::Latin).unwrap();
        assert_eq!((cfg.max_lines, cfg.max_words_per_line), (1, Some(3)));
        let mut cfg = PostProcessConfig::for_language("zh");
        cfg.apply_style(FormatStyle::Social, StyleScript::Chinese).unwrap();
        assert_eq!((cfg.max_words_per_line, cfg.max_chars_per_line), (None, 8));

        // YouTube is Film on one line, in every script.
        for script in [StyleScript::Latin, StyleScript::Japanese, StyleScript::Chinese, StyleScript::Korean,
            StyleScript::Thai, StyleScript::Arabic, StyleScript::Indic]
        {
            let film = style_values(FormatStyle::Film, script);
            assert_eq!(style_values(FormatStyle::Youtube, script), StyleValues { lines: 1, ..film });
        }

        // Broadcast follows the BBC only for Latin script; elsewhere it's Film.
        for script in [StyleScript::Japanese, StyleScript::Korean, StyleScript::Arabic] {
            assert_eq!(style_values(FormatStyle::Broadcast, script), style_values(FormatStyle::Film, script));
        }
    }

    #[test]
    fn settings_after_a_style_replace_only_their_own_value() {
        // A character limit on Shorts & Reels replaces its word limit and keeps the rest.
        let mut cfg = PostProcessConfig::for_language("en");
        cfg.apply_style(FormatStyle::Social, StyleScript::Latin).unwrap();
        cfg.apply_density(TextDensity::Custom);
        cfg.apply_custom_limit(Some(20), None);
        assert_eq!((cfg.max_words_per_line, cfg.max_chars_per_line, cfg.max_lines), (None, 20, 1));
        assert_eq!(cfg.max_chars_per_sec, Some(20.0));

        // Timing given keeps the style's line layout, and missing values keep its timing.
        let mut cfg = PostProcessConfig::for_language("ja");
        cfg.apply_style(FormatStyle::Youtube, StyleScript::Japanese).unwrap();
        cfg.apply_timing(&CueTiming { max_chars_per_sec: Some(5.0), ..Default::default() }).unwrap();
        assert_eq!((cfg.max_lines, cfg.max_chars_per_line), (1, 16));
        assert_eq!((cfg.max_chars_per_sec, cfg.max_sub_dur), (Some(5.0), 7.0));
    }

    #[test]
    fn removing_punctuation_keeps_the_layout() {
        let words: Vec<(&str, f64, f64)> = [
            "Every", "word", "lands", "right", "on", "time,", "so", "nobody", "misses", "a", "beat.",
            "Then", "the", "next", "one", "starts.",
        ]
        .iter()
        .enumerate()
        .map(|(i, w)| (*w, i as f64 * 0.25, i as f64 * 0.25 + 0.2))
        .collect();
        let segments = [timed_words(&words)];
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 37;
        let with = process_segments(&segments, &cfg);
        cfg.remove_punctuation = true;
        let without = process_segments(&segments, &cfg);

        assert_eq!(with.len(), without.len());
        for (a, b) in with.iter().zip(&without) {
            assert_eq!((a.start, a.end), (b.start, b.end));
            let stripped: String = a.text.chars().filter(|c| !matches!(c, ',' | '.')).collect();
            assert_eq!(stripped, b.text);
        }
        assert_eq!(without[0].text, "Every word lands right on time");
    }

    #[test]
    fn short_sentences_share_a_subtitle() {
        let segments = [timed_words(&[
            ("Yes.", 0.0, 0.3),
            ("Of", 0.4, 0.5),
            ("course.", 0.5, 0.9),
            ("Hello.", 1.0, 1.4),
        ])];
        let cues = process_segments(&segments, &PostProcessConfig::latin());
        let texts: Vec<&str> = cues.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(texts, ["Yes. Of course. Hello."]);
    }

    #[test]
    fn split_avoids_one_line_leftover() {
        // Three lines of text at two lines a subtitle: rather than 2 + 1, the
        // split falls at the comma.
        let words: Vec<(&str, f64, f64)> = [
            "Transhumanism", "will", "be", "the", "key", "to", "our", "survival,", "and", "we",
            "all", "need", "to", "get", "on", "board", "before", "it's", "too", "late.",
        ]
        .iter()
        .enumerate()
        .map(|(i, w)| (*w, i as f64 * 0.25, i as f64 * 0.25 + 0.2))
        .collect();
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 30;
        cfg.max_lines = 2;
        let cues = process_segments(&[timed_words(&words)], &cfg);
        let texts: Vec<String> = cues.iter().map(|c| c.text.replace('\n', " ")).collect();
        assert_eq!(texts, ["Transhumanism will be the key to our survival,", "and we all need to get on board before it's too late."]);
    }

    #[test]
    fn stranded_sentence_start_moves_to_next_subtitle() {
        let words: Vec<(&str, f64, f64)> = [
            "That's", "why", "he", "speaks", "like", "that.", "This", "is", "almost", "the", "end",
            "of", "the", "whole", "series", "now.",
        ]
        .iter()
        .enumerate()
        .map(|(i, w)| (*w, i as f64 * 0.25, i as f64 * 0.25 + 0.2))
        .collect();
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 32;
        let cues = process_segments(&[timed_words(&words)], &cfg);
        assert_eq!(cues[0].text, "That's why he speaks like that.");
    }

    #[test]
    fn dense_words_under_a_loose_limit_split_quickly() {
        // 10,000 words in one second with no real line limit, as a crafted file could give.
        let words: Vec<(String, f64, f64)> =
            (0..10_000).map(|i| (format!("w{i}"), i as f64 * 0.0001, i as f64 * 0.0001)).collect();
        let words: Vec<(&str, f64, f64)> = words.iter().map(|(w, a, b)| (w.as_str(), *a, *b)).collect();
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 100_000;
        let started = std::time::Instant::now();
        let cues = process_segments(&[timed_words(&words)], &cfg);
        assert!(started.elapsed().as_secs() < 10, "took {:?}", started.elapsed());
        assert!(cues.iter().all(|c| c.text.split_whitespace().count() <= MAX_CUE_TOKENS));
    }

    #[test]
    fn last_cue_keeps_no_gap_before_the_media_end() {
        let segments = [timed_words(&[("Hello", 0.0, 1.0)])];
        let mut cfg = PostProcessConfig::latin();
        cfg.apply_timing(&CueTiming { min_gap: Some(0.5), ..Default::default() }).unwrap();
        let cues = process_segments_until(&segments, &cfg, 1.0);
        assert_eq!((cues[0].start, cues[0].end), (0.0, 1.0));
    }

    #[test]
    fn longer_subtitle_kept_when_its_wrap_fits() {
        // "Hello. you readers" wraps to three lines at 10 characters, but adding
        // "a" balances it into two, so all four words share one subtitle.
        let segments = [timed_words(&[("Hello.", 0.0, 0.2), ("you", 0.2, 0.4), ("readers", 0.4, 0.6), ("a", 0.6, 0.8)])];
        let mut cfg = PostProcessConfig::latin();
        cfg.max_chars_per_line = 10;
        cfg.max_lines = 2;
        let cues = process_segments(&segments, &cfg);
        let texts: Vec<&str> = cues.iter().map(|c| c.text.as_str()).collect();
        assert_eq!(texts, ["Hello. you\nreaders a"]);
    }

    #[test]
    fn last_cue_respects_media_end_in_both_layouts() {
        let speech = Segment {
            start: 11.9,
            end: 12.0,
            text: "Hello".into(),
            words: None,
            speaker_id: None,
        };
        let mut cfg = PostProcessConfig::latin();
        for single_word in [false, true] {
            cfg.single_word = single_word;
            let segments = std::slice::from_ref(&speech);
            let at_eof = process_segments_until(segments, &cfg, 12.0);
            assert_eq!((at_eof[0].start, at_eof[0].end), (11.9, 12.0));
            let before_silence = process_segments_until(segments, &cfg, 14.0);
            assert_eq!(before_silence[0].end, 12.9);
        }
    }

    #[test]
    fn min_sub_dur_extends_short_cues() {
        let mut cfg = PostProcessConfig::default();
        cfg.min_sub_dur = 1.0;

        // A very short cue (0.4s) followed by another cue starting at 2.0s
        let seg = Segment {
            start: 0.0,
            end: 3.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "Hi".into(),     start: 0.0, end: 0.2, probability: None },
                WordTimestamp { text: ".".into(),      start: 0.2, end: 0.3, probability: None },
                WordTimestamp { text: " Welcome".into(), start: 2.0, end: 2.5, probability: None },
                WordTimestamp { text: " back".into(),  start: 2.5, end: 3.0, probability: None },
            ]),
        };

        let cues = process_segments(&[seg], &cfg);
        eprintln!("=== min_sub_dur cues ===");
        for (i, cue) in cues.iter().enumerate() {
            eprintln!("  cue {}: {:?} [{:.3} - {:.3}]", i, cue.text, cue.start, cue.end);
        }

        // First cue should be extended to at least min_sub_dur (1.0s)
        assert!(cues.len() >= 2, "expected ≥2 cues");
        let first_dur = cues[0].end - cues[0].start;
        assert!(first_dur >= 0.99, "first cue duration {:.3} should be ≥ min_sub_dur (1.0)", first_dur);
        // But should not overlap the next cue
        if cues.len() > 1 {
            assert!(cues[0].end <= cues[1].start + 0.001,
                "first cue end {:.3} should not exceed second cue start {:.3}", cues[0].end, cues[1].start);
        }
    }

    #[test]
    fn max_sub_dur_splits_long_cues() {
        let mut cfg = PostProcessConfig::default();
        cfg.max_sub_dur = 3.0;
        cfg.max_lines = 1;

        // A single long segment spanning 8 seconds with many words
        let seg = Segment {
            start: 0.0,
            end: 8.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "This".into(),      start: 0.0, end: 0.5, probability: None },
                WordTimestamp { text: " is".into(),       start: 0.5, end: 1.0, probability: None },
                WordTimestamp { text: " a".into(),        start: 1.0, end: 1.3, probability: None },
                WordTimestamp { text: " very".into(),     start: 1.3, end: 1.8, probability: None },
                WordTimestamp { text: " long".into(),     start: 1.8, end: 2.3, probability: None },
                WordTimestamp { text: " subtitle".into(), start: 2.3, end: 3.0, probability: None },
                WordTimestamp { text: " that".into(),     start: 3.0, end: 3.5, probability: None },
                WordTimestamp { text: " should".into(),   start: 3.5, end: 4.0, probability: None },
                WordTimestamp { text: " be".into(),       start: 4.0, end: 4.5, probability: None },
                WordTimestamp { text: " split".into(),    start: 4.5, end: 5.0, probability: None },
                WordTimestamp { text: " into".into(),     start: 5.0, end: 5.5, probability: None },
                WordTimestamp { text: " multiple".into(), start: 5.5, end: 6.5, probability: None },
                WordTimestamp { text: " parts".into(),    start: 6.5, end: 7.5, probability: None },
            ]),
        };

        let cues = process_segments(&[seg], &cfg);
        eprintln!("=== max_sub_dur cues ===");
        for (i, cue) in cues.iter().enumerate() {
            let dur = cue.end - cue.start;
            eprintln!("  cue {}: {:?} [{:.3} - {:.3}] dur={:.3}", i, cue.text, cue.start, cue.end, dur);
        }

        // No cue should exceed max_sub_dur (with small tolerance for rounding)
        for cue in &cues {
            let dur = cue.end - cue.start;
            assert!(dur <= cfg.max_sub_dur + 0.1,
                "cue duration {:.3} exceeds max_sub_dur {:.1}: {:?}", dur, cfg.max_sub_dur, cue.text);
        }
    }

    #[test]
    fn french_text_wraps_without_language_dictionary() {
        let mut cfg = PostProcessConfig::for_language("fr");
        cfg.max_lines = 1;

        // French text: "Le transhumanisme est de la plus grande importance pour l'évolution de l'humanité"
        let seg = Segment {
            start: 0.0,
            end: 6.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "Le".into(),              start: 0.0, end: 0.3, probability: None },
                WordTimestamp { text: " transhumanisme".into(), start: 0.3, end: 1.2, probability: None },
                WordTimestamp { text: " est".into(),            start: 1.2, end: 1.5, probability: None },
                WordTimestamp { text: " de".into(),             start: 1.5, end: 1.7, probability: None },
                WordTimestamp { text: " la".into(),             start: 1.7, end: 1.9, probability: None },
                WordTimestamp { text: " plus".into(),           start: 1.9, end: 2.2, probability: None },
                WordTimestamp { text: " grande".into(),         start: 2.2, end: 2.6, probability: None },
                WordTimestamp { text: " importance".into(),     start: 2.6, end: 3.2, probability: None },
                WordTimestamp { text: " pour".into(),           start: 3.2, end: 3.5, probability: None },
                WordTimestamp { text: " l'évolution".into(),    start: 3.5, end: 4.2, probability: None },
                WordTimestamp { text: " de".into(),             start: 4.2, end: 4.4, probability: None },
                WordTimestamp { text: " l'humanité".into(),     start: 4.4, end: 5.5, probability: None },
            ]),
        };

        let cues = process_segments(&[seg], &cfg);
        eprintln!("=== French cues (CPL={}) ===", cfg.max_chars_per_line);
        for (i, cue) in cues.iter().enumerate() {
            eprintln!("  cue {}: {:?}", i, cue.text);
        }

        // Should have multiple cues (text is ~70 chars, CPL=38)
        assert!(cues.len() >= 2, "expected ≥2 cues for French text, got {}", cues.len());

        // The formatter applies the same deterministic punctuation/balance
        // policy to every space-separated language.
        for cue in &cues {
            for line in cue.text.split('\n') {
                assert!(UnicodeSegmentation::graphemes(line, true).count() <= cfg.max_chars_per_line);
            }
        }
        let joined = cues.iter().map(|cue| cue.text.as_str()).collect::<Vec<_>>().join(" ");
        assert_eq!(joined.split_whitespace().collect::<Vec<_>>().join(" "),
            "Le transhumanisme est de la plus grande importance pour l'évolution de l'humanité");
    }

    #[test]
    fn kinsoku_prevents_bad_line_starts() {
        assert!(violates_kinsoku_start('。'));
        assert!(violates_kinsoku_start('、'));
        assert!(violates_kinsoku_start('っ'));
        assert!(violates_kinsoku_start('ー'));
        assert!(!violates_kinsoku_start('私'));
        assert!(!violates_kinsoku_start('A'));

        let toks = vec![
            Tok { word: "テスト".into(), punc: "".into(), start: 0.0, end: 0.5, prob: None, speaker: None, leading_space: false, segment_break: false, word_start: true },
            Tok { word: "ー".into(), punc: "".into(), start: 0.5, end: 0.6, prob: None, speaker: None, leading_space: false, segment_break: false, word_start: true },
            Tok { word: "データ".into(), punc: "".into(), start: 0.6, end: 1.0, prob: None, speaker: None, leading_space: false, segment_break: false, word_start: true },
        ];
        assert!(!is_kinsoku_break(&toks, 1));
        assert!(is_kinsoku_break(&toks, 2));
    }

    // --- Content formatting tests ---

    fn make_hello_world_seg() -> Segment {
        Segment {
            start: 0.0,
            end: 2.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "Hello".into(),  start: 0.0, end: 0.5, probability: None },
                WordTimestamp { text: ",".into(),      start: 0.5, end: 0.5, probability: None },
                WordTimestamp { text: " fantastic".into(), start: 0.6, end: 1.2, probability: None },
                WordTimestamp { text: " world".into(), start: 1.2, end: 1.8, probability: None },
                WordTimestamp { text: "!".into(),      start: 1.8, end: 1.9, probability: None },
            ]),
        }
    }

    #[test]
    fn content_formatting_uppercase() {
        let mut cfg = PostProcessConfig::default();
        cfg.text_case = TextCase::Uppercase;
        let cues = process_segments(&[make_hello_world_seg()], &cfg);
        assert!(!cues.is_empty());
        let joined: String = cues.iter().map(|c| c.text.clone()).collect::<Vec<_>>().join(" ");
        assert!(joined.contains("HELLO"), "expected HELLO in: {}", joined);
        assert!(joined.contains("WORLD"), "expected WORLD in: {}", joined);
        // Punctuation should still be present since remove_punctuation is false.
        assert!(joined.contains("!"), "expected ! in: {}", joined);
    }

    #[test]
    fn content_formatting_lowercase_preserves_word_timings() {
        let mut cfg = PostProcessConfig::default();
        cfg.text_case = TextCase::Lowercase;
        let cues = process_segments(&[make_hello_world_seg()], &cfg);
        for cue in &cues {
            let words = cue.words.as_ref().expect("words present");
            for w in words {
                assert!(w.end >= w.start, "word timing inverted: {:?}", w);
            }
        }
        let joined: String = cues.iter().map(|c| c.text.clone()).collect::<Vec<_>>().join(" ");
        assert!(joined.contains("hello"), "expected hello in: {}", joined);
        // No uppercase letters in the rendered text.
        assert!(joined.chars().all(|c| !c.is_ascii_uppercase()), "unexpected uppercase in: {}", joined);
    }

    #[test]
    fn content_formatting_titlecase() {
        let mut cfg = PostProcessConfig::default();
        cfg.text_case = TextCase::Titlecase;
        let cues = process_segments(&[make_hello_world_seg()], &cfg);
        let joined: String = cues.iter().map(|c| c.text.clone()).collect::<Vec<_>>().join(" ");
        assert!(joined.contains("Hello"), "expected Hello in: {}", joined);
        assert!(joined.contains("Fantastic"), "expected Fantastic in: {}", joined);
        assert!(joined.contains("World"), "expected World in: {}", joined);
    }

    #[test]
    fn content_formatting_remove_punctuation_strips_trailing_and_commas() {
        let mut cfg = PostProcessConfig::default();
        cfg.remove_punctuation = true;
        let cues = process_segments(&[make_hello_world_seg()], &cfg);
        let joined: String = cues.iter().map(|c| c.text.clone()).collect::<Vec<_>>().join(" ");
        assert!(!joined.contains('!'), "! should be removed: {}", joined);
        assert!(!joined.contains(','), ", should be removed: {}", joined);
        // Apostrophes are preserved by the regex (word chars kept).
        assert!(joined.contains("Hello"), "expected Hello retained: {}", joined);
    }

    #[test]
    fn content_formatting_censor_preserves_surrounding_punctuation() {
        let mut cfg = PostProcessConfig::default();
        cfg.censored_words = vec!["fantastic".to_string()];
        let cues = process_segments(&[make_hello_world_seg()], &cfg);
        let joined: String = cues.iter().map(|c| c.text.clone()).collect::<Vec<_>>().join(" ");
        // "fantastic" (9 chars) -> "f" + "*"*7 + "c"
        assert!(joined.contains("f*******c"), "expected censored word in: {}", joined);
        // Surrounding words untouched.
        assert!(joined.contains("Hello"), "expected Hello preserved: {}", joined);
        assert!(joined.contains("world"), "expected world preserved: {}", joined);
    }

    #[test]
    fn censor_styles_mask_short_and_unicode_words() {
        for (word, middle, whole) in [
            ("Hello", "H***o", "*****"),
            ("Ass", "***", "***"),
            ("école", "é***e", "*****"),
            ("", "", ""),
        ] {
            assert_eq!(censored_replacement(word, CensorStyle::Middle), middle);
            assert_eq!(censored_replacement(word, CensorStyle::Whole), whole);
        }
    }

    #[test]
    fn whole_word_censor_preserves_punctuation_and_word_timings() {
        let mut cfg = PostProcessConfig::default();
        cfg.censored_words = vec!["HELLO".into(), "fantastic".into()];
        let source = make_hello_world_seg();
        let middle = process_segments(&[source.clone()], &cfg);
        cfg.censor_style = CensorStyle::Whole;
        let whole = process_segments(&[source.clone()], &cfg);
        assert_eq!(whole[0].text, "*****, ********* world!");
        let middle_words = middle[0].words.as_ref().unwrap();
        let whole_words = whole[0].words.as_ref().unwrap();
        for (before, after) in middle_words.iter().zip(whole_words) {
            assert_eq!((before.start, before.end), (after.start, after.end));
        }
        assert_eq!(source.words.unwrap()[0].text, "Hello");

        cfg.remove_punctuation = true;
        cfg.text_case = TextCase::Uppercase;
        let combined = process_segments(&[make_hello_world_seg()], &cfg);
        assert_eq!(combined[0].text, "***** ********* WORLD");

        cfg.censored_words.clear();
        let disabled = process_segments(&[make_hello_world_seg()], &cfg);
        assert_eq!(disabled[0].text, "HELLO FANTASTIC WORLD");
    }

    #[test]
    fn missing_censor_style_keeps_legacy_middle_mask() {
        let mut saved = serde_json::to_value(PostProcessConfig::default()).unwrap();
        saved.as_object_mut().unwrap().remove("censor_style");
        let restored: PostProcessConfig = serde_json::from_value(saved).unwrap();
        assert_eq!(restored.censor_style, CensorStyle::Middle);
        assert_eq!(serde_json::to_string(&CensorStyle::Whole).unwrap(), "\"whole\"");
        assert_eq!(serde_json::from_str::<CensorStyle>("\"middle\"").unwrap(), CensorStyle::Middle);
    }

    #[test]
    fn content_formatting_combines_all_three() {
        let mut cfg = PostProcessConfig::default();
        cfg.text_case = TextCase::Uppercase;
        cfg.remove_punctuation = true;
        cfg.censored_words = vec!["fantastic".to_string()];
        let cues = process_segments(&[make_hello_world_seg()], &cfg);
        let joined: String = cues.iter().map(|c| c.text.clone()).collect::<Vec<_>>().join(" ");
        // Censor runs BEFORE case (censor produces f*******c, then uppercase -> F*******C).
        assert!(joined.contains("F*******C"), "expected uppercased censored in: {}", joined);
        assert!(joined.contains("HELLO"), "expected HELLO in: {}", joined);
        assert!(!joined.contains('!'), "punctuation should be stripped: {}", joined);
        assert!(!joined.contains(','), "commas should be stripped: {}", joined);
    }

    #[test]
    fn language_tags_are_normalized_to_primary_subtags() {
        assert_eq!(profile_for_lang("en-US"), ScriptProfile::Latin);
        assert_eq!(profile_for_lang("PT_br"), ScriptProfile::Latin);
        assert_eq!(profile_for_lang("zh-TW"), ScriptProfile::CJK);
        assert_eq!(profile_for_lang("JA-jp"), ScriptProfile::CJK);
        assert_eq!(profile_for_lang("ko-KR"), ScriptProfile::Korean);
    }

    #[test]
    fn arabic_bpe_fragments_not_split() {
        // Regression for Arabic/RTL word splitting: BPE fragments emitted
        // without a leading space must be merged into a single word and not
        // split across subtitle lines.
        let mut cfg = PostProcessConfig::for_language("ar");
        cfg.max_lines = 1;

        let seg = Segment {
            start: 0.0,
            end: 3.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "ال".into(),    start: 0.0, end: 0.2, probability: None },
                // No leading space: continuation of the Arabic word "العالم" (the world).
                WordTimestamp { text: "عالم".into(),  start: 0.2, end: 0.7, probability: None },
                // Arabic comma as a standalone token.
                WordTimestamp { text: "،".into(),     start: 0.7, end: 0.8, probability: None },
                WordTimestamp { text: " مرحبا".into(), start: 1.0, end: 1.5, probability: None },
            ]),
        };

        let cues = process_segments(&[seg], &cfg);
        let joined: String = cues.iter().map(|c| c.text.clone()).collect::<Vec<_>>().join(" ");
        // BPE fragments should render as one word.
        assert!(joined.contains("العالم"), "expected merged Arabic word in: {}", joined);
        assert!(!joined.contains("ال عالم"), "Arabic BPE fragments should not be separated: {}", joined);
    }

    #[test]
    fn terminal_punct_breaks_with_no_leading_space_and_large_gap() {
        // A token with no leading space after terminal punctuation is not a
        // continuation: when the two don't fit together, they split there.
        let mut cfg = PostProcessConfig::default();
        cfg.max_lines = 1;
        cfg.max_chars_per_line = 8;

        let seg = Segment {
            start: 0.0,
            end: 2.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "Hello".into(), start: 0.0, end: 0.3, probability: None },
                WordTimestamp { text: ".".into(),    start: 0.3, end: 0.4, probability: None },
                // 0.05s gap after the period, no leading space, but not a real BPE continuation.
                WordTimestamp { text: "World".into(), start: 0.45, end: 0.9, probability: None },
                WordTimestamp { text: ".".into(),    start: 0.9, end: 1.0, probability: None },
            ]),
        };

        let cues = process_segments(&[seg], &cfg);
        assert!(cues.len() >= 2,
            "expected separate cues after terminal punctuation, got {}: {:?}",
            cues.len(), cues.iter().map(|c| &c.text).collect::<Vec<_>>());
        let first = cues.first().unwrap().text.clone();
        let second = cues.get(1).unwrap().text.clone();
        assert!(first.contains("Hello"), "first cue should contain 'Hello': {:?}", first);
        assert!(second.contains("World"), "second cue should contain 'World': {:?}", second);
    }

    #[test]
    fn continuation_merge_never_crosses_speakers() {
        let cfg = PostProcessConfig::default();
        let first = Segment {
            start: 0.0,
            end: 0.5,
            text: String::new(),
            speaker_id: Some("A".into()),
            words: Some(vec![WordTimestamp {
                text: "Hello".into(), start: 0.0, end: 0.5, probability: None,
            }]),
        };
        let second = Segment {
            start: 0.5,
            end: 1.0,
            text: String::new(),
            speaker_id: Some("B".into()),
            // Deliberately no leading space and no gap: this looks exactly like
            // a BPE continuation except for the speaker boundary.
            words: Some(vec![WordTimestamp {
                text: "World".into(), start: 0.5, end: 1.0, probability: None,
            }]),
        };

        let cues = process_segments(&[first, second], &cfg);
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].text, "Hello");
        assert_eq!(cues[0].speaker_id.as_deref(), Some("A"));
        assert_eq!(cues[1].text, "World");
        assert_eq!(cues[1].speaker_id.as_deref(), Some("B"));
    }

    #[test]
    fn strong_pause_inside_one_engine_segment_forces_new_cue() {
        let mut cfg = PostProcessConfig::default();
        cfg.split_gap_sec = 0.5;
        let segment = Segment {
            start: 0.0,
            end: 3.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "Hello".into(), start: 0.0, end: 0.3, probability: None },
                WordTimestamp { text: " again".into(), start: 2.0, end: 2.5, probability: None },
            ]),
        };

        let cues = process_segments(&[segment], &cfg);
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].text, "Hello");
        assert_eq!(cues[1].text, "again");
    }

    #[test]
    fn mixed_latin_text_does_not_select_no_space_profile() {
        assert_eq!(
            profile_for_text("An English sentence mentioning 東京 once"),
            ScriptProfile::Latin
        );
        assert_eq!(profile_for_text("AB東京"), ScriptProfile::Latin);
        assert_eq!(profile_for_text("これは日本語の文章です"), ScriptProfile::CJK);
        assert_eq!(profile_for_text("ｶﾀｶﾅ"), ScriptProfile::CJK);
        assert_eq!(profile_for_text("ＦＵＬＬＷＩＤＴＨ"), ScriptProfile::Latin);
    }

    #[test]
    fn arabic_question_mark_ends_a_cue() {
        // Too long for one line, so the subtitle splits at the question mark.
        let mut cfg = PostProcessConfig::for_language("ar");
        cfg.max_chars_per_line = 10;
        let segment = Segment {
            start: 0.0,
            end: 2.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "مرحبا؟".into(), start: 0.0, end: 0.7, probability: None },
                WordTimestamp { text: " أهلا".into(), start: 0.8, end: 1.4, probability: None },
                WordTimestamp { text: " بكم".into(), start: 1.4, end: 1.9, probability: None },
            ]),
        };

        let cues = process_segments(&[segment], &cfg);
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[0].text, "مرحبا؟");
        assert_eq!(cues[1].text, "أهلا بكم");
    }

    #[test]
    fn max_duration_also_splits_short_word_lists() {
        let mut cfg = PostProcessConfig::default();
        cfg.max_sub_dur = 2.5;
        cfg.min_sub_dur = 0.0;
        let segment = Segment {
            start: 0.0,
            end: 6.0,
            text: String::new(),
            speaker_id: None,
            words: Some(vec![
                WordTimestamp { text: "One".into(), start: 0.0, end: 2.0, probability: None },
                WordTimestamp { text: " two".into(), start: 2.0, end: 4.0, probability: None },
                WordTimestamp { text: " three".into(), start: 4.0, end: 6.0, probability: None },
            ]),
        };

        let cues = process_segments(&[segment], &cfg);
        assert_eq!(cues.len(), 3);
        assert!(cues.iter().all(|cue| cue.end - cue.start <= cfg.max_sub_dur));
    }

    #[test]
    fn text_only_segments_are_tokenized_before_wrapping() {
        let mut cfg = PostProcessConfig::default();
        cfg.max_chars_per_line = 12;
        cfg.max_lines = 1;
        cfg.min_sub_dur = 0.0;
        let segment = Segment {
            start: 0.0,
            end: 3.0,
            text: "Fallback text still wraps correctly".into(),
            speaker_id: None,
            words: None,
        };

        let cues = process_segments(&[segment], &cfg);
        assert!(cues.len() > 1);
        assert!(cues.iter().all(|cue| {
            UnicodeSegmentation::graphemes(cue.text.as_str(), true).count()
                <= cfg.max_chars_per_line
        }));
        assert_eq!(
            cues.iter().map(|cue| cue.text.as_str()).collect::<Vec<_>>().join(" "),
            "Fallback text still wraps correctly"
        );
    }

    #[test]
    fn zero_duration_text_only_segments_use_minimum_display_duration() {
        let mut cfg = PostProcessConfig::default();
        cfg.min_sub_dur = 2.0;
        let segment = Segment {
            start: 3.0,
            end: 3.0,
            text: "Fallback timing".into(),
            words: None,
            speaker_id: None,
        };

        let cues = process_segments(&[segment], &cfg);
        assert_eq!(cues.len(), 1);
        assert_eq!((cues[0].start, cues[0].end), (3.0, 5.0));
        let words = cues[0].words.as_ref().unwrap();
        assert_eq!(words.len(), 2);
        assert!(words.iter().all(|word| word.start < word.end));
        assert_eq!(words.last().unwrap().end, cues[0].end);
    }

    #[test]
    fn no_space_engine_tokens_remain_breakable() {
        let mut cfg = PostProcessConfig::for_language("ja");
        cfg.max_chars_per_line = 8;
        cfg.max_lines = 1;
        cfg.min_sub_dur = 0.0;
        let text = "これはとても長い日本語字幕のテストです";
        let segment = Segment {
            start: 0.0,
            end: 2.0,
            text: text.into(),
            // Some engines expose an entire no-space sentence as one word.
            words: Some(vec![WordTimestamp {
                text: text.into(), start: 0.0, end: 2.0, probability: None,
            }]),
            speaker_id: None,
        };

        let cues = process_segments(&[segment], &cfg);
        assert!(cues.len() > 1);
        assert!(cues.iter().all(|cue| {
            UnicodeSegmentation::graphemes(cue.text.as_str(), true).count()
                <= cfg.max_chars_per_line
        }));
        assert_eq!(cues.iter().map(|cue| cue.text.as_str()).collect::<String>(), text);
    }

    #[test]
    fn no_space_text_only_segments_wrap_by_grapheme() {
        let mut cfg = PostProcessConfig::for_language("ja");
        cfg.max_chars_per_line = 8;
        cfg.max_lines = 1;
        cfg.min_sub_dur = 0.0;
        let text = "これは単語時刻なしの日本語字幕です";
        let segment = Segment {
            start: 0.0,
            end: 3.0,
            text: text.into(),
            words: None,
            speaker_id: None,
        };

        let cues = process_segments(&[segment], &cfg);
        assert!(cues.len() > 1);
        assert!(cues.iter().all(|cue| {
            UnicodeSegmentation::graphemes(cue.text.as_str(), true).count()
                <= cfg.max_chars_per_line
        }));
        assert_eq!(cues.iter().map(|cue| cue.text.as_str()).collect::<String>(), text);
    }

    #[test]
    fn final_scheduling_clamps_natural_cue_overlap() {
        let cfg = PostProcessConfig::default();
        let first = Segment {
            start: 0.0,
            end: 2.0,
            text: String::new(),
            speaker_id: Some("A".into()),
            words: Some(vec![
                WordTimestamp {
                    text: "First".into(), start: 0.0, end: 2.0, probability: None,
                },
                WordTimestamp {
                    text: " overlap".into(), start: 0.5, end: 2.5, probability: None,
                },
                WordTimestamp {
                    text: " ends".into(), start: 1.0, end: 2.0, probability: None,
                },
            ]),
        };
        let second = Segment {
            start: 1.5,
            end: 3.0,
            text: String::new(),
            speaker_id: Some("B".into()),
            words: Some(vec![WordTimestamp {
                text: "Second".into(), start: 1.5, end: 3.0, probability: None,
            }]),
        };

        let cues = process_segments(&[first, second], &cfg);
        assert_eq!(cues.len(), 2);
        assert!(cues[0].end <= cues[1].start);
        assert!(cues[0].words.as_ref().unwrap().iter().all(|word| {
            word.start <= word.end && word.end <= cues[0].end
        }));
    }
}
