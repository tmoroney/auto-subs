import { ArrowUpDown, Check, Download, ExternalLink, FileDown, Lightbulb, ListFilter, Pencil, Search, Trash2, Zap } from "lucide-react"
import { useTranslation } from "react-i18next"
import { IconButton, Input, Label, PillButton, Readout, Slab, TickMeter, Progress, Menu, MenuContent, MenuItem, MenuRadioGroup, MenuRadioItem, MenuTrigger, Tooltip } from "@/components/kit"
import { Model } from "@/types"
import { compareModels, modelLabel, modelSupportsLanguage, type ModelSort } from "@/lib/models"
import { fileNameOf, resolveImportedModelName } from "@/lib/imported-models"
import { ImportModelDialog, pickWhisperModelFile, type PendingImport } from "@/components/dialogs/import-model-dialog"
import { cn } from "@/lib/utils"
import { useSettingsStore } from "@/stores/settings-store"
import * as React from "react"

/** Human-readable RAM figure. Values are whole MB from the manifest. */
function formatRam(ramMb: number): string {
  return ramMb >= 1024 ? `${Math.round((ramMb / 1024) * 10) / 10}GB` : `${ramMb}MB`
}

const SORTS: ModelSort[] = ["recommended", "accuracy", "speed"]
const FILTERS = ["language", "device", "all"] as const
export type ModelFilter = typeof FILTERS[number]
const SUMMARY_METER_CLASS =
  "k-meter-summary [&_.k-tick]:transition-[background-color,transform] [&_.k-tick]:duration-300 [&_.k-tick]:ease-out motion-reduce:[&_.k-tick]:transition-none"

interface ModelListProps {
  modelsState: Model[]
  auxiliaryModels: Model[]
  activeFilter: ModelFilter
  onFilterChange: (filter: ModelFilter) => void
  onBack: () => void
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
  auxiliaryModels,
  activeFilter,
  onFilterChange,
  onBack,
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
  const [pendingImport, setPendingImport] = React.useState<PendingImport | null>(null)
  const [renamingModel, setRenamingModel] = React.useState<string | null>(null)
  const renameButtonRef = React.useRef<HTMLButtonElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const keyboardSurfaceRef = React.useRef<HTMLDivElement>(null)
  const supportingHeadingId = React.useId()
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
  const [filteredModels, filteredImported, filteredAuxiliary] = React.useMemo(() => {
    const visible = modelsState.filter((model) => {
      if (activeFilter === "language") return modelSupportsLanguage(model, selectedLanguage)
      if (activeFilter === "device") return Boolean(model.importedPath || model.isDownloaded)
      return true
    })
    const imported = visible.filter(m => m.importedPath)
    const ordered = visible.filter(m => !m.importedPath)
      .sort((a, b) => compareModels(a, b, selectedLanguage, activeSort))

    const query = searchQuery.trim().toLowerCase()
    const matches = (model: Model) =>
      !query || modelLabel(model, t).toLowerCase().includes(query) ||
      (model.description && t(model.description).toLowerCase().includes(query)) ||
      t(model.badge).toLowerCase().includes(query)
    return [
      ordered.filter(matches),
      imported.filter(matches),
      auxiliaryModels.filter(matches),
    ]
  }, [modelsState, auxiliaryModels, selectedLanguage, searchQuery, activeSort, activeFilter, t])

  React.useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [activeFilter])

  React.useLayoutEffect(() => {
    keyboardSurfaceRef.current?.focus({ preventScroll: true })
  }, [])

  const selectedValue = modelsState[selectedModelIndex]?.value

  const current = modelsState[selectedModelIndex]

  const focusKeyboardSurfaceOnClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest("a, button, input, textarea, select, [role='menuitem'], [role='menuitemradio']")) return
    keyboardSurfaceRef.current?.focus({ preventScroll: true })
  }

  const handleModelListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return

    const target = event.target
    if (!(target instanceof Element)) return
    const focusedButton = target.closest<HTMLButtonElement>("[data-model-select]")
    if (!focusedButton && target !== event.currentTarget) return

    if (event.key === "Enter") {
      event.preventDefault()
      if (!event.repeat) onBack()
      return
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return

    const buttons = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>("[data-model-select]") ?? [],
    )
    if (buttons.length === 0) return

    const direction = event.key === "ArrowDown" ? 1 : -1
    const currentIndex = focusedButton
      ? buttons.indexOf(focusedButton)
      : buttons.findIndex((button) => Number(button.dataset.modelIndex) === selectedModelIndex)
    let nextIndex = currentIndex < 0
      ? direction > 0 ? 0 : buttons.length - 1
      : currentIndex + direction

    event.preventDefault()
    while (nextIndex >= 0 && nextIndex < buttons.length) {
      const nextButton = buttons[nextIndex]
      if (nextButton.getAttribute("aria-disabled") !== "true") {
        nextButton.focus()
        nextButton.click()
        return
      }
      nextIndex += direction
    }
  }

  const renderRow = (model: Model, index: number) => {
    const actualModelIndex = modelsState.findIndex((m) => m.value === model.value)
    const isSelected = model.value === selectedValue
    const isRenaming = renamingModel === model.value
    const have = Boolean(model.importedPath || model.isDownloaded)
    const isDownloading = downloadingModel === model.value
    const downloadLabel = t("models.manage.downloadModel", { model: modelLabel(model, t) })
    const compatible = modelSupportsLanguage(model, selectedLanguage)
    const canSelect = compatible && !isRenaming
    const selectModel = () => { if (canSelect) onSelectModel(actualModelIndex) }
    const statClassName = cn("relative z-[2] flex items-center gap-1.5", canSelect ? "cursor-pointer" : "cursor-not-allowed")
    const isBest = index === 0 && !model.importedPath && activeFilter === "language" && activeSort === "recommended" && !searchQuery
    const details = model.importedPath
      ? fileNameOf(model.importedPath)
      : [model.description ? t(model.description) : null, t("modelStatus.ramShort", { size: formatRam(model.ramMb) })]
          .filter(Boolean)
          .join(" · ")
    const note = compatible ? details : `${t("models.filters.incompatible")} · ${details}`
    return (
      // Keep the hover target rectangular while rounding and insetting the highlight.
      <div
        key={model.value}
        className={cn(
          "group relative flex items-center gap-3.5 py-4 px-3.5 before:pointer-events-none before:absolute before:inset-x-0 before:inset-y-px before:rounded-[18px] [&>span]:relative",
          isSelected ? "before:bg-muted" : "hover:before:bg-muted/60 group-focus-within:before:bg-muted/60",
        )}
      >
        {/* Stretch the selection button over the row, below the separate remove action. */}
        {isRenaming && (
          <Input
            autoFocus
            size="sm"
            defaultValue={model.label}
            aria-label={t("models.imported.nameLabel")}
            className="min-w-0 flex-1"
            onFocus={(event) => event.currentTarget.select()}
            onBlur={() => setRenamingModel(null)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return
              event.preventDefault()
              if (event.key === "Enter") {
                const { importedModels, renameImportedModel } = useSettingsStore.getState()
                const others = importedModels.filter((entry) => entry.id !== model.value)
                renameImportedModel(model.value, resolveImportedModelName(event.currentTarget.value, others))
              }
              renameButtonRef.current?.focus()
              setRenamingModel(null)
            }}
          />
        )}
        {!isRenaming && <button
          type="button"
          data-model-select
          data-model-index={actualModelIndex}
          onClick={selectModel}
          aria-current={isSelected || undefined}
          aria-disabled={!compatible || undefined}
          className="flex min-w-0 flex-1 flex-col gap-1 rounded-[10px] text-left after:absolute after:inset-0 after:z-[1] after:cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[hsl(var(--signal))] aria-disabled:after:cursor-not-allowed [&>span]:relative"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-[15px] leading-none font-medium">{modelLabel(model, t)}</span>
            {isBest && <ModelTag featured>{t("models.bestPick")}</ModelTag>}
            {model.languageSupport.kind === "single_language" && (
              <ModelTag>{t(model.badge)}</ModelTag>
            )}
          </span>
          <span className="truncate text-xs text-muted-foreground">{note}</span>
        </button>}

        {(model.accuracy != null || model.speed != null) && (
          <span className="hidden w-[84px] shrink-0 flex-col gap-1.5 min-[360px]:flex">
            {model.accuracy != null && (
              <Tooltip label={t("modelStatus.accuracy")}>
                <span className={statClassName} onClick={selectModel}>
                  <span className="flex w-4 shrink-0 justify-center text-muted-foreground">
                    <Lightbulb size={13} aria-hidden="true" />
                  </span>
                  <TickMeter value={model.accuracy} aria-label={`${t("modelStatus.accuracy")} ${model.accuracy}/5`} />
                </span>
              </Tooltip>
            )}
            {model.speed != null && (
              <Tooltip label={t("modelStatus.speed")}>
                <span className={statClassName} onClick={selectModel}>
                  <span className="flex w-4 shrink-0 justify-center text-muted-foreground">
                    <Zap size={13} aria-hidden="true" />
                  </span>
                  <TickMeter value={model.speed} aria-label={`${t("modelStatus.speed")} ${model.speed}/5`} />
                </span>
              </Tooltip>
            )}
          </span>
        )}

        {model.importedPath && activeFilter === "device" && (
          <IconButton
            ref={isRenaming ? renameButtonRef : undefined}
            label={`${t("models.imported.rename")}: ${model.label}`}
            variant="bare"
            size="sm"
            className="relative z-[2] shrink-0"
            onClick={() => setRenamingModel(model.value)}
          >
            <Pencil size={13} aria-hidden="true" />
          </IconButton>
        )}
        <span className="grid w-20 shrink-0 items-center justify-items-end">
          {isDownloading ? (
            <span className="flex w-full flex-col gap-1">
              <Progress value={downloadProgress} aria-label={downloadLabel} />
              <span className="text-right font-mono text-[11px] text-muted-foreground">
                {t("modelStatus.downloadProgress", { progress: downloadProgress })}
              </span>
            </span>
          ) : have && (!isSelected || activeFilter === "device") ? (
            <CachedModelActions
              detail={model.importedPath ? t("models.imported.groupTitle") : model.size}
              label={`${model.importedPath ? t("models.imported.remove") : t("models.manage.deleteModel")}: ${modelLabel(model, t)}`}
              confirmation={model.importedPath
                ? t("models.imported.removeConfirmBody", { model: model.label, path: model.importedPath })
                : t("models.manage.confirmBody", { model: modelLabel(model, t) })}
              onRemove={() => (model.importedPath ? onRemoveImported(model) : onDeleteModel(model))}
            />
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
    <div
      ref={keyboardSurfaceRef}
      tabIndex={-1}
      onClickCapture={focusKeyboardSurfaceOnClick}
      onKeyDown={handleModelListKeyDown}
      className="flex min-h-0 flex-1 flex-col gap-3 focus:outline-none"
    >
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
                  <TickMeter size="lg" value={current.accuracy} aria-label={`${t("modelStatus.accuracy")} ${current.accuracy}/5`} className={SUMMARY_METER_CLASS} />
                </span>
              )}
              {current.speed != null && (
                <span className="flex flex-col gap-2">
                  <span className="k-label">{t("modelStatus.speed")}</span>
                  <TickMeter size="lg" value={current.speed} aria-label={`${t("modelStatus.speed")} ${current.speed}/5`} className={SUMMARY_METER_CLASS} />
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
          <Menu>
            <MenuTrigger render={<IconButton
                label={`${t("models.filters.filter")}: ${filterLabels[activeFilter]}`}
                variant={activeFilter === "all" ? "bare" : "ink"}
                size="sm"
              >
                <ListFilter size={13} aria-hidden="true" />
              </IconButton>} />
            <MenuContent align="end">
              <MenuRadioGroup
                value={activeFilter}
                onValueChange={onFilterChange}
              >
                {FILTERS.map((filter) => (
                  <MenuRadioItem key={filter} value={filter} closeOnSelect showIndicator={false}>
                    <Check size={13} aria-hidden="true" className={filter === activeFilter ? "" : "opacity-0"} />
                    {filterLabels[filter]}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
          <Menu>
            <MenuTrigger render={<IconButton
                label={t("models.filters.orderLabel", { order: t(`models.filters.${activeSort}`) })}
                variant="bare"
                size="sm"
              >
                <ArrowUpDown size={13} aria-hidden="true" />
              </IconButton>} />
            <MenuContent align="end">
              {SORTS.map((sort) => (
                <MenuItem key={sort} onSelect={() => setActiveSort(sort)}>
                  <Check
                    size={13}
                    aria-hidden="true"
                    className={sort === activeSort ? "opacity-100" : "opacity-0"}
                  />
                  {t(`models.filters.${sort}`)}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
          <IconButton
            label={t("models.imported.importButton")}
            variant="bare"
            size="sm"
            onClick={() => void handleImportClick()}
          >
            <FileDown size={13} aria-hidden="true" />
          </IconButton>
        </div>
        <div ref={listRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 py-1.5">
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
          {filteredAuxiliary.length > 0 && (
            <section aria-labelledby={supportingHeadingId} className="shrink-0">
              <h2 id={supportingHeadingId} className="mx-3.5 flex items-center gap-3 pb-1 pt-3">
                <span className="k-label">{t("models.manage.supportingModels")}</span>
                {(filteredModels.length > 0 || filteredImported.length > 0) && (
                  <span aria-hidden="true" className="h-px flex-1 bg-border" />
                )}
              </h2>
              {filteredAuxiliary.map((model) => (
                <AuxiliaryModelRow key={model.value} model={model} onDelete={() => onDeleteModel(model)} />
              ))}
            </section>
          )}
          {filteredModels.length + filteredImported.length + filteredAuxiliary.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {t(activeFilter === "device" && !searchQuery.trim() ? "models.manage.empty" : "models.noResults")}
            </p>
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

function ModelTag({ children, featured = false }: { children: React.ReactNode; featured?: boolean }) {
  return (
    <span className={cn(
      "k-label shrink-0 rounded-full px-1.5 py-0.5",
      featured ? "bg-primary text-primary-foreground" : "bg-muted",
    )}>
      {children}
    </span>
  )
}

function CachedModelActions({ detail, label, confirmation, onRemove }: {
  detail: string
  label: string
  confirmation: string
  onRemove: () => void
}) {
  return (
    <>
      <span className="col-start-1 row-start-1 font-mono text-[11px] text-muted-foreground group-hover:invisible group-focus-within:invisible">
        {detail}
      </span>
      <IconButton
        label={label}
        data-agent-confirm={confirmation}
        variant="bare"
        size="sm"
        className="pointer-events-none relative z-[2] col-start-1 row-start-1 opacity-0 transition-none group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100"
        onClick={onRemove}
      >
        <Trash2 size={13} aria-hidden="true" />
      </IconButton>
    </>
  )
}

function AuxiliaryModelRow({ model, onDelete }: { model: Model; onDelete: () => void }) {
  const { t } = useTranslation()
  const label = modelLabel(model, t)
  return (
    <div className="group space-y-1 rounded-[18px] px-3.5 pb-4 pt-2 hover:bg-muted/60 focus-within:bg-muted/60">
      <div className="flex items-center gap-3.5">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 break-words text-[15px] font-medium">{label}</p>
          <ModelTag>{t(model.badge)}</ModelTag>
          {model.unused && <ModelTag>{t("models.manage.unused")}</ModelTag>}
        </div>
        <span className="grid w-20 shrink-0 items-center justify-items-end">
          <CachedModelActions
            detail={model.size}
            label={`${t("models.manage.deleteModel")}: ${label}`}
            confirmation={t("models.manage.confirmBody", { model: label })}
            onRemove={onDelete}
          />
        </span>
      </div>
      {model.note && <p className="text-xs text-muted-foreground">{t(model.note)}</p>}
      {model.license && model.licenseText && (
        <div className="space-y-1 text-xs text-muted-foreground">
          <p>{t(model.licenseText.summary)}</p>
          <p>{t(model.licenseText.attribution)}</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {model.repositoryUrl && (
              <a href={model.repositoryUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline">
                {t("models.aligner.repository")} <ExternalLink size={12} aria-hidden="true" />
              </a>
            )}
            <a href={model.license.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline">
              {t("models.aligner.licenseLink")} <ExternalLink size={12} aria-hidden="true" />
            </a>
          </div>
        </div>
      )}
    </div>
  )
}
