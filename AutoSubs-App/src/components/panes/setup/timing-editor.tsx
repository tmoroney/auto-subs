import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { PillButton, Stepper } from "@/components/kit";
import type { TimingSettings } from "@/lib/format-presets";
import { useSettingsStore } from "@/stores/settings-store";

// Limits the inputs allow; the engine rejects values outside its own wider ones.
const MAX_READING_SPEED = 40;
const MAX_MIN_DURATION = 5;
const MAX_MAX_DURATION = 15;
const MAX_GAP = 0.5;

const SECONDS: Intl.NumberFormatOptions = { maximumFractionDigits: 2 };

// One setting in an open panel: its name, and a hint if the name needs one, on the left; the control on the right.
function EditorRow({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 space-y-0.5">
        {/* Plain text, not mono caps, so settings inside a panel stay quieter than the row that opened it. */}
        <p className="text-[13px] text-foreground">{title}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

// The caption style sets these for the language until the user edits one;
// Reset to Style goes back to the style's.
export function TimingEditor({ styleTiming }: {
  // The style's timing for the language; null without a style or before the formatter gives it.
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
  // An edit copies the style's timing, so wait until the formatter gives it for this language.
  const pending = fromStyle && !styleTiming;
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
    <EditorRow title={title} hint={hint}>{control}</EditorRow>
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
          disabled={pending}
          min={0}
          max={MAX_READING_SPEED}
          digits={4}
          end={unit(t("actionBar.timing.cpsUnit"))}
          size="sm"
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
          disabled={pending}
          min={0}
          max={Math.min(MAX_MIN_DURATION, timing.maxCueDuration)}
          step={0.1}
          format={SECONDS}
          digits={4}
          end={unit(seconds)}
          size="sm"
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
          disabled={pending}
          min={Math.max(1, timing.minCueDuration)}
          max={MAX_MAX_DURATION}
          step={0.5}
          format={SECONDS}
          digits={4}
          end={unit(seconds)}
          size="sm"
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
          disabled={pending}
          min={0}
          max={MAX_GAP}
          step={0.01}
          format={SECONDS}
          digits={4}
          end={unit(seconds)}
          size="sm"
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
          {t("format.style.reset")}
        </PillButton>
      </div>
    </div>
  );
}
