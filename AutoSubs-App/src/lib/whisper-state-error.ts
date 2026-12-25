import type { TFunction } from "i18next";
import type { describeError } from "./transcription";

type DescribedError = ReturnType<typeof describeError>;

// whisper-rs uses the same InitError for opening a model and creating its state.
const WHISPER_STATE_ERROR =
  "failed to create state: Failed to create a new whisper context";

export function withWhisperStateHelp(
  described: DescribedError,
  enableGpu: boolean,
  t: TFunction,
): DescribedError {
  if (!described.message.includes(WHISPER_STATE_ERROR)) return described;
  return {
    title: described.title,
    message: enableGpu
      ? t("errorDialog.whisperState.smallerModelOrGpuOff", {
          gpu: t("settings.gpu.title"),
          settings: t("settings.title"),
        })
      : t("errorDialog.whisperState.smallerModel"),
    detail: described.message,
  };
}
