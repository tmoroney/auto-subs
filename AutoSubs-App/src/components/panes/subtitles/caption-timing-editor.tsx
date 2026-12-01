import { useState } from "react"
import { Clock } from "lucide-react"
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

export function CaptionTimingEditor({ start, end, onSave, onOpenChange, className = "" }: CaptionTimingEditorProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [startText, setStartText] = useState("");
    const [endText, setEndText] = useState("");
    const [error, setError] = useState<RetimeError | null>(null);

    const handleOpenChange = (next: boolean) => {
        if (next) {
            setStartText(formatEditableTime(start));
            setEndText(formatEditableTime(end));
            setError(null);
        }
        setOpen(next);
        onOpenChange?.(next);
    };

    const save = () => {
        const nextStart = parseEditableTime(startText);
        const nextEnd = parseEditableTime(endText);
        const unchanged = nextStart !== null && nextEnd !== null &&
            Math.abs(nextStart - Number(start)) < 0.0005 && Math.abs(nextEnd - Number(end)) < 0.0005;
        const result = nextStart === null || nextEnd === null ? "invalid" : unchanged ? null : onSave(nextStart, nextEnd);
        if (result) {
            setError(result);
            return;
        }
        handleOpenChange(false);
    };

    const field = (id: string, label: string, value: string, onChange: (value: string) => void) => (
        <div className="grid gap-1.5">
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <Input
                id={id}
                value={value}
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                className="font-mono text-xs"
                aria-invalid={error !== null}
                onChange={(e) => {
                    onChange(e.target.value);
                    setError(null);
                }}
                onKeyDown={(e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        save();
                    }
                }}
            />
        </div>
    );

    return (
        <Popover open={open} onOpenChange={handleOpenChange}>
            <PopoverTrigger
                render={
                <IconButton size="xs"
                    variant="bare"
                    label={t("subtitles.timing.edit")}
                    className={`text-muted-foreground hover:text-primary ${className}`}
                    onClick={(e) => e.stopPropagation()}
                >
                    <Clock className="size-3.5" />
                </IconButton>
                }
            />
            <PopoverContent
                align="start"
                className="w-64 p-4"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                    // The popover closes itself; keep Escape from also closing the panel.
                    if (e.key === "Escape") e.stopPropagation();
                }}
            >
                <div className="grid gap-3">
                    <div className="grid grid-cols-2 gap-2">
                        {field("caption-timing-start", t("subtitles.timing.start"), startText, setStartText)}
                        {field("caption-timing-end", t("subtitles.timing.end"), endText, setEndText)}
                    </div>
                    {error ? (
                        <p role="alert" className="text-xs text-destructive">{t(`subtitles.timing.errors.${error}`)}</p>
                    ) : null}
                    <div className="flex justify-end gap-2">
                        <PillButton variant="outline" size="sm" onClick={() => handleOpenChange(false)}>
                            {t("common.cancel")}
                        </PillButton>
                        <PillButton variant="action" size="sm" onClick={save}>
                            {t("common.apply")}
                        </PillButton>
                    </div>
                </div>
            </PopoverContent>
        </Popover>
    );
}
