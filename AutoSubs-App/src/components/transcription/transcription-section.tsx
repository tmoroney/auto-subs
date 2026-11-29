import * as React from "react";
import { useTranslation } from "react-i18next";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { AudioLines, BookText, ChevronRight, Globe, SlidersHorizontal, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { modelLabel } from "@/lib/models";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { SpeakerSelector } from "@/components/settings/diarize-selector";
import { ExpandableRow, SettingRow, SettingsSection } from "@/components/format/setting-rows";
import { useModels } from "@/contexts/ModelsContext";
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
  const enableDiarize = useSettingsStore((s) => s.enableDiarize);
  const maxSpeakers = useSettingsStore((s) => s.maxSpeakers);
  const customPrompt = useSettingsStore((s) => s.customPrompt);
  const enableVad = useSettingsStore((s) => s.enableVad);
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const setLeftSubpage = useWorkspaceStore((s) => s.setLeftSubpage);
  const selectedModel = modelsState[model];

  const speakerSummary = enableDiarize
    ? maxSpeakers === null
      ? t("actionBar.common.auto")
      : String(maxSpeakers)
    : t("actionBar.common.off");

  const promptSummary = migrateCustomPrompt(customPrompt).replace(/\s+/g, " ").trim();

  return (
    <SettingsSection title={t("workspace.section.transcription")}>
      <SettingRow label={t("actionBar.language.title", "Language")} icon={<Globe size={16} />} fill>
        <LanguageButton className="h-8 w-auto max-w-56 justify-end gap-1.5 rounded-full bg-transparent pl-3 pr-2 text-[13px] font-normal hover:bg-accent dark:bg-transparent" />
      </SettingRow>

      <SettingRow label={t("actionBar.model", "Model")} icon={<AudioLines size={16} />} fill>
        {/* Opens the Models page in this pane: the list needs more room than
            a popover gives it, and it shouldn't cover the source picker. */}
        <Button
          type="button"
          variant="ghost"
          className="h-8 w-full max-w-56 justify-end gap-2 rounded-full pl-3 pr-2 text-[13px] font-normal"
          onClick={() => setLeftSubpage("models")}
        >
          <span className="min-w-0 truncate text-right">
            {selectedModel ? modelLabel(selectedModel, t) : ""}
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        </Button>
      </SettingRow>

      <ExpandableRow
        id="speakers"
        label={t("actionBar.speakers.title")}
        icon={<Users size={16} />}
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
        icon={<BookText size={16} />}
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
        icon={<SlidersHorizontal size={16} />}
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
