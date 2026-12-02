import * as React from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { useTranslation } from "react-i18next";
import { ModelList, type ModelFilter } from "@/components/panes/setup/model-list";
import { useModels } from "@/contexts/ModelsContext";
import { downloadedAuxiliaryModels, modelLabel } from "@/lib/models";
import { useSettingsStore } from "@/stores/settings-store";
import type { Model } from "@/types";

/**
 * Choosing, importing and removing models, as a page of the left pane rather
 * than a popover, so the list has room.
 */
export function ModelsPage({ filter, onFilterChange, onBack }: {
  filter: ModelFilter;
  onFilterChange: (filter: ModelFilter) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const { modelsState, downloadedModelValues, checkDownloadedModels, handleDeleteModel, handleDownloadModel, downloadingModel, downloadProgress } = useModels();
  const model = useSettingsStore((s) => s.model);
  const language = useSettingsStore((s) => s.language);
  const maxSpeakers = useSettingsStore((s) => s.maxSpeakers);
  const diarizeBackend = useSettingsStore((s) => s.diarizeBackend);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const removeImportedModel = useSettingsStore((s) => s.removeImportedModel);

  // What is downloaded can change outside the app; check on the way in.
  React.useEffect(() => {
    void checkDownloadedModels();
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDelete = async (target: Model) => {
    const confirmed = await ask(t("models.manage.confirmBody", { model: modelLabel(target, t) }), {
      title: t("models.manage.confirmTitle"),
      kind: "warning",
    });
    if (confirmed) await handleDeleteModel(target.value);
  };

  // Imported models are the user's own files: forget the entry, keep the file.
  const handleRemoveImported = async (target: Model) => {
    const confirmed = await ask(
      t("models.imported.removeConfirmBody", { model: target.label, path: target.importedPath }),
      {
        title: t("models.imported.removeConfirmTitle"),
        kind: "warning",
        okLabel: t("models.imported.remove"),
        cancelLabel: t("common.cancel"),
      },
    );
    if (confirmed) removeImportedModel(target.value);
  };

  return (
    <ModelList
      modelsState={modelsState}
      auxiliaryModels={downloadedAuxiliaryModels(downloadedModelValues, maxSpeakers, diarizeBackend)}
      activeFilter={filter}
      onFilterChange={onFilterChange}
      onBack={onBack}
      selectedModelIndex={model}
      selectedLanguage={language}
      onSelectModel={(index) => updateSetting("model", index)}
      onDeleteModel={(target) => void handleDelete(target)}
      onRemoveImported={(target) => void handleRemoveImported(target)}
      onDownloadModel={(target) => void handleDownloadModel(target.value)}
      downloadingModel={downloadingModel}
      downloadProgress={downloadProgress}
    />
  );
}
