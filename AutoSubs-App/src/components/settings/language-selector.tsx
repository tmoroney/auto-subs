import * as React from "react"
import { Globe, Languages, Check, Cpu, Cloud } from "lucide-react"
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList, PillButton, Switch } from "@/components/kit"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { useSettingsStore } from "@/stores/settings-store"
import { languages, translateLanguages, getTranslationMethod } from "@/lib/languages"
import { models, modelSupportsLanguage, withImportedModels } from "@/lib/models"
import { cn } from "@/lib/utils"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/animated-tabs"
import { useTranslation } from "react-i18next"

export function LanguageSelector() {
    const { t } = useTranslation()
    const model = useSettingsStore((s) => s.model)
    const importedModels = useSettingsStore((s) => s.importedModels)
    const language = useSettingsStore((s) => s.language)
    const targetLanguage = useSettingsStore((s) => s.targetLanguage)
    const translate = useSettingsStore((s) => s.translate)
    const updateSetting = useSettingsStore((s) => s.updateSetting)
    const [languageTab, setLanguageTab] = React.useState<'source' | 'translate'>('source')
    const currentModel = withImportedModels(importedModels)[model]
    // Omni-ASR handles 1600+ languages beyond the source list, so an unlisted
    // language is a cue to fall back to it in auto-detect mode.
    const omniAsrIndex = React.useMemo(
        () => models.findIndex((m) => m.value === "omni-asr-1b-ctc"),
        []
    )
    const sourceInputRef = React.useRef<HTMLInputElement>(null)
    const translateInputRef = React.useRef<HTMLInputElement>(null)

    React.useEffect(() => {
        const timer = setTimeout(() => {
            const input = languageTab === 'source' ? sourceInputRef.current : translateInputRef.current
            if (input) {
                input.focus()
                input.select()
            }
        }, 50)
        return () => clearTimeout(timer)
    }, [languageTab])

    return (
        <TooltipProvider>
            <Tabs value={languageTab} onValueChange={(value) => setLanguageTab(value as 'source' | 'translate')}>
            <TabsContent value="source" className="mt-0 border-b">
                <Command
                    className="max-h-[240px] rounded-b-none"
                    onAction={(value) => updateSetting("language", value)}
                >
                    <CommandInput ref={sourceInputRef} placeholder={t("actionBar.language.searchSourcePlaceholder")} />
                    <CommandEmpty className="p-0">
                        <div className="px-4 py-3 text-center">
                            <p className="text-sm text-muted-foreground">
                                {t("actionBar.language.noLanguageFound")}
                            </p>
                            {omniAsrIndex !== -1 && (
                                <>
                                    <p className="mt-1 text-xs text-muted-foreground">
                                        {t("actionBar.language.notListedHint")}
                                    </p>
                                    <PillButton
                                        variant="outline"
                                        size="sm"
                                        className="mt-2"
                                        onClick={() => {
                                            updateSetting("language", "auto")
                                            updateSetting("model", omniAsrIndex)
                                        }}
                                    >
                                        {t("actionBar.language.useOmniAsr")}
                                    </PillButton>
                                </>
                            )}
                        </div>
                    </CommandEmpty>
                    <CommandList>
                        {languages.map((lang) => {
                            const supported = currentModel
                                ? modelSupportsLanguage(currentModel, lang.value)
                                : true
                            // Disable selecting the translation target as the
                            // source language — translating a language to itself
                            // is a no-op and almost always a mistake.
                            const isTargetLang = translate && lang.value === targetLanguage
                            return (
                                <CommandItem
                                    value={lang.value}
                                    label={lang.label}
                                    key={lang.value}
                                    disabled={isTargetLang}
                                    className={cn(
                                        !supported && "opacity-40 pointer-events-auto"
                                    )}
                                >
                                    <Check
                                        className={cn(
                                            "mr-2 size-4",
                                            lang.value === language
                                                ? "opacity-100"
                                                : "opacity-0"
                                        )}
                                    />
                                    {lang.label}
                                </CommandItem>
                            )
                        })}
                    </CommandList>
                </Command>
            </TabsContent>

            <TabsContent value="translate" className="mt-0 border-b">
                <Command
                    className="max-h-[240px] rounded-b-none"
                    onAction={(value) => {
                        updateSetting("targetLanguage", value)
                        if (!translate) updateSetting("translate", true)
                    }}
                >
                    <CommandInput
                        ref={translateInputRef}
                        placeholder={t("actionBar.language.searchTargetPlaceholder")}
                        className="pr-2"
                        endControl={
                            <Switch
                                aria-label={t("actionBar.language.translate")}
                                checked={translate}
                                onCheckedChange={(checked) => updateSetting("translate", checked)}
                            />
                        }
                    />
                    <CommandEmpty>{t("actionBar.language.noLanguageFound")}</CommandEmpty>
                    <CommandList>
                        {translateLanguages.map((lang) => {
                            const method = currentModel
                                ? getTranslationMethod(currentModel.engine, language, lang.value)
                                : "google"
                            // Disable selecting the source language as the
                            // translation target — translating a language
                            // to itself is a no-op and almost always a mistake.
                            const isSourceLang = lang.value === language
                            return (
                            <CommandItem
                                value={lang.value}
                                label={lang.label}
                                key={lang.value}
                                disabled={isSourceLang}
                            >
                                <Check
                                    className={cn(
                                        "mr-2 size-4",
                                        lang.value === targetLanguage
                                            ? "opacity-100"
                                            : "opacity-0"
                                    )}
                                />
                                {lang.label}
                                {method === "native" ? (
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <div className="ml-auto mr-2" onPointerDown={(e) => e.stopPropagation()}>
                                                <Cpu
                                                    className="size-3.5 text-muted-foreground"
                                                    aria-label={t("actionBar.language.nativeTranslation")}
                                                />
                                            </div>
                                        </TooltipTrigger>
                                        <TooltipContent>
                                            <p>Model translation</p>
                                        </TooltipContent>
                                    </Tooltip>
                                ) : (
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <div className="ml-auto mr-2" onPointerDown={(e) => e.stopPropagation()}>
                                                <Cloud
                                                    className="size-3.5 text-muted-foreground"
                                                    aria-label={t("actionBar.language.googleTranslation")}
                                                />
                                            </div>
                                        </TooltipTrigger>
                                        <TooltipContent>
                                            <p>Google Translate</p>
                                        </TooltipContent>
                                    </Tooltip>
                                )}
                            </CommandItem>
                            )
                        })}
                    </CommandList>
                </Command>
            </TabsContent>
            <TabsList className="h-auto mx-2 mb-2 w-auto flex">
                <TabsTrigger value="source" className="flex-1 gap-1.5 text-xs py-1.5">
                    <Globe className="size-3.5" />
                    {t("actionBar.language.source")}
                </TabsTrigger>
                <TabsTrigger value="translate" className="flex-1 gap-1.5 text-xs py-1.5">
                    <Languages className="size-3.5" />
                    {t("actionBar.language.translate")}
                    {translate && (
                        <span className="ml-0.5 size-1.5 rounded-full bg-primary" />
                    )}
                </TabsTrigger>
            </TabsList>
        </Tabs>
        </TooltipProvider>
    )
}