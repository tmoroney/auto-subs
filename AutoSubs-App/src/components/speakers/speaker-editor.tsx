import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs text-muted-foreground">{t("speakerEditor.name")}</Label>
        <Input
          value={speaker.name}
          onChange={(e) => onChange({ ...speaker, name: e.target.value })}
          placeholder={t("speakerEditor.namePlaceholder")}
          className="h-8 bg-background text-sm"
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label className="text-xs text-muted-foreground">{t("speakerEditor.style")}</Label>
        <div role="radiogroup" className="flex rounded-lg bg-background p-0.5">
          {STYLES.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={style === value}
              onClick={() => onChange({ ...speaker, style: value })}
              className={cn(
                "h-7 flex-1 rounded-md text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                style === value ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {styleLabel[value]}
            </button>
          ))}
        </div>
        {style !== "None" && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {SPEAKER_COLORS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-label={preset}
                aria-pressed={color === preset}
                className="flex size-6 items-center justify-center rounded-full ring-offset-2 ring-offset-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-foreground"
                style={{ backgroundColor: preset }}
                onClick={() => onChange({ ...speaker, color: preset })}
              >
                {color === preset && <Check className="size-3.5 text-white drop-shadow" />}
              </button>
            ))}
            {/* Any other colour, e.g. a brand colour. */}
            <label
              className="relative flex size-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border bg-background text-[10px] text-muted-foreground"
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
          <Label className="text-xs text-muted-foreground">{t("speakerEditor.outputTrack")}</Label>
          <Select
            value={speaker.track || ""}
            onValueChange={(value) => onChange({ ...speaker, track: value })}
          >
            <SelectTrigger className="h-8 w-auto min-w-[7.5rem] bg-background text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {tracks.map((track) => (
                <SelectItem key={track.value} value={track.value}>
                  {track.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
