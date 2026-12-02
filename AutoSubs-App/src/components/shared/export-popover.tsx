import * as React from "react"
import { Captions, FileJson, FileText, LucideIcon, Palette, Users } from "lucide-react"
import { PillButton, Popover, PopoverContent, PopoverTitle, PopoverTrigger, Tooltip } from "@/components/kit"
import { useTranslation } from "react-i18next"
import type { SubtitleExportFormat } from "@/lib/export-file"

export type ExportFormat = SubtitleExportFormat;

interface ExportFormatConfig {
    format: ExportFormat
    icon: LucideIcon
    titleKey: string
    descriptionKey: string
    ariaLabelKey: string
}

interface ExportPopoverProps {
    onExport?: (format: ExportFormat) => Promise<void>
    hasSubtitles: boolean
    trigger?: React.ReactElement
    triggerTooltip?: string
}

const EXPORT_FORMATS: ExportFormatConfig[] = [
    {
        format: 'srt',
        icon: Captions,
        titleKey: 'importExport.exportFormats.srt.title',
        descriptionKey: 'importExport.exportFormats.srt.description',
        ariaLabelKey: 'importExport.exportAsSrt',
    },
    {
        format: 'srt-speakers',
        icon: Users,
        titleKey: 'importExport.exportFormats.srtSpeakers.title',
        descriptionKey: 'importExport.exportFormats.srtSpeakers.description',
        ariaLabelKey: 'importExport.exportAsSrtSpeakers',
    },
    {
        format: 'srt-colors',
        icon: Palette,
        titleKey: 'importExport.exportFormats.srtColors.title',
        descriptionKey: 'importExport.exportFormats.srtColors.description',
        ariaLabelKey: 'importExport.exportAsSrtColors',
    },
    {
        format: 'txt',
        icon: FileText,
        titleKey: 'importExport.exportFormats.txt.title',
        descriptionKey: 'importExport.exportFormats.txt.description',
        ariaLabelKey: 'importExport.exportAsTxt',
    },
    {
        format: 'json',
        icon: FileJson,
        titleKey: 'importExport.exportFormats.json.title',
        descriptionKey: 'importExport.exportFormats.json.description',
        ariaLabelKey: 'importExport.exportAsJson',
    },
]

export const ExportPopover = React.forwardRef<HTMLButtonElement, ExportPopoverProps>(
    ({ onExport, hasSubtitles, trigger, triggerTooltip }, ref) => {
        const { t } = useTranslation()
        const [isOpen, setIsOpen] = React.useState(false)

        const handleExport = async (format: ExportFormat) => {
            if (!onExport) return;
            setIsOpen(false);
            try {
                await onExport(format);
            } catch (error) {
                console.error("Failed to export file:", error);
            }
        };

        if (!hasSubtitles) {
            return null;
        }

        return (
            <Popover open={isOpen} onOpenChange={setIsOpen}>
                <Tooltip label={triggerTooltip}>
                    <PopoverTrigger
                        render={
                            trigger ?? (
                                <PillButton ref={ref} variant="outline" className="w-full flex items-center justify-center gap-2">
                                    {t("importExport.exportTab")}
                                </PillButton>
                            )
                        }
                    />
                </Tooltip>
                <PopoverContent className="max-h-[var(--available-height)] w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto p-1.5">
                    <PopoverTitle className="sr-only">{t("importExport.exportTab")}</PopoverTitle>
                    <div className="space-y-1">
                        {EXPORT_FORMATS.map(({ format, icon: Icon, titleKey, descriptionKey, ariaLabelKey }) => (
                            <PillButton
                                key={format}
                                variant="ghost"
                                className="h-auto w-full justify-start rounded-xl px-3 py-2 text-left hover:bg-primary/10"
                                onClick={() => handleExport(format)}
                                aria-label={t(ariaLabelKey)}
                                type="button"
                                disabled={!hasSubtitles}
                            >
                                <div className="flex w-full items-center gap-3">
                                    <Icon className="size-4 shrink-0" />
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                        <div className="text-sm font-medium leading-5">{t(titleKey)}</div>
                                        <div className="line-clamp-2 whitespace-normal break-words text-xs font-normal leading-4 text-muted-foreground">
                                            {t(descriptionKey)}
                                        </div>
                                    </div>
                                </div>
                            </PillButton>
                        ))}
                    </div>
                </PopoverContent>
            </Popover>
        )
    }
)
ExportPopover.displayName = "ExportPopover"
