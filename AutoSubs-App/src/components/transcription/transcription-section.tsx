import * as React from "react";
import { useTranslation } from "react-i18next";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ModelPicker } from "@/components/settings/model-picker";
import { SpeakerSelector } from "@/components/settings/diarize-selector";
import { ExpandableRow, SettingRow, SettingsSection } from "@/components/format/setting-rows";
import { useModels } from "@/contexts/ModelsContext";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useSettingsStore } from "@/stores/settings-store";
import { LanguageButton } from "./language-button";
import { migrateCustomPrompt } from "./utils";

/**
 * What the model hears and how: language, model, speakers, vocabulary, and
 * the rarely changed engine options. These can't change a finished
 * transcript, unlike Format.
 */
export function TranscriptionSection() {
  const { t } = useTranslation();
  const { modelsState } = useModels();
  const model = useSettingsStore((s) => s.model);
  const language = useSettingsStore((s) => s.language);
  const enableDiarize = useSettingsStore((s) => s.enableDiarize);
  const maxSpeakers = useSettingsStore((s) => s.maxSpeakers);
  const customPrompt = useSettingsStore((s) => s.customPrompt);
  const enableVad = useSettingsStore((s) => s.enableVad);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const [openModelSelector, setOpenModelSelector] = React.useState(false);
  const isSmallScreen = useMediaQuery("(max-width: 640px)");

  const speakerSummary = enableDiarize
    ? maxSpeakers === null
      ? t("actionBar.common.auto")
      : String(maxSpeakers)
    : t("actionBar.common.off");

  const promptSummary = migrateCustomPrompt(customPrompt).replace(/\s+/g, " ").trim();

  return (
    <SettingsSection title={t("workspace.section.transcription")}>
      <SettingRow label={t("actionBar.language.title", "Language")} fill>
        <LanguageButton className="h-9 max-w-56 bg-muted/40 pl-3" />
      </SettingRow>

      <SettingRow label={t("actionBar.model", "Model")} fill>
        <div className="w-full max-w-56">
          <ModelPicker
            modelsState={modelsState}
            selectedModelIndex={model}
            selectedLanguage={language}
            onSelectModel={(modelIndex) => updateSetting("model", modelIndex)}
            downloadingModel={null}
            downloadProgress={0}
            open={openModelSelector}
            onOpenChange={setOpenModelSelector}
            isSmallScreen={isSmallScreen}
            triggerClassName="h-9 rounded-lg py-0"
          />
        </div>
      </SettingRow>

      <ExpandableRow
        id="speakers"
        label={t("actionBar.speakers.title")}
        summary={speakerSummary}
        trailing={
          <Switch
            checked={enableDiarize}
            aria-label={t("actionBar.speakers.title")}
            onCheckedChange={(checked: boolean) => updateSetting("enableDiarize", checked)}
          />
        }
      >
        <SpeakerSelector />
      </ExpandableRow>

      <ExpandableRow
        id="vocabulary"
        label={t("actionBar.format.customPromptTitle")}
        summary={promptSummary || t("actionBar.common.off")}
      >
        <VocabularyEditor
          value={customPrompt}
          onChange={(value) => updateSetting("customPrompt", value)}
        />
      </ExpandableRow>

      <ExpandableRow
        id="advanced"
        label={t("actionBar.advanced.title")}
        // Speech detection is the one people turn off to fix missed words, so
        // say when it is off; the rest are fine left alone.
        summary={enableVad ? undefined : t("settings.speechDetection.title", "Speech Detection")}
      >
        <AdvancedOptions />
      </ExpandableRow>
    </SettingsSection>
  );
}

/**
 * Names and terms that help the model. Edited locally and saved when the
 * field loses focus, so the settings file isn't rewritten on every keystroke.
 */
function VocabularyEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [local, setLocal] = React.useState(() => migrateCustomPrompt(value));
  // Read on unmount, when the props and state of that render are long gone.
  const latest = React.useRef({ local, value, onChange });
  latest.current = { local, value, onChange };

  React.useEffect(() => setLocal(migrateCustomPrompt(value)), [value]);

  // Closing the row unmounts the editor without a blur; save then too.
  React.useEffect(
    () => () => {
      const { local, value, onChange } = latest.current;
      if (local !== value) onChange(local);
    },
    [],
  );

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">{t("actionBar.format.customPromptDescription")}</p>
      <Textarea
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        onBlur={() => {
          if (local !== value) onChange(local);
        }}
        placeholder={t("actionBar.format.customPromptPlaceholder")}
        className="min-h-[88px] resize-none bg-background text-sm"
      />
      <p className="text-xs text-muted-foreground">{t("actionBar.format.customPromptHint")}</p>
      <p className="text-xs text-amber-600 dark:text-amber-500">
        {t("actionBar.format.customPromptLanguageWarning")}
      </p>
    </div>
  );
}

/** Engine options most people never touch. */
function AdvancedOptions() {
  const { t } = useTranslation();
  const enableVad = useSettingsStore((s) => s.enableVad);
  const enableDTW = useSettingsStore((s) => s.enableDTW);
  const enableForcedAlignment = useSettingsStore((s) => s.enableForcedAlignment);
  const translate = useSettingsStore((s) => s.translate);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  // Mirrors the backend gate: forced alignment only actually runs (and only
  // then turns DTW off) when translation is off — see engine.rs `enable_dtw`.
  const alignmentSupersedesDtw = enableForcedAlignment && !translate;

  const option = (
    title: string,
    description: string,
    checked: boolean,
    onCheckedChange: (checked: boolean) => void,
    disabled = false,
  ) => (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 space-y-0.5">
        <Label className="text-sm">{title}</Label>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-label={title}
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      {option(
        t("settings.forcedAlignment.title"),
        translate
          ? t("settings.forcedAlignment.translationIncompatible")
          : t("settings.forcedAlignment.description"),
        enableForcedAlignment,
        (checked) => updateSetting("enableForcedAlignment", checked),
        translate,
      )}
      {option(
        t("settings.dtw.title"),
        alignmentSupersedesDtw ? t("settings.dtw.supersededByAlignment") : t("settings.dtw.description"),
        enableDTW,
        (checked) => updateSetting("enableDTW", checked),
        alignmentSupersedesDtw,
      )}
      {option(
        t("settings.speechDetection.title", "Speech Detection"),
        t("settings.speechDetection.description", "Skips silence; turn off if words are missed"),
        enableVad,
        (checked) => updateSetting("enableVad", checked),
      )}
    </div>
  );
}
