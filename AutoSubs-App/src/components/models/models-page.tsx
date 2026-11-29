import * as React from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { useTranslation } from "react-i18next";
import { ModelList } from "@/components/settings/model-list";
import { useModels } from "@/contexts/ModelsContext";
import { useMediaQuery } from "@/hooks/use-media-query";
import { modelLabel } from "@/lib/models";
import { useSettingsStore } from "@/stores/settings-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import type { Model } from "@/types";

/**
 * Choosing, importing and removing models, as a page of the left pane rather
 * than a popover, so the list has room. Choosing a model is the end of the
 * errand and goes back to Setup; removing one stays here.
 */
export function ModelsPage() {
  const { t } = useTranslation();
  const { modelsState, checkDownloadedModels, handleDeleteModel } = useModels();
  const model = useSettingsStore((s) => s.model);
  const language = useSettingsStore((s) => s.language);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const removeImportedModel = useSettingsStore((s) => s.removeImportedModel);
  const setLeftSubpage = useWorkspaceStore((s) => s.setLeftSubpage);
  const isSmallScreen = useMediaQuery("(max-width: 640px)");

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
      selectedModelIndex={model}
      selectedLanguage={language}
      onSelectModel={(index) => {
        updateSetting("model", index);
        setLeftSubpage(null);
      }}
      onDeleteModel={(target) => void handleDelete(target)}
      onRemoveImported={(target) => void handleRemoveImported(target)}
      downloadingModel={null}
      downloadProgress={0}
      isSmallScreen={isSmallScreen}
    />
  );
}
