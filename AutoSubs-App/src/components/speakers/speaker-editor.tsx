import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label, Segmented, Select } from "@/components/kit";
import { cn } from "@/lib/utils";
import type { Speaker, Track } from "@/types";

const SPEAKER_COLORS = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#06b6d4", "#3b82f6", "#8b5cf6", "#ec4899"];
const STYLES: Speaker["style"][] = ["None", "Fill", "Outline"];

/**
 * One speaker's name, caption colour and (with an editor connected) the track
 * their captions go to. Laid out to sit inside a row that has opened in place.
 */
export function SpeakerEditor({
  speaker,
  onChange,
  tracks,
}: {
  speaker: Speaker;
  onChange: (speaker: Speaker) => void;
  /** Offered only when there is a timeline to send to. */
  tracks?: Track[];
}) {
  const { t } = useTranslation();
  const style = speaker.style || "None";
  const color = speaker.color || "#000000";
  const styleLabel: Record<Speaker["style"], string> = {
    None: t("speakerEditor.colors.none"),
    Fill: t("speakerEditor.colors.fill"),
    Outline: t("speakerEditor.colors.outline"),
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label>{t("speakerEditor.name")}</Label>
        <Input
          value={speaker.name}
          onChange={(e) => onChange({ ...speaker, name: e.target.value })}
          placeholder={t("speakerEditor.namePlaceholder")}
          aria-label={t("speakerEditor.name")}
          className="h-8 rounded-full bg-background px-3 text-[13px]"
        />
      </div>

      <div className="flex flex-col gap-2">
        <Label>{t("speakerEditor.style")}</Label>
        <Segmented<Speaker["style"]>
          aria-label={t("speakerEditor.style")}
          value={style}
          onValueChange={(value) => onChange({ ...speaker, style: value })}
          options={STYLES.map((value) => ({ value, label: styleLabel[value] }))}
        />
        {style !== "None" && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {SPEAKER_COLORS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-label={preset}
                aria-pressed={color === preset}
                className="flex size-6 items-center justify-center rounded-full ring-offset-2 ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--signal))] aria-pressed:ring-2 aria-pressed:ring-foreground/70"
                style={{ backgroundColor: preset }}
                onClick={() => onChange({ ...speaker, color: preset })}
              >
                {color === preset && <Check className="size-3.5 text-white drop-shadow" />}
              </button>
            ))}
            {/* Any other colour, e.g. a brand colour. */}
            <label
              className="relative flex size-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-muted-foreground/50 text-xs text-muted-foreground"
              title={color}
            >
              <span aria-hidden>+</span>
              <input
                type="color"
                value={color}
                onChange={(e) => onChange({ ...speaker, color: e.target.value })}
                className="absolute inset-0 cursor-pointer opacity-0"
                aria-label={t("speakerEditor.customColor")}
              />
            </label>
          </div>
        )}
      </div>

      {tracks && tracks.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <Label>{t("speakerEditor.outputTrack")}</Label>
          <Select
            aria-label={t("speakerEditor.outputTrack")}
            value={speaker.track || null}
            onValueChange={(value) => value && onChange({ ...speaker, track: value })}
            options={tracks.map((track) => ({ value: track.value, label: track.label }))}
          />
        </div>
      )}
    </div>
  );
}

/** A speaker's colour as a small swatch: filled, outlined, or hollow. */
export function SpeakerSwatch({ speaker, className }: { speaker?: Speaker; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("size-2.5 shrink-0 rounded-full border", className)}
      style={{
        backgroundColor: !speaker || speaker.style === "None" ? "transparent" : speaker.color,
        borderColor: speaker?.color || "currentColor",
      }}
    />
  );
}
