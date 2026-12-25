import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import i18next from "i18next";
import { withWhisperStateHelp } from "../src/lib/whisper-state-error.ts";

const TITLE = "Transcription failed";
const STATE_ERROR =
  "Transcription failed: failed to create state: Failed to create a new whisper context.";

async function loadLocale(lng: string) {
  const translation = JSON.parse(
    readFileSync(new URL(`../src/i18n/locales/${lng}/translation.json`, import.meta.url), "utf8"),
  );
  const i18n = i18next.createInstance();
  await i18n.init({
    lng,
    resources: { [lng]: { translation } },
    interpolation: { escapeValue: false },
  });
  return { t: i18n.t, translation };
}

for (const lng of ["de", "en", "es", "fr", "ja", "ko", "ru", "zh"]) {
  test(`${lng}: suggests a smaller model, and the GPU setting only while it is on`, async () => {
    const { t, translation } = await loadLocale(lng);
    const { settings, errorDialog } = translation;
    const described = { title: TITLE, message: STATE_ERROR };

    const gpuOn = withWhisperStateHelp(described, true, t);
    assert.equal(gpuOn.title, TITLE);
    assert.equal(gpuOn.detail, STATE_ERROR);
    assert.match(gpuOn.message, /Whisper/);
    assert.ok(gpuOn.message.includes(settings.gpu.title), gpuOn.message);
    assert.ok(gpuOn.message.includes(settings.title), gpuOn.message);
    assert.doesNotMatch(gpuOn.message, /\$t|\{\{/);

    const gpuOff = withWhisperStateHelp(described, false, t);
    assert.equal(gpuOff.title, TITLE);
    assert.equal(gpuOff.detail, STATE_ERROR);
    assert.equal(gpuOff.message, errorDialog.whisperState.smallerModel);
    assert.match(gpuOff.message, /Whisper/);
    assert.doesNotMatch(gpuOff.message, /GPU/);
  });
}

test("leaves every other error as it was", async () => {
  const { t } = await loadLocale("en");
  for (const message of [
    "Transcription failed: failed to open model: Failed to create a new whisper context.",
    "Transcription failed: failed to create state: disk full",
    "Transcription failed: Moonshine transcription failed: out of memory",
    TITLE,
  ]) {
    const described = { title: TITLE, message, detail: "from the editor" };
    assert.deepEqual(withWhisperStateHelp(described, true, t), described);
  }
});
