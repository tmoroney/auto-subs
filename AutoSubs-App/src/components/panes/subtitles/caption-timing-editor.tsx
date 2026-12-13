import { useState } from "react"
import { Clock, Minus, Plus } from "lucide-react"
import { useTranslation } from "react-i18next"
import { FieldLabel, IconButton, Input, PillButton, Popover, PopoverContent, PopoverTrigger } from "@/components/kit"
import { formatEditableTime, parseEditableTime, type RetimeError } from "@/lib/caption-timing"

interface CaptionTimingEditorProps {
    start: number;
    end: number;
    /** Apply the new times, or return why they were rejected. */
    onSave: (start: number, end: number) => RetimeError | null;
    onOpenChange?: (open: boolean) => void;
    className?: string;
}

/** Arrow keys and the step buttons move a time by this much; Shift for whole seconds, Alt for hundredths. */
const STEP = 0.1;

const stepFor = (e: { shiftKey: boolean; altKey: boolean }) => (e.shiftKey ? 1 : e.altKey ? 0.01 : STEP);

interface TimeFieldProps {
    id: string;
    label: string;
    value: string;
    withHours: boolean;
    onChange: (value: string) => void;
    onSubmit: () => void;
}

/**
 * A time typed as MM:SS.mmm. Only digits and separators get in, the arrow
 * keys and step buttons nudge it, and leaving the field tidies its format.
 */
function TimeField({ id, label, value, withHours, onChange, onSubmit }: TimeFieldProps) {
    const { t } = useTranslation();
    const seconds = parseEditableTime(value);
    const nudge = (delta: number) => {
        if (seconds === null) return;
        onChange(formatEditableTime(Math.max(0, seconds + delta), withHours));
    };

    return (
        <>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <Input
                id={id}
                value={value}
                inputMode="decimal"
                maxLength={12}
                aria-invalid={seconds === null}
                className="min-w-0 font-mono tabular-nums"
                onChange={(e) => onChange(e.target.value.replace(/[^\d:.,]/g, ""))}
                onBlur={() => {
                    if (seconds !== null) onChange(formatEditableTime(seconds, withHours));
                }}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        onSubmit();
                    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                        e.preventDefault();
                        nudge((e.key === "ArrowUp" ? 1 : -1) * stepFor(e));
                    }
                }}
                end={
                    <span className="flex shrink-0">
                        <IconButton size="xs" variant="bare" label={t("subtitles.timing.earlier")} onClick={(e) => nudge(-stepFor(e))}>
                            <Minus className="size-3.5" />
                        </IconButton>
                        <IconButton size="xs" variant="bare" label={t("subtitles.timing.later")} onClick={(e) => nudge(stepFor(e))}>
                            <Plus className="size-3.5" />
                        </IconButton>
                    </span>
                }
            />
        </>
    );
}

export function CaptionTimingEditor({ start, end, onSave, onOpenChange, className = "" }: CaptionTimingEditorProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [startText, setStartText] = useState("");
    const [endText, setEndText] = useState("");
    const [error, setError] = useState<RetimeError | null>(null);
    // Hours only show for captions an hour or more in, so the usual time fits.
    const withHours = Math.max(Number(start), Number(end)) >= 3600;

    const handleOpenChange = (next: boolean) => {
        if (next) {
            setStartText(formatEditableTime(start, withHours));
            setEndText(formatEditableTime(end, withHours));
            setError(null);
        }
        setOpen(next);
        onOpenChange?.(next);
    };

    const nextStart = parseEditableTime(startText);
    const nextEnd = parseEditableTime(endText);
    const duration = nextStart !== null && nextEnd !== null ? nextEnd - nextStart : null;

    const save = () => {
        const unchanged = nextStart !== null && nextEnd !== null &&
            Math.abs(nextStart - Number(start)) < 0.0005 && Math.abs(nextEnd - Number(end)) < 0.0005;
        const result = nextStart === null || nextEnd === null ? "invalid" : unchanged ? null : onSave(nextStart, nextEnd);
        if (result) {
            setError(result);
            return;
        }
        handleOpenChange(false);
    };

    const edit = (setter: (value: string) => void) => (value: string) => {
        setter(value);
        setError(null);
    };

    return (
        <Popover open={open} onOpenChange={handleOpenChange}>
            <PopoverTrigger
                render={
                <IconButton size="xs"
                    variant="bare"
                    label={t("subtitles.timing.edit")}
                    className={className}
                    onClick={(e) => e.stopPropagation()}
                >
                    <Clock className="size-3.5" />
                </IconButton>
                }
            />
            <PopoverContent
                align="end"
                // In the page body, not inside the subtitle row it belongs to.
                container={document.body}
                className="w-80 p-4"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                    // The popover closes itself; keep Escape from also closing the panel.
                    if (e.key === "Escape") e.stopPropagation();
                }}
            >
                <div className="grid gap-3">
                    <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
                        <TimeField
                            id="caption-timing-start"
                            label={t("subtitles.timing.start")}
                            value={startText}
                            withHours={withHours}
                            onChange={edit(setStartText)}
                            onSubmit={save}
                        />
                        <TimeField
                            id="caption-timing-end"
                            label={t("subtitles.timing.end")}
                            value={endText}
                            withHours={withHours}
                            onChange={edit(setEndText)}
                            onSubmit={save}
                        />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                        {error ? (
                            <p role="alert" className="min-w-0 text-xs text-destructive">{t(`subtitles.timing.errors.${error}`)}</p>
                        ) : (
                            <p className="min-w-0 text-xs text-muted-foreground">
                                {t("subtitles.timing.duration")}{" "}
                                <span className="font-mono tabular-nums text-foreground">
                                    {duration === null ? "-" : `${duration.toFixed(3)}s`}
                                </span>
                            </p>
                        )}
                        <div className="flex shrink-0 gap-2">
                            <PillButton variant="outline" size="sm" onClick={() => handleOpenChange(false)}>
                                {t("common.cancel")}
                            </PillButton>
                            <PillButton variant="action" size="sm" onClick={save}>
                                {t("common.apply")}
                            </PillButton>
                        </div>
                    </div>
                </div>
            </PopoverContent>
        </Popover>
    );
}
