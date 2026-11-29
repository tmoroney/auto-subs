import { HardDrive, MemoryStick, Lightbulb, Feather, FileDown, Trash2 } from "lucide-react"
import { CircleCheckIcon } from "@/components/ui/icons/circle-check"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { Badge } from "@/components/ui/badge"
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from "@/components/ui/command"
import { useTranslation } from "react-i18next"
import { Model } from "@/types"
import { modelLabel, modelSupportsLanguage, sortedModelsForLanguage, type ModelSort } from "@/lib/models"
import { fileNameOf } from "@/lib/imported-models"
import { ImportModelDialog, pickWhisperModelFile, type PendingImport } from "@/components/settings/import-model-dialog"
import { cn } from "@/lib/utils"
import * as React from "react"

/** Tick-only cached marker; the label lives in the tooltip to keep the row quiet. */
function ModelCachedBadge({ isDownloaded }: { isDownloaded: boolean }) {
  const { t } = useTranslation()
  if (!isDownloaded) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <CircleCheckIcon className="text-green-600 dark:text-green-400" size={13} />
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <p>{t("modelStatus.cached")}</p>
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * Tags sit inline with the model name, so they are sized to the 12px name text
 * rather than the Badge default (text-xs + py-0.5), which is 20px tall and
 * stretches the row.
 */
const TAG_CLASS = "h-[15px] rounded px-1 py-0 text-[10px] font-medium leading-none whitespace-nowrap"

/**
 * One rating on a 1-5 scale, drawn as filled segments. Two of these stacked
 * (accuracy and speed) replace the old single "balance" meter: that one
 * collapsed both into a derived position, which couldn't answer either of the
 * questions users actually have — is this model good, and will it be slow.
 */
function RatingMeter({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center gap-1.5 h-[12px]">
      <span className="text-[11px] leading-none text-muted-foreground w-[50px]">{label}</span>
      <span className="flex gap-[2px]" role="img" aria-label={`${label} ${value}/5`}>
        {[1, 2, 3, 4, 5].map((segment) => {
          // Ratings move in half steps, so a segment can be partly filled.
          const fill = Math.max(0, Math.min(1, value - (segment - 1)))
          return (
            <span key={segment} className="h-[5px] w-[9px] rounded-[1px] bg-muted-foreground/25 overflow-hidden">
              {fill > 0 && <span className="block h-full bg-primary" style={{ width: `${fill * 100}%` }} />}
            </span>
          )
        })}
      </span>
    </div>
  )
}

/** Human-readable RAM figure. Values are whole MB from the manifest. */
function formatRam(ramMb: number): string {
  return ramMb >= 1024 ? `${Math.round((ramMb / 1024) * 10) / 10}GB` : `${ramMb}MB`
}

const SORTS: ModelSort[] = ["recommended", "accuracy", "speed"]

interface ModelListProps {
  modelsState: Model[]
  selectedModelIndex: number
  selectedLanguage: string
  onSelectModel: (modelIndex: number) => void
  /** Delete a downloaded model's files; it downloads again when next used. */
  onDeleteModel: (model: Model) => void
  /** Forget an imported model; its file stays where it is. */
  onRemoveImported: (model: Model) => void
  downloadingModel: string | null
  downloadProgress: number
  isSmallScreen: boolean
}

/**
 * Every model, to choose, import or remove, filling the page it is on. The
 * list stays put while a model is removed; choosing one is the caller's cue
 * to move on.
 */
export function ModelList({
  modelsState,
  selectedModelIndex,
  selectedLanguage,
  onSelectModel,
  onDeleteModel,
  onRemoveImported,
  downloadingModel,
  downloadProgress,
  isSmallScreen,
}: ModelListProps) {
  const { t } = useTranslation()
  const [searchQuery, setSearchQuery] = React.useState("")
  const [activeSort, setActiveSort] = React.useState<ModelSort>('recommended')
  const [pendingImport, setPendingImport] = React.useState<PendingImport | null>(null)

  const handleImportClick = async () => {
    const picked = await pickWhisperModelFile(t)
    if (picked) setPendingImport(picked)
  }

  // Ordering is derived from the manifest (accuracy, then proven-for-language,
  // then speed, then footprint), so nothing here needs to know about specific
  // models. Search narrows the result; it never reorders it.
  // Imported models have no ratings to sort by, so they get their own group
  // in the order they were added.
  const [filteredModels, filteredImported] = React.useMemo(() => {
    const builtIn = modelsState.filter(m => !m.importedPath)
    const imported = modelsState.filter(m => m.importedPath && modelSupportsLanguage(m, selectedLanguage))
    const ordered = sortedModelsForLanguage(selectedLanguage, activeSort, builtIn)

    const query = searchQuery.trim().toLowerCase()
    if (!query) return [ordered, imported]

    const matches = (model: Model) =>
      modelLabel(model, t).toLowerCase().includes(query) ||
      (model.description && t(model.description).toLowerCase().includes(query)) ||
      t(model.badge).toLowerCase().includes(query)
    return [ordered.filter(matches), imported.filter(matches)]
  }, [modelsState, selectedLanguage, searchQuery, activeSort, t])

  const selectedValue = modelsState[selectedModelIndex]?.value

  return (
    <TooltipProvider delayDuration={400}>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-card">
            <Command className="min-h-0 flex-1 bg-transparent">
              <CommandInput
                placeholder={t("models.searchPlaceholder")}
                value={searchQuery}
                onValueChange={setSearchQuery}
                className="flex-1 border-0 focus:ring-0"
              />
              {/* The sort changes the whole list order, so it stays visible
                  rather than hiding behind an icon. */}
              <div className="flex flex-wrap gap-1 px-2 py-1.5 border-b">
                {SORTS.map((sort) => (
                  <Button
                    key={sort}
                    variant="ghost"
                    size="sm"
                    aria-pressed={activeSort === sort}
                    onClick={() => setActiveSort(sort)}
                    className={cn(
                      "h-6 px-2.5 text-[11px] font-normal rounded-md",
                      activeSort === sort && "bg-accent text-accent-foreground",
                    )}
                  >
                    {t(`models.filters.${sort}`)}
                  </Button>
                ))}
              </div>
              <CommandList className="max-h-none min-h-0 flex-1">
                <CommandEmpty>{t("models.noResults")}</CommandEmpty>
                {(() => {
                  const renderItem = (model: Model, index: number) => {
                    const actualModelIndex = modelsState.findIndex(m => m.value === model.value)
                    return (
                      <CommandItem
                        key={model.value}
                        value={`${model.value} ${modelLabel(model, t)} ${model.description && t(model.description)}`}
                        onSelect={() => onSelectModel(actualModelIndex)}
                        className={cn(
                          "group flex items-center justify-between px-2 py-2 cursor-pointer",
                          model.value === selectedValue && "bg-accent/60",
                        )}
                      >
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                          <div className="flex flex-col min-w-0">
                            <div className="flex items-center gap-1.5 leading-none flex-wrap">
                              <span className="font-medium text-xs leading-none truncate">{modelLabel(model, t)}</span>
                              {/* The top row earns a badge: the sort that put it
                                  there is otherwise invisible. */}
                              {index === 0 && !model.importedPath && activeSort === 'recommended' && !searchQuery && (
                                <Badge className={cn(TAG_CLASS, "border-transparent shadow-none")}>
                                  {t("models.bestPick")}
                                </Badge>
                              )}
                              {model.languageSupport.kind === "single_language" && (
                                <Badge variant="outline" className={cn(TAG_CLASS, "font-normal text-muted-foreground")}>
                                  {t(model.badge)}
                                </Badge>
                              )}
                              <ModelCachedBadge isDownloaded={model.isDownloaded} />
                            </div>
                            {/* Facts about the user's machine, as plain text.
                                "download" rather than "storage" so it can't be
                                misread as memory. RAM leads so its value sits at
                                the same x on every row; the download size is
                                appended only while it still matters. */}
                            <p className="text-[11px] text-muted-foreground mt-[3px] leading-none truncate">
                              {model.importedPath ? fileNameOf(model.importedPath) : (
                                <>
                                  {t("modelStatus.ramShort", { size: formatRam(model.ramMb) })}
                                  {!model.isDownloaded && ` · ${t("modelStatus.downloadShort", { size: model.size })}`}
                                </>
                              )}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center mx-1 flex-shrink-0 gap-2">
                          {(model.importedPath || model.isDownloaded) && model.value !== selectedValue && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-6 text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 group-data-[selected=true]:opacity-100"
                                  aria-label={`${model.importedPath ? t("models.imported.remove") : t("models.manage.deleteModel")}: ${modelLabel(model, t)}`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    if (model.importedPath) onRemoveImported(model)
                                    else onDeleteModel(model)
                                  }}
                                  onPointerDown={(e) => e.stopPropagation()}
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>
                                {model.importedPath ? t("models.imported.remove") : t("models.manage.deleteModel")}
                              </TooltipContent>
                            </Tooltip>
                          )}
                          {model.importedPath ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <FileDown size={14} className="text-muted-foreground" />
                              </TooltipTrigger>
                              <TooltipContent side={isSmallScreen ? "bottom" : "right"} sideOffset={10} className="max-w-64 p-4 bg-slate-50 dark:bg-slate-950 text-foreground">
                                <div className="space-y-1.5">
                                  <p className="text-xs">{t(model.details)}</p>
                                  <p className="text-xs text-muted-foreground break-all">{model.importedPath}</p>
                                </div>
                              </TooltipContent>
                            </Tooltip>
                          ) : downloadingModel === model.value ? (
                            <div className="flex items-center gap-2">
                              <Progress value={downloadProgress} className="h-1 w-12" />
                              <span className="text-xs text-blue-600 dark:text-blue-400">{t("modelStatus.downloadProgress", { progress: downloadProgress })}</span>
                            </div>
                          ) : (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <div className="flex flex-col gap-1">
                                  {model.accuracy == null && model.speed == null && <span className="text-xs text-muted-foreground">{model.size}</span>}
                                  {model.accuracy != null && (<RatingMeter label={t("modelStatus.accuracy")} value={model.accuracy} />)}
                                  {model.speed != null && (<RatingMeter label={t("modelStatus.speed")} value={model.speed} />)}
                                </div>
                              </TooltipTrigger>
                              <TooltipContent side={isSmallScreen ? "bottom" : "right"} sideOffset={10} className="max-w-64 p-4 bg-slate-50 dark:bg-slate-950 text-foreground">
                                <div className="space-y-2.5">
                                  <p className="text-xs">{t(model.details)}</p>
                                  <div className="flex items-center gap-4 text-xs">
                                    <div className="flex items-center gap-1">
                                      <MemoryStick size={14} />
                                      <span>{t("modelStatus.ram")}</span>
                                      <span className="font-medium">{formatRam(model.ramMb)}</span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <HardDrive size={14} />
                                      <span>{t("modelStatus.storage")}</span>
                                      <span className="font-medium">{model.size}</span>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-4 text-xs">
                                    {model.accuracy != null && (
                                    <div className="flex items-center gap-1.5">
                                      <Lightbulb size={12} className="text-amber-500" />
                                      <span>{t("modelStatus.accuracy")}</span>
                                      <span className="font-medium">{model.accuracy}/5</span>
                                    </div>
                                    )}
                                    {model.speed != null && (
                                    <div className="flex items-center gap-1.5">
                                      <Feather size={12} className="text-sky-500" />
                                      <span>{t("modelStatus.speed")}</span>
                                      <span className="font-medium">{model.speed}/5</span>
                                    </div>
                                    )}
                                  </div>
                                </div>
                              </TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      </CommandItem>
                    )
                  }

                  return (
                    <>
                      {filteredImported.length > 0 && (
                        <CommandGroup heading={t("models.imported.groupTitle")}>
                          {filteredImported.map(renderItem)}
                        </CommandGroup>
                      )}
                      <CommandGroup heading={filteredImported.length > 0 ? t("models.imported.builtInTitle") : undefined}>
                        {filteredModels.map(renderItem)}
                      </CommandGroup>
                    </>
                  )
                })()}
              </CommandList>
            </Command>

            <div className="flex items-center justify-between gap-2 border-t bg-muted/30 px-3 pb-1 pt-0.5">
              <span className="text-xs text-muted-foreground">
                {t("models.availableCount", { count: filteredModels.length + filteredImported.length })}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] font-normal"
                onClick={() => void handleImportClick()}
              >
                <FileDown className="size-3.5" />
                {t("models.imported.importButton")}
              </Button>
            </div>
          </div>
      <ImportModelDialog
        pending={pendingImport}
        onClose={() => setPendingImport(null)}
        onImported={onSelectModel}
      />
    </TooltipProvider>
  )
}
