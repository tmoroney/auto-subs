import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { TickSlider as Slider } from "@/components/kit";
import { useSettingsStore } from "@/stores/settings-store";
import { SORTFORMER_MAX_SPEAKERS } from "@/lib/models";
import { useTranslation } from "react-i18next";

/**
 * How speakers are labelled: how many to expect and which model to use. The
 * on/off switch sits on the Speaker labels row that opens this.
 */
export function SpeakerSelector() {
  const { t } = useTranslation();
  const enableDiarize = useSettingsStore((s) => s.enableDiarize);
  const maxSpeakers = useSettingsStore((s) => s.maxSpeakers);
  const diarizeBackend = useSettingsStore((s) => s.diarizeBackend);
  const updateSetting = useSettingsStore((s) => s.updateSetting);

  // The default model can't label more speakers than this, so the lighter
  // one always runs above it.
  const liteForced = (maxSpeakers ?? 0) > SORTFORMER_MAX_SPEAKERS;

  // 0 = Auto, then 2-10 speakers (skips 1)
  const speakerValues = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  // Find the slider index for a given speaker count, clamping legacy values
  // (e.g. maxSpeakers: 1 persisted before 1 was removed from the list).
  function sliderIndexFor(value: number): number {
    const idx = speakerValues.indexOf(value);
    if (idx !== -1) return idx;
    // Clamp to nearest valid value
    let closest = 0;
    let minDist = Infinity;
    for (let i = 0; i < speakerValues.length; i++) {
      const dist = Math.abs(speakerValues[i] - value);
      if (dist < minDist) {
        minDist = dist;
        closest = i;
      }
    }
    return closest;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-sm">{t("actionBar.speakers.countTitle")}</Label>
          <span className="text-sm font-medium text-primary">
            {maxSpeakers === null ? t("actionBar.common.auto") : maxSpeakers}
          </span>
        </div>
        <Slider
          value={sliderIndexFor(maxSpeakers ?? 0)}
          aria-label={t("actionBar.speakers.countTitle")}
          onValueChange={(index) => {
            // Choosing a count plainly means the user wants speakers labelled.
            if (!enableDiarize) updateSetting("enableDiarize", true);
            updateSetting("maxSpeakers", speakerValues[index] === 0 ? null : speakerValues[index]);
          }}
          min={0}
          max={speakerValues.length - 1}
          step={1}
        />
        <div className="flex justify-between text-xs text-muted-foreground">
          <span>{t("actionBar.common.auto")}</span>
          <span>10</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <Label className="text-sm">{t("actionBar.speakers.liteTitle")}</Label>
          <p className="text-xs text-muted-foreground">
            {liteForced
              ? t("actionBar.speakers.liteForced")
              : t("actionBar.speakers.liteDescription")}
          </p>
        </div>
        <Switch
          checked={liteForced || diarizeBackend === "pyannote"}
          disabled={!enableDiarize || liteForced}
          aria-label={t("actionBar.speakers.liteTitle")}
          onCheckedChange={(checked: boolean) =>
            updateSetting("diarizeBackend", checked ? "pyannote" : "sortformer")
          }
        />
      </div>
    </div>
  );
}
