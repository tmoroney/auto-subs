import { useTranslation } from "react-i18next";
import { Slab } from "@/components/kit";
import { useSettingsStore } from "@/stores/settings-store";
import { languages, translateLanguages } from "@/lib/languages";
import { modelLabel } from "@/lib/models";
import type { Model } from "@/types";

interface RunSummaryCardProps {
  modelsState: Model[];
  selectedModelIndex: number;
}

export function RunSummaryCard({
  modelsState,
  selectedModelIndex,
}: RunSummaryCardProps) {
  const summary = useRunSummary(modelsState, selectedModelIndex);

  return (
    <Slab data-region="setup-run-summary" className="z-50 rounded-2xl p-3">
      <div className="min-w-0 rounded-2xl border bg-muted/35 px-3.5 py-3">
        <p className="text-sm font-medium leading-relaxed">{summary}</p>
      </div>
    </Slab>
  );
}

function useRunSummary(
  modelsState: Model[],
  selectedModelIndex: number,
): string {
  const { t } = useTranslation();
  const audioInputMode = useSettingsStore((s) => s.audioInputMode);
  const language = useSettingsStore((s) => s.language);
  const targetLanguage = useSettingsStore((s) => s.targetLanguage);
  const translate = useSettingsStore((s) => s.translate);
  const enableDiarize = useSettingsStore((s) => s.enableDiarize);
  const maxSpeakers = useSettingsStore((s) => s.maxSpeakers);
  const textDensity = useSettingsStore((s) => s.textDensity);
  const formatStyle = useSettingsStore((s) => s.formatStyle);
  const textCase = useSettingsStore((s) => s.textCase);
  const enableGpu = useSettingsStore((s) => s.enableGpu);
  const enableDTW = useSettingsStore((s) => s.enableDTW);
  const enableForcedAlignment = useSettingsStore((s) => s.enableForcedAlignment);
  const removePunctuation = useSettingsStore((s) => s.removePunctuation);

  const sourceModeLabel =
    audioInputMode === "timeline"
      ? t("actionBar.mode.timeline")
      : t("actionBar.mode.fileInput");

  const selectedModel = modelsState[selectedModelIndex];
  const selectedModelLabel = selectedModel ? modelLabel(selectedModel, t) : "";

  const sourceLanguageLabel =
    language === "auto"
      ? t("actionBar.common.auto")
      : languages.find((l) => l.value === language)?.label ??
        language;

  const targetLanguageLabel =
    translateLanguages.find((l) => l.value === targetLanguage)
      ?.label ?? targetLanguage;

  const languageSummary = translate
    ? `${sourceLanguageLabel} → ${targetLanguageLabel}`
    : sourceLanguageLabel;

  const diarizeLabel = enableDiarize
    ? maxSpeakers === null
      ? t("actionBar.common.auto")
      : maxSpeakers
    : t("actionBar.common.off");

  // A caption style sets the line length, so name the style; otherwise the length.
  const textDensityLabel =
    formatStyle !== "custom"
      ? t(`format.style.${formatStyle}`)
      : t(`actionBar.format.textDensity.${textDensity}`);

  const textCaseLabel =
    textCase !== "none"
      ? t(`actionBar.format.textCase.${textCase === "titlecase" ? "titleCase" : textCase}`)
      : "";

  // Forced alignment replaces DTW in the engine, so only one of them is ever
  // really in play — don't advertise both.
  const willUseForcedAlignment = enableForcedAlignment && !translate;
  const willUseDtw = enableDTW && !willUseForcedAlignment;

  const gpuLabel = enableGpu ? t("settings.gpu.title") : "";
  const dtwLabel = willUseDtw ? t("settings.dtw.title") : "";
  const punctuationLabel = removePunctuation
    ? t("actionBar.format.removePunctuationTitle")
    : "";

  const summaryParts: (string | number)[] = [
    sourceModeLabel,
    selectedModelLabel,
    languageSummary,
  ];

  if (enableDiarize) {
    summaryParts.push(`${t("actionBar.speakers.title")}: ${diarizeLabel}`);
  }
  if (formatStyle !== "custom" || textDensity !== "standard") {
    summaryParts.push(textDensityLabel);
  }
  if (enableGpu) {
    summaryParts.push(gpuLabel);
  }
  if (willUseForcedAlignment) {
    summaryParts.push(t("settings.forcedAlignment.summary"));
  }
  if (willUseDtw) {
    summaryParts.push(dtwLabel);
  }
  if (textCase !== "none") {
    summaryParts.push(textCaseLabel);
  }
  if (removePunctuation) {
    summaryParts.push(punctuationLabel);
  }

  return summaryParts.join(" · ");
}
