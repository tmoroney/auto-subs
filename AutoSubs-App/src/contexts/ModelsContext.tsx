import React, { createContext, useContext, useState, useEffect, useMemo, useRef } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import { toast } from "@ui-sdk/react/toast";
import i18n from '@/i18n';
import { Model } from '@/types';
import { models, withImportedModels } from '@/lib/models';
import { useSettingsStore } from '@/stores/settings-store';

interface ModelsContextType {
  /** Built-in models, then imported ones; the `model` setting indexes this. */
  modelsState: Model[];
  downloadedModelValues: string[];
  setModelsState: (models: Model[]) => void;
  checkDownloadedModels: () => Promise<void>;
  handleDeleteModel: (modelValue: string) => Promise<void>;
  handleDownloadModel: (modelValue: string) => Promise<void>;
  downloadingModel: string | null;
  downloadProgress: number;
}

const ModelsContext = createContext<ModelsContextType | null>(null);

export function ModelsProvider({ children }: { children: React.ReactNode }) {
  const [builtInModels, setModelsState] = useState(models);
  const importedModels = useSettingsStore((s) => s.importedModels);
  const modelsState = useMemo(
    () => withImportedModels(importedModels, builtInModels),
    [importedModels, builtInModels],
  );
  const [downloadedModelValues, setDownloadedModelValues] = useState<string[]>([]);
  const [downloadingModel, setDownloadingModel] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const downloading = useRef(false);

  async function checkDownloadedModels() {
    // The backend command can fail transiently when invoked during window
    // startup. The result was fetched exactly once on mount with no retry,
    // so a single transient failure left the "Manage downloaded models"
    // dialog permanently empty until the next transcription finished.
    const maxAttempts = 3;
    for (let attempt = 1; ; attempt++) {
      try {
        const downloadedModels = await invoke("get_downloaded_models") as string[]
        console.log("Downloaded models:", downloadedModels)
        setDownloadedModelValues(downloadedModels)

        const updatedModels = models.map(model => ({
          ...model,
          isDownloaded: downloadedModels.some(downloadedModel =>
            downloadedModel === model.value
          )
        }))
        setModelsState(updatedModels)
        return
      } catch (error) {
        console.error(`Failed to check downloaded models (attempt ${attempt}/${maxAttempts}):`, error)
        if (attempt >= maxAttempts) return
        await new Promise(resolve => setTimeout(resolve, attempt * 1000))
      }
    }
  }

  // Initialize models on mount
  useEffect(() => {
    checkDownloadedModels();
  }, []);

  // Function to delete a model
  const handleDeleteModel = async (modelValue: string) => {
    try {
      // Call the backend to delete the model files
      await invoke('delete_model', { model: modelValue });

      // Update the models state
      await checkDownloadedModels();

      console.log(`Successfully deleted model: ${modelValue}`);
    } catch (error) {
      console.error(`Failed to delete model ${modelValue}:`, error);
      // You could add a toast notification here to inform the user of the error
    }
  };

  const handleDownloadModel = async (modelValue: string) => {
    if (downloading.current) return;
    downloading.current = true;
    setDownloadingModel(modelValue);
    setDownloadProgress(0);
    try {
      const progress = new Channel<number>();
      progress.onmessage = (percent) => setDownloadProgress(Math.min(100, Math.max(0, percent)));
      await invoke('download_model', { model: modelValue, progress });
      await checkDownloadedModels();
    } catch (error) {
      console.error(`Failed to download model ${modelValue}:`, error);
      toast.error(i18n.t('models.manage.downloadFailed'));
    } finally {
      downloading.current = false;
      setDownloadingModel(null);
    }
  };

  return (
    <ModelsContext.Provider value={{
      modelsState,
      downloadedModelValues,
      setModelsState,
      checkDownloadedModels,
      handleDeleteModel,
      handleDownloadModel,
      downloadingModel,
      downloadProgress,
    }}>
      {children}
    </ModelsContext.Provider>
  );
}

export const useModels = () => {
  const context = useContext(ModelsContext);
  if (!context) {
    throw new Error('useModels must be used within a ModelsProvider');
  }
  return context;
};
