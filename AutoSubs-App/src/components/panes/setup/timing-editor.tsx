import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Label, PillButton, Stepper } from "@/components/kit";
import type { TimingSettings } from "@/lib/format-presets";
import { useSettingsStore } from "@/stores/settings-store";

/** Limits the inputs allow; the engine rejects values outside its own wider ones. */
const MAX_READING_SPEED = 40;
const MAX_MIN_DURATION = 5;
const MAX_MAX_DURATION = 15;
const MAX_GAP = 0.5;

const SECONDS: Intl.NumberFormatOptions = { maximumFractionDigits: 2 };

/**
 * How long subtitles stay on screen: reading speed, shortest and longest time,
 * and the gap between them. The caption style sets these for the language
 * until the user edits one; Reset Timing goes back to the style's.
 */
export function TimingEditor({ styleTiming }: {
  /** The style's timing for the language; null without a style or before the formatter gives it. */
  styleTiming: TimingSettings | null;
}) {
  const { t } = useTranslation();
  const saved = useSettingsStore(
    useShallow((s) => ({
      readingSpeed: s.readingSpeed,
      minCueDuration: s.minCueDuration,
      maxCueDuration: s.maxCueDuration,
      minCueGap: s.minCueGap,
    })),
  );
  const customTiming = useSettingsStore((s) => s.customTiming);
  const hasStyle = useSettingsStore((s) => s.formatStyle !== "custom");
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const fromStyle = hasStyle && !customTiming;
  const timing = fromStyle && styleTiming ? styleTiming : saved;
  // The first edit starts from the style's timing, so the other values don't jump.
  const commit = (key: keyof TimingSettings, value: number) => {
    if (fromStyle) {
      for (const [k, v] of Object.entries(timing)) updateSetting(k as keyof TimingSettings, v);
    }
    updateSetting(key, value);
    if (hasStyle) updateSetting("customTiming", true);
  };
  const seconds = t("actionBar.timing.secondsUnit");

  const row = (title: string, hint: string, control: React.ReactNode) => (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 space-y-0.5">
        <Label strong className="flex">{title}</Label>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
  const unit = (text: string) => <span className="k-stepper-unit">{text}</span>;
  const steps = {
    decrementLabel: t("actionBar.timing.decrease"),
    incrementLabel: t("actionBar.timing.increase"),
  };

  return (
    <div className="flex flex-col gap-3">
      {row(
        t("actionBar.timing.readingSpeed"),
        t("actionBar.timing.readingSpeedHint"),
        <Stepper
          aria-label={t("actionBar.timing.readingSpeed")}
          value={timing.readingSpeed}
          onValueCommit={(value) => commit("readingSpeed", value)}
          min={0}
          max={MAX_READING_SPEED}
          digits={4}
          end={unit(t("actionBar.timing.cpsUnit"))}
          {...steps}
        />,
      )}
      {row(
        t("actionBar.timing.minDuration"),
        t("actionBar.timing.minDurationHint"),
        <Stepper
          aria-label={t("actionBar.timing.minDuration")}
          value={timing.minCueDuration}
          onValueCommit={(value) => commit("minCueDuration", value)}
          min={0}
          max={Math.min(MAX_MIN_DURATION, timing.maxCueDuration)}
          step={0.1}
          format={SECONDS}
          digits={4}
          end={unit(seconds)}
          {...steps}
        />,
      )}
      {row(
        t("actionBar.timing.maxDuration"),
        t("actionBar.timing.maxDurationHint"),
        <Stepper
          aria-label={t("actionBar.timing.maxDuration")}
          value={timing.maxCueDuration}
          onValueCommit={(value) => commit("maxCueDuration", value)}
          min={Math.max(1, timing.minCueDuration)}
          max={MAX_MAX_DURATION}
          step={0.5}
          format={SECONDS}
          digits={4}
          end={unit(seconds)}
          {...steps}
        />,
      )}
      {row(
        t("actionBar.timing.gap"),
        t("actionBar.timing.gapHint"),
        <Stepper
          aria-label={t("actionBar.timing.gap")}
          value={timing.minCueGap}
          onValueCommit={(value) => commit("minCueGap", value)}
          min={0}
          max={MAX_GAP}
          step={0.01}
          format={SECONDS}
          digits={4}
          end={unit(seconds)}
          {...steps}
        />,
      )}
      <div className="flex justify-end">
        <PillButton
          size="sm"
          variant="ghost"
          disabled={!hasStyle || !customTiming}
          onClick={() => updateSetting("customTiming", false)}
        >
          {t("actionBar.timing.reset")}
        </PillButton>
      </div>
    </div>
  );
}
