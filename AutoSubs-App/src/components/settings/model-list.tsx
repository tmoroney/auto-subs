import { ArrowUpDown, Check, Download, FileDown, ListFilter, Search, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { IconButton, Label, PillButton, Readout, Slab, TickMeter } from "@/components/kit"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Progress } from "@/components/ui/progress"
import { Model } from "@/types"
import { compareModels, modelLabel, modelSupportsLanguage, type ModelSort } from "@/lib/models"
import { fileNameOf } from "@/lib/imported-models"
import { ImportModelDialog, pickWhisperModelFile, type PendingImport } from "@/components/settings/import-model-dialog"
import { cn } from "@/lib/utils"
import * as React from "react"

/** Human-readable RAM figure. Values are whole MB from the manifest. */
function formatRam(ramMb: number): string {
  return ramMb >= 1024 ? `${Math.round((ramMb / 1024) * 10) / 10}GB` : `${ramMb}MB`
}

const SORTS: ModelSort[] = ["recommended", "accuracy", "speed"]
const FILTERS = ["language", "device", "all"] as const
type ModelFilter = typeof FILTERS[number]

interface ModelListProps {
  modelsState: Model[]
  selectedModelIndex: number
  selectedLanguage: string
  onSelectModel: (modelIndex: number) => void
  onDownloadModel: (model: Model) => void
  /** Delete a downloaded model's files; it downloads again when next used. */
  onDeleteModel: (model: Model) => void
  /** Forget an imported model; its file stays where it is. */
  onRemoveImported: (model: Model) => void
  downloadingModel: string | null
  downloadProgress: number
}

export function ModelList({
  modelsState,
  selectedModelIndex,
  selectedLanguage,
  onSelectModel,
  onDownloadModel,
  onDeleteModel,
  onRemoveImported,
  downloadingModel,
  downloadProgress,
}: ModelListProps) {
  const { t } = useTranslation()
  const [searchQuery, setSearchQuery] = React.useState("")
  const [activeSort, setActiveSort] = React.useState<ModelSort>('recommended')
  const [activeFilter, setActiveFilter] = React.useState<ModelFilter>("language")
  const [pendingImport, setPendingImport] = React.useState<PendingImport | null>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const filterLabels = {
    language: t("models.filters.currentLanguage"),
    device: t("models.filters.onDevice"),
    all: t("models.filters.allModels"),
  }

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
    const visible = modelsState.filter((model) => {
      if (activeFilter === "language") return modelSupportsLanguage(model, selectedLanguage)
      if (activeFilter === "device") return Boolean(model.importedPath || model.isDownloaded)
      return true
    })
    const imported = visible.filter(m => m.importedPath)
    const ordered = visible.filter(m => !m.importedPath)
      .sort((a, b) => compareModels(a, b, selectedLanguage, activeSort))

    const query = searchQuery.trim().toLowerCase()
    if (!query) return [ordered, imported]

    const matches = (model: Model) =>
      modelLabel(model, t).toLowerCase().includes(query) ||
      (model.description && t(model.description).toLowerCase().includes(query)) ||
      t(model.badge).toLowerCase().includes(query)
    return [ordered.filter(matches), imported.filter(matches)]
  }, [modelsState, selectedLanguage, searchQuery, activeSort, activeFilter, t])

  const selectedValue = modelsState[selectedModelIndex]?.value

  const current = modelsState[selectedModelIndex]

  const renderRow = (model: Model, index: number) => {
    const actualModelIndex = modelsState.findIndex((m) => m.value === model.value)
    const isSelected = model.value === selectedValue
    const have = Boolean(model.importedPath || model.isDownloaded)
    const isDownloading = downloadingModel === model.value
    const downloadLabel = t("models.manage.downloadModel", { model: modelLabel(model, t) })
    const compatible = modelSupportsLanguage(model, selectedLanguage)
    const isBest = index === 0 && !model.importedPath && activeFilter === "language" && activeSort === "recommended" && !searchQuery
    const details = model.importedPath
      ? fileNameOf(model.importedPath)
      : [isBest ? t("models.bestPick") : null, model.description ? t(model.description) : null, t("modelStatus.ramShort", { size: formatRam(model.ramMb) })]
          .filter(Boolean)
          .join(" · ")
    const note = compatible ? details : `${t("models.filters.incompatible")} · ${details}`
    return (
      // Keep the hover target rectangular while rounding and insetting the highlight.
      <div
        key={model.value}
        className={cn(
          "group relative flex items-center gap-3.5 py-[13px] pl-3.5 pr-2 before:pointer-events-none before:absolute before:inset-x-0 before:inset-y-px before:rounded-[18px] [&>span]:relative",
          isSelected ? "before:bg-muted" : "hover:before:bg-muted/60",
        )}
      >
        {/* Stretch the selection button over the row, below the separate remove action. */}
        <button
          type="button"
          onClick={() => { if (compatible) onSelectModel(actualModelIndex) }}
          aria-current={isSelected || undefined}
          aria-disabled={!compatible || undefined}
          className="flex min-w-0 flex-1 flex-col gap-1 rounded-[10px] text-left after:absolute after:inset-0 after:z-[1] after:cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))] aria-disabled:after:cursor-not-allowed [&>span]:relative"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                "size-[7px] shrink-0 rounded-full",
                isSelected
                  ? "bg-[hsl(var(--signal))]"
                  : have
                    ? "bg-foreground"
                    : "shadow-[inset_0_0_0_1px_hsl(var(--muted-foreground)/0.6)]",
              )}
            />
            <span className="truncate text-[15px] font-medium tracking-tight">{modelLabel(model, t)}</span>
            {model.languageSupport.kind === "single_language" && (
              <span className="k-label shrink-0 rounded-full bg-muted px-1.5 py-0.5">{t(model.badge)}</span>
            )}
          </span>
          <span className="truncate text-xs text-muted-foreground">{note}</span>
        </button>

        {(model.accuracy != null || model.speed != null) && (
          <span className="hidden w-[84px] shrink-0 flex-col gap-1.5 min-[360px]:flex">
            {model.accuracy != null && (
              <span className="flex items-center gap-1.5">
                <span className="k-label w-4 text-[9px]">AC</span>
                <TickMeter value={model.accuracy} aria-label={`${t("modelStatus.accuracy")} ${model.accuracy}/5`} />
              </span>
            )}
            {model.speed != null && (
              <span className="flex items-center gap-1.5">
                <span className="k-label w-4 text-[9px]">SP</span>
                <TickMeter value={model.speed} aria-label={`${t("modelStatus.speed")} ${model.speed}/5`} />
              </span>
            )}
          </span>
        )}

        <span className="grid w-20 shrink-0 items-center justify-items-end">
          {isDownloading ? (
            <span className="flex w-full flex-col gap-1">
              <Progress value={downloadProgress} aria-label={downloadLabel} />
              <span className="text-right font-mono text-[11px] text-muted-foreground">
                {t("modelStatus.downloadProgress", { progress: downloadProgress })}
              </span>
            </span>
          ) : have && !isSelected ? (
            <>
              <span className="col-start-1 row-start-1 font-mono text-[11px] text-muted-foreground group-hover:invisible group-focus-within:invisible">
                {model.importedPath ? t("models.imported.groupTitle") : model.size}
              </span>
              <IconButton
                label={`${model.importedPath ? t("models.imported.remove") : t("models.manage.deleteModel")}: ${modelLabel(model, t)}`}
                variant="bare"
                size="sm"
                className="pointer-events-none relative z-[2] col-start-1 row-start-1 opacity-0 transition-none group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
                onClick={() => (model.importedPath ? onRemoveImported(model) : onDeleteModel(model))}
              >
                <Trash2 size={13} aria-hidden="true" />
              </IconButton>
            </>
          ) : have ? (
            <span className="font-mono text-[11px] text-muted-foreground">{model.size}</span>
          ) : (
            <PillButton
              variant="outline"
              size="sm"
              mono
              aria-label={downloadLabel}
              disabled={downloadingModel !== null}
              className="relative z-[2] w-full border-current bg-transparent px-1 text-[11px] text-[hsl(var(--action))] dark:text-[hsl(var(--signal))]"
              onClick={() => onDownloadModel(model)}
            >
              <Download size={12} aria-hidden="true" />
              {model.size}
            </PillButton>
          )}
        </span>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {current && (
        <Slab tone="ink" className="flex shrink-0 flex-col gap-4 rounded-[28px] px-[22px] pb-6 pt-4">
          <div className="flex items-center justify-between gap-3">
            <Label dot="signal" className="min-w-0 truncate">
              {t("models.inUse")}
              {current.languageSupport.kind === "single_language" && ` · ${t(current.badge)}`}
            </Label>
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
              {current.size} · {formatRam(current.ramMb)}
            </span>
          </div>
          <Readout size={40}>{modelLabel(current, t)}</Readout>
          {(current.accuracy != null || current.speed != null) && (
            <div className="grid grid-cols-2 gap-5">
              {current.accuracy != null && (
                <span className="flex flex-col gap-2">
                  <span className="k-label">{t("modelStatus.accuracy")}</span>
                  <TickMeter size="lg" value={current.accuracy} aria-label={`${t("modelStatus.accuracy")} ${current.accuracy}/5`} />
                </span>
              )}
              {current.speed != null && (
                <span className="flex flex-col gap-2">
                  <span className="k-label">{t("modelStatus.speed")}</span>
                  <TickMeter size="lg" value={current.speed} aria-label={`${t("modelStatus.speed")} ${current.speed}/5`} />
                </span>
              )}
            </div>
          )}
        </Slab>
      )}

      <Slab className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[24px]">
        <div className="relative z-10 mx-1.5 mt-1.5 flex h-10 shrink-0 items-center gap-1 rounded-full bg-muted pl-3.5 pr-1.5">
          <Search size={14} aria-hidden="true" className="shrink-0 text-muted-foreground" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("models.searchPlaceholder")}
            aria-label={t("models.filters.search")}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                label={`${t("models.filters.filter")}: ${filterLabels[activeFilter]}`}
                variant="bare"
                size="sm"
              >
                <ListFilter size={13} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={activeFilter}
                onValueChange={(filter) => {
                  setActiveFilter(filter)
                  if (listRef.current) listRef.current.scrollTop = 0
                }}
              >
                {FILTERS.map((filter) => (
                  <DropdownMenuRadioItem key={filter} value={filter} closeOnSelect>
                    <Check size={13} aria-hidden="true" className={filter === activeFilter ? "" : "opacity-0"} />
                    {filterLabels[filter]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                label={t("models.filters.orderLabel", { order: t(`models.filters.${activeSort}`) })}
                variant="bare"
                size="sm"
              >
                <ArrowUpDown size={13} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {SORTS.map((sort) => (
                <DropdownMenuItem key={sort} onClick={() => setActiveSort(sort)}>
                  <Check
                    size={13}
                    aria-hidden="true"
                    className={sort === activeSort ? "opacity-100" : "opacity-0"}
                  />
                  {t(`models.filters.${sort}`)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <IconButton
            label={t("models.imported.importButton")}
            variant="bare"
            size="sm"
            onClick={() => void handleImportClick()}
          >
            <FileDown size={13} aria-hidden="true" />
          </IconButton>
        </div>
        {/* Start the scroll area behind the pill without hiding the first row at rest. */}
        <div ref={listRef} className="-mt-5 flex min-h-0 flex-1 flex-col overflow-y-auto scroll-pt-[26px] px-1.5 pb-1.5 pt-[26px]">
          {filteredImported.length > 0 && (
            <>
              <span className="k-label px-3.5 pb-1 pt-2">{t("models.imported.groupTitle")}</span>
              {filteredImported.map(renderRow)}
              {filteredModels.length > 0 && (
                <span className="k-label px-3.5 pb-1 pt-3">{t("models.imported.builtInTitle")}</span>
              )}
            </>
          )}
          {filteredModels.map(renderRow)}
          {filteredModels.length + filteredImported.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("models.noResults")}</p>
          )}
        </div>
      </Slab>

      <ImportModelDialog
        pending={pendingImport}
        onClose={() => setPendingImport(null)}
        onImported={onSelectModel}
      />
    </div>
  )
}
