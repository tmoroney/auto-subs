import { Download, FileDown, Search, Trash2 } from "lucide-react"
import { useTranslation } from "react-i18next"
import { IconButton, Label, PillButton, Readout, Segmented, Slab, TickMeter } from "@/components/kit"
import { Progress } from "@/components/ui/progress"
import { Model } from "@/types"
import { modelLabel, modelSupportsLanguage, sortedModelsForLanguage, type ModelSort } from "@/lib/models"
import { fileNameOf } from "@/lib/imported-models"
import { ImportModelDialog, pickWhisperModelFile, type PendingImport } from "@/components/settings/import-model-dialog"
import { cn } from "@/lib/utils"
import * as React from "react"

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

  const current = modelsState[selectedModelIndex]

  const renderRow = (model: Model, index: number) => {
    const actualModelIndex = modelsState.findIndex((m) => m.value === model.value)
    const isSelected = model.value === selectedValue
    const have = Boolean(model.importedPath || model.isDownloaded)
    const isBest = index === 0 && !model.importedPath && activeSort === "recommended" && !searchQuery
    const note = model.importedPath
      ? fileNameOf(model.importedPath)
      : [isBest ? t("models.bestPick") : null, model.description ? t(model.description) : null, t("modelStatus.ramShort", { size: formatRam(model.ramMb) })]
          .filter(Boolean)
          .join(" · ")
    return (
      <div
        key={model.value}
        className={cn(
          "group flex items-center gap-3.5 rounded-[18px] py-3 pl-3.5 pr-2 transition-colors",
          isSelected ? "bg-muted" : "hover:bg-muted/60",
        )}
      >
        <button
          type="button"
          onClick={() => onSelectModel(actualModelIndex)}
          aria-current={isSelected || undefined}
          className="flex min-w-0 flex-1 flex-col gap-1 rounded-[10px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))]"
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

        {downloadingModel === model.value ? (
          <span className="flex w-[92px] shrink-0 flex-col gap-1.5">
            <Progress value={downloadProgress} />
            <span className="font-mono text-[11px] text-muted-foreground">
              {t("modelStatus.downloadProgress", { progress: downloadProgress })}
            </span>
          </span>
        ) : (
          (model.accuracy != null || model.speed != null) && (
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
          )
        )}

        <span className="flex w-[72px] shrink-0 items-center justify-end">
          {have && !isSelected ? (
            <>
              <span className="font-mono text-[11px] text-muted-foreground group-hover:hidden group-focus-within:hidden">
                {model.importedPath ? t("models.imported.groupTitle") : model.size}
              </span>
              <IconButton
                label={`${model.importedPath ? t("models.imported.remove") : t("models.manage.deleteModel")}: ${modelLabel(model, t)}`}
                variant="bare"
                size="sm"
                className="hidden group-hover:inline-flex group-focus-within:inline-flex"
                onClick={() => (model.importedPath ? onRemoveImported(model) : onDeleteModel(model))}
              >
                <Trash2 size={13} aria-hidden="true" />
              </IconButton>
            </>
          ) : have ? (
            <span className="font-mono text-[11px] text-muted-foreground">{model.size}</span>
          ) : (
            <span className="flex items-center gap-1 font-mono text-[11px] text-[hsl(var(--signal))]">
              <Download size={12} aria-hidden="true" />
              {model.size}
            </span>
          )}
        </span>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {current && (
        <Slab tone="ink" className="flex shrink-0 flex-col gap-4 rounded-[28px] px-[22px] py-5">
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

      <Segmented<ModelSort>
        aria-label={t("models.filters.recommended")}
        value={activeSort}
        onValueChange={setActiveSort}
        options={SORTS.map((sort) => ({ value: sort, label: t(`models.filters.${sort}`) }))}
        className="shrink-0"
      />

      <Slab className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[24px]">
        <label className="mx-1.5 mt-1.5 flex h-10 shrink-0 items-center gap-2 rounded-full bg-muted px-3.5">
          <Search size={14} aria-hidden="true" className="text-muted-foreground" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t("models.searchPlaceholder")}
            aria-label={t("models.filters.search")}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto p-1.5">
          {filteredImported.length > 0 && (
            <>
              <span className="k-label px-3.5 pb-1 pt-2">{t("models.imported.groupTitle")}</span>
              {filteredImported.map(renderRow)}
              <span className="k-label px-3.5 pb-1 pt-3">{t("models.imported.builtInTitle")}</span>
            </>
          )}
          {filteredModels.map(renderRow)}
          {filteredModels.length + filteredImported.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">{t("models.noResults")}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-2">
          <span className="k-label">
            {t("models.availableCount", { count: filteredModels.length + filteredImported.length })}
          </span>
          <PillButton variant="ghost" size="sm" mono onClick={() => void handleImportClick()}>
            <FileDown size={13} aria-hidden="true" />
            {t("models.imported.importButton")}
          </PillButton>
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
