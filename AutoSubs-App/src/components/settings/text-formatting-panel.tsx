import * as React from "react"
import { Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog"
import { useShallow } from "zustand/react/shallow"
import { useSettingsStore } from "@/stores/settings-store"
import { useTranslation } from "react-i18next"
import { getActiveCensorWords } from "@/censor/merge"
import { getDensityCharLimits } from "@/api/formatting-api"
import { CensorEditor } from "@/components/format/censor-editor"

type DensityLimits = { less: number; standard: number; more: number }

// Latin-profile fallback shown until the backend command resolves real values.
const DEFAULT_LIMITS: DensityLimits = { less: 27, standard: 38, more: 49 }

interface TextFormattingPanelProps {
    /** Show Cancel / Apply buttons at the bottom */
    showActions?: boolean
    onCancel?: () => void
    onApply?: () => void
    applyDisabled?: boolean
}

export function TextFormattingPanel({
    showActions = false,
    onCancel,
    onApply,
    applyDisabled = false,
}: TextFormattingPanelProps) {
    const { t } = useTranslation()
    const {
        textDensity,
        customMaxCharsPerLine,
        customMaxWordsPerLine,
        customDensityUnit,
        maxLinesPerSubtitle,
        textCase,
        removePunctuation,
        enableCensor,
        activeCensorLists,
        censoredWords,
        language,
        targetLanguage,
        translate,
    } = useSettingsStore(
        useShallow((s) => ({
            textDensity: s.textDensity,
            customMaxCharsPerLine: s.customMaxCharsPerLine,
            customMaxWordsPerLine: s.customMaxWordsPerLine,
            customDensityUnit: s.customDensityUnit,
            maxLinesPerSubtitle: s.maxLinesPerSubtitle,
            textCase: s.textCase,
            removePunctuation: s.removePunctuation,
            enableCensor: s.enableCensor,
            activeCensorLists: s.activeCensorLists,
            censoredWords: s.censoredWords,
            language: s.language,
            targetLanguage: s.targetLanguage,
            translate: s.translate,
        })),
    )
    const updateSetting = useSettingsStore((s) => s.updateSetting)
    const [openCensorDialog, setOpenCensorDialog] = React.useState(false)
    const [limits, setLimits] = React.useState<DensityLimits>(DEFAULT_LIMITS)
    const outputLanguage = translate ? targetLanguage : language

    React.useEffect(() => {
        let cancelled = false
        getDensityCharLimits(outputLanguage)
            .then((l) => {
                if (!cancelled) setLimits(l)
            })
            .catch(() => {
                // Keep the previous values on error.
            })
        return () => {
            cancelled = true
        }
    }, [outputLanguage])

    const densityOption = (value: "single" | "less" | "standard" | "more" | "custom") => (
        <>
            {t(`actionBar.format.textDensity.${value}`)}
            {value !== "single" && value !== "custom" && (
                <span className="ml-2 font-normal text-muted-foreground/60">
                    {t("actionBar.density.charsShort", { count: limits[value] })}
                </span>
            )}
        </>
    )

    // Derive the active censor word count from the subscribed fields so it
    // stays reactive without a non-reactive getState() call during render.
    const censorWordCount = React.useMemo(
        () => getActiveCensorWords({ enableCensor, censoredWords, activeCensorLists }).length,
        [enableCensor, censoredWords, activeCensorLists],
    )

    return (
        <div>
            <div className="p-4 space-y-2">
                {/* Text Density */}
                <div className="flex items-center justify-between">
                        <div>
                            <Label className="text-sm font-medium">{t("actionBar.format.textDensityTitle")}</Label>
                            <p className="text-xs text-muted-foreground">{t("actionBar.format.textDensityDescription")}</p>
                        </div>
                        <Select
                            value={textDensity}
                            onValueChange={(value) => updateSetting("textDensity", value as "less" | "standard" | "more" | "single" | "custom")}
                        >
                            <SelectTrigger className="w-32">
                                <SelectValue>{t(`actionBar.format.textDensity.${textDensity}`)}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="single">{densityOption("single")}</SelectItem>
                                <SelectItem value="less">{densityOption("less")}</SelectItem>
                                <SelectItem value="standard">{densityOption("standard")}</SelectItem>
                                <SelectItem value="more">{densityOption("more")}</SelectItem>
                                <SelectItem value="custom">{densityOption("custom")}</SelectItem>
                            </SelectContent>
                        </Select>
                </div>

                {/* Custom line limit (only shown when custom density is selected) */}
                {textDensity === "custom" && (
                    <div className="flex items-center gap-2">
                            <Select
                                value={customDensityUnit}
                                onValueChange={(value) => updateSetting("customDensityUnit", value as "chars" | "words")}
                            >
                                <SelectTrigger className="flex-1">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="chars">{t("actionBar.density.characters")}</SelectItem>
                                    <SelectItem value="words">{t("actionBar.density.words")}</SelectItem>
                                </SelectContent>
                            </Select>
                            <Input
                                type="number"
                                min="1"
                                max={customDensityUnit === "words" ? "20" : "100"}
                                step="1"
                                value={customDensityUnit === "words" ? customMaxWordsPerLine : customMaxCharsPerLine}
                                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                                    const n = Math.max(1, Math.floor(Number(e.target.value) || 0));
                                    updateSetting(
                                        customDensityUnit === "words" ? "customMaxWordsPerLine" : "customMaxCharsPerLine",
                                        n,
                                    );
                                }}
                                className="w-24"
                            />
                    </div>
                )}

                {/* Line Count */}
                <div className="flex items-center justify-between">
                    <div>
                        <Label className="text-sm font-medium">{t("actionBar.format.lineCountTitle")}</Label>
                        <p className="text-xs text-muted-foreground">{t("actionBar.format.lineCountDescription")}</p>
                    </div>
                    <Input
                        type="number"
                        min="1"
                        step="1"
                        value={maxLinesPerSubtitle}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                            const n = Math.max(1, Math.floor(Number(e.target.value) || 0));
                            updateSetting("maxLinesPerSubtitle", n);
                        }}
                        className="w-20"
                    />
                </div>

                {/* Text Case */}
                <div className="flex items-center justify-between">
                    <div>
                        <Label className="text-sm font-medium">{t("actionBar.format.textCaseTitle")}</Label>
                        <p className="text-xs text-muted-foreground">{t("actionBar.format.textCaseDescription")}</p>
                    </div>
                    <Select
                        value={textCase}
                        onValueChange={(val) => updateSetting("textCase", val as "none" | "uppercase" | "lowercase" | "titlecase")}
                    >
                        <SelectTrigger className="w-32">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent align="end">
                            <SelectItem value="none">{t("actionBar.format.textCase.normal")}</SelectItem>
                            <SelectItem value="lowercase">{t("actionBar.format.textCase.lowercase")}</SelectItem>
                            <SelectItem value="uppercase">{t("actionBar.format.textCase.uppercase")}</SelectItem>
                            <SelectItem value="titlecase">{t("actionBar.format.textCase.titleCase")}</SelectItem>
                        </SelectContent>
                    </Select>
                </div>

                {/* Remove Punctuation */}
                <div className="flex items-center justify-between">
                    <div>
                        <Label className="text-sm font-medium">{t("actionBar.format.removePunctuationTitle")}</Label>
                        <p className="text-xs text-muted-foreground">{t("actionBar.format.removePunctuationDescription")}</p>
                    </div>
                    <Switch
                        checked={removePunctuation}
                        onCheckedChange={(checked: boolean) => updateSetting("removePunctuation", checked)}
                    />
                </div>

                {/* Censor */}
                <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                        <Label className="text-sm font-medium">{t("actionBar.censor.title")}</Label>
                        <p className="text-xs text-muted-foreground">
                            {t("actionBar.censor.wordCount", { count: censorWordCount })}
                            {!enableCensor ? ` · ${t("actionBar.common.off")}` : ""}
                        </p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Dialog open={openCensorDialog} onOpenChange={setOpenCensorDialog}>
                            <DialogTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-8"
                                >
                                    <Settings2 className="size-4" />
                                </Button>
                            </DialogTrigger>
                            <DialogContent className="sm:max-w-[520px]">
                                <DialogHeader>
                                    <DialogTitle>{t("actionBar.censor.dialogTitle")}</DialogTitle>
                                    <DialogDescription>
                                        {t("actionBar.censor.dialogDescription")}
                                    </DialogDescription>
                                </DialogHeader>

                                <CensorEditor />
                                <DialogFooter>
                                    <DialogClose asChild>
                                        <Button variant="outline">{t("common.done")}</Button>
                                    </DialogClose>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>
                        <Switch
                            checked={enableCensor}
                            onCheckedChange={(checked: boolean) => updateSetting("enableCensor", checked)}
                        />
                    </div>
                </div>
            </div>

            {/* Cancel / Apply actions */}
            {showActions && (
                <div className="flex items-center justify-end gap-2 border-t p-2.5 bg-muted/30">
                    <Button variant="outline" onClick={onCancel}>{t("common.cancel")}</Button>
                    <Button onClick={onApply} disabled={applyDisabled}>{t("common.apply")}</Button>
                </div>
            )}
        </div>
    )
}
