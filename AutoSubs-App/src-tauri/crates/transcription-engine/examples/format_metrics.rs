//! Measure how the formatter's subtitles compare with common subtitling
//! guidelines, on saved AutoSubs transcripts.
//!
//! cargo run --example format_metrics -- <transcript.json>... [--examples] [--dump]
//!
//! Each transcript's `originalSegments` (raw engine words) is formatted with
//! three setups: the legacy baseline (1 line, Standard length, the formatter's
//! timing from before caption styles) and the Broadcast and Film & TV caption styles. For each, the tool counts
//! subtitles that break a guideline and prints a few examples of each kind.

use serde_json::Value;
use transcription_engine::formatting::process_segments_until;
use transcription_engine::{CueTiming, PostProcessConfig, Segment, TextDensity, WordTimestamp};
use unicode_segmentation::UnicodeSegmentation;

struct Setup {
    name: &'static str,
    lines: usize,
    chars: Option<usize>,
    timing: CueTiming,
    /// Reading speed to judge against; the legacy setup has no limit of its own.
    judge_cps: f64,
}

fn setups() -> Vec<Setup> {
    vec![
        Setup { name: "Legacy", lines: 1, chars: None, timing: CueTiming::default(), judge_cps: 20.0 },
        Setup {
            name: "Broadcast",
            lines: 2,
            chars: Some(37),
            timing: CueTiming { max_chars_per_sec: Some(17.0), min_duration: Some(1.0), max_duration: Some(7.0), min_gap: Some(0.08) },
            judge_cps: 17.0,
        },
        Setup {
            name: "Film & TV",
            lines: 2,
            chars: Some(42),
            timing: CueTiming { max_chars_per_sec: Some(20.0), min_duration: Some(0.833), max_duration: Some(7.0), min_gap: Some(0.083) },
            judge_cps: 20.0,
        },
    ]
}

fn load(path: &str) -> (String, Vec<Segment>) {
    let json: Value = serde_json::from_str(&std::fs::read_to_string(path).expect("read")).expect("json");
    let lang = json["language"].as_str().unwrap_or("auto").to_string();
    let segments = json["originalSegments"]
        .as_array()
        .expect("originalSegments")
        .iter()
        .map(|s| Segment {
            start: s["start"].as_f64().unwrap_or(0.0),
            end: s["end"].as_f64().unwrap_or(0.0),
            text: s["text"].as_str().unwrap_or("").to_string(),
            speaker_id: s["speaker_id"].as_str().map(str::to_string),
            words: s["words"].as_array().map(|ws| {
                ws.iter()
                    .map(|w| WordTimestamp {
                        text: w["word"].as_str().unwrap_or("").to_string(),
                        start: w["start"].as_f64().unwrap_or(0.0),
                        end: w["end"].as_f64().unwrap_or(0.0),
                        probability: w["probability"].as_f64().map(|p| p as f32),
                    })
                    .collect()
            }),
        })
        .collect();
    (lang, segments)
}

fn config(lang: &str, segments: &[Segment], setup: &Setup) -> PostProcessConfig {
    let mut cfg = if lang == "auto" || lang == "None" {
        let text: Vec<&str> = segments.iter().map(|s| s.text.as_str()).collect();
        PostProcessConfig::for_text(&text.join(" "))
    } else {
        PostProcessConfig::for_language(lang)
    };
    match setup.chars {
        Some(c) => {
            cfg.apply_density(TextDensity::Custom);
            cfg.apply_custom_limit(Some(c), None);
        }
        None => cfg.apply_density(TextDensity::Standard),
    }
    cfg.max_lines = setup.lines;
    cfg.apply_timing(&setup.timing).expect("timing");
    cfg
}

fn chars(text: &str) -> usize {
    text.replace('\n', "").graphemes(true).count()
}

fn ends_sentence(text: &str) -> bool {
    text.trim_end().ends_with(['.', '!', '?', '。', '！', '？', '…'])
}

#[derive(Default)]
struct Tally {
    cues: usize,
    /// Faster than the reading speed even after holding the subtitle.
    too_fast: usize,
    /// Faster than the reading speed as spoken, before any hold.
    too_fast_spoken: usize,
    too_short: usize,
    /// A one-line scrap under a third of the line limit that finishes the
    /// previous subtitle's sentence.
    leftovers: usize,
    /// A whole short sentence (under a third of the line) on its own, right
    /// after another subtitle: a candidate to share a subtitle.
    lone_short_sentences: usize,
    /// Two-line subtitles whose shorter line is under half the longer.
    unbalanced: usize,
    two_line: usize,
    /// Gaps above the minimum but under half a second: the screen blinks.
    blink_gaps: usize,
    gaps: usize,
    durations: Vec<f64>,
    examples: Vec<(&'static str, String)>,
}

fn measure(cues: &[Segment], spoken: &[Segment], setup: &Setup, cfg: &PostProcessConfig) -> Tally {
    let mut t = Tally { cues: cues.len(), ..Default::default() };
    let cpl = cfg.max_chars_per_line.min(200) as f64;
    let min_dur = cfg.min_sub_dur;
    let gap = cfg.min_gap_sec;
    let fmt = |c: &Segment| format!("{:>8.2}  {:.2}s  {}", c.start, c.end - c.start, c.text.replace('\n', " / "));
    let add = |t: &mut Tally, kind: &'static str, text: String| {
        if t.examples.iter().filter(|(k, _)| *k == kind).count() < 4 {
            t.examples.push((kind, text));
        }
    };

    for (i, cue) in cues.iter().enumerate() {
        let dur = cue.end - cue.start;
        let n = chars(&cue.text) as f64;
        t.durations.push(dur);
        if dur > 0.0 && n / dur > setup.judge_cps + 1e-6 {
            t.too_fast += 1;
            add(&mut t, "too fast", fmt(cue));
        }
        let spoken_dur = spoken[i].end - spoken[i].start;
        if spoken_dur <= 0.0 || n / spoken_dur > setup.judge_cps + 1e-6 {
            t.too_fast_spoken += 1;
        }
        if dur + 1e-3 < min_dur {
            t.too_short += 1;
            add(&mut t, "too short", fmt(cue));
        }
        let lines: Vec<&str> = cue.text.split('\n').collect();
        if lines.len() == 2 {
            t.two_line += 1;
            let (a, b) = (chars(lines[0]) as f64, chars(lines[1]) as f64);
            if a.min(b) < a.max(b) * 0.5 {
                t.unbalanced += 1;
                add(&mut t, "unbalanced", fmt(cue));
            }
        }
        if i > 0 {
            let prev = &cues[i - 1];
            let space = cue.start - prev.end;
            let same_speaker = prev.speaker_id == cue.speaker_id;
            t.gaps += 1;
            if space > gap + 2e-3 && space < 0.5 {
                t.blink_gaps += 1;
            }
            let short = lines.len() == 1 && n < cpl / 3.0;
            if short && same_speaker && space < 0.3 && !ends_sentence(&prev.text) {
                t.leftovers += 1;
                add(&mut t, "leftover", format!("{}\n          after: {}", fmt(cue), fmt(prev)));
            } else if short && same_speaker && space < 0.5 && ends_sentence(&prev.text) && ends_sentence(&cue.text) {
                t.lone_short_sentences += 1;
                add(&mut t, "lone short sentence", fmt(cue));
            }
        }
    }
    t
}

fn pct(n: usize, of: usize) -> String {
    if of == 0 { "-".into() } else { format!("{:>5.1}%", 100.0 * n as f64 / of as f64) }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let show_examples = args.iter().any(|a| a == "--examples");
    let dump = args.iter().any(|a| a == "--dump");
    for path in args.iter().filter(|a| !a.starts_with("--")) {
        let (lang, segments) = load(path);
        if segments.is_empty() {
            println!("\n## {path}: no speech, skipped");
            continue;
        }
        let name = std::path::Path::new(path).file_name().unwrap().to_string_lossy();
        let words: usize = segments.iter().map(|s| s.words.as_ref().map_or(0, Vec::len)).sum();
        let media_end = segments.last().map_or(0.0, |s| s.end) + 2.0;
        println!("\n## {name}  ({lang}, {words} words, {:.0} min)", (media_end - segments[0].start) / 60.0);
        println!(
            "{:<10} {:>5} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>6}",
            "setup", "cues", "fast", "spoken", "short", "leftov", "lone", "unbal", "blink", "median"
        );
        for setup in setups() {
            let cfg = config(&lang, &segments, &setup);
            let cues = process_segments_until(&segments, &cfg, media_end);
            // Each subtitle as spoken: from its first word to its last.
            let spoken: Vec<Segment> = cues
                .iter()
                .map(|c| {
                    let words = c.words.as_deref().unwrap_or(&[]);
                    let mut s = c.clone();
                    if let (Some(first), Some(last)) = (words.first(), words.last()) {
                        s.start = first.start;
                        s.end = last.end;
                    }
                    s
                })
                .collect();
            let mut t = measure(&cues, &spoken, &setup, &cfg);
            t.durations.sort_by(f64::total_cmp);
            let median = t.durations.get(t.durations.len() / 2).copied().unwrap_or(0.0);
            println!(
                "{:<10} {:>5} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>7} {:>5.2}s",
                setup.name,
                t.cues,
                pct(t.too_fast, t.cues),
                pct(t.too_fast_spoken, t.cues),
                pct(t.too_short, t.cues),
                pct(t.leftovers, t.cues),
                pct(t.lone_short_sentences, t.cues),
                pct(t.unbalanced, t.two_line),
                pct(t.blink_gaps, t.gaps),
                median,
            );
            if dump && setup.name == "Film & TV" {
                for c in cues.iter().take(40) {
                    println!("    {:>7.2}-{:>7.2} [{}] {}", c.start, c.end, c.speaker_id.as_deref().unwrap_or("-"), c.text.replace('\n', " / "));
                }
            }
            if show_examples {
                for (kind, text) in &t.examples {
                    println!("    [{kind}] {text}");
                }
            }
        }
    }
}
