import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Node needs the file extension that the Adobe bundle resolves automatically.
const loader = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === "../lib/log" ? "../lib/log.ts" : specifier, context);
  },
});
const { exportSequenceAudio } = await import("../../Adobe-Extension/src/jsx/ppro/ppro.ts");
loader.deregister();

test("Premiere audio exports start at zero for an unset In point and retain marked offsets", (t) => {
  const project = { activeSequence: {} };
  const originalFile = globalThis.File;
  Object.assign(globalThis, {
    $: { writeln() {} },
    app: { project, enableQE() {} },
    qe: { project: { getActiveSequence: () => ({ numAudioTracks: 0 }) } },
    File: class { exists = true; fsName = "audio.epr"; },
  });
  t.after(() => {
    globalThis.File = originalFile;
    for (const key of ["$", "app", "qe"]) Reflect.deleteProperty(globalThis, key);
  });

  const ticks = (seconds: number) => String(seconds * 254016000000);
  function offset(point: unknown, start = 0, legacy = false) {
    project.activeSequence = {
      name: "test", zeroPoint: ticks(start), exportAsMediaDirect: () => true,
      [legacy ? "getInPoint" : "getInPointAsTime"]: () => point,
    };
    const result = JSON.parse(exportSequenceAudio("/tmp", "[]", "inout", "audio.epr"));
    assert.equal(result.success, true, result.error);
    return result.timeOffsetSeconds;
  }

  assert.equal(offset({ ticks: ticks(-400000) }), 0);
  assert.equal(offset({ seconds: -400000 }, 3600), 0);
  assert.equal(offset(-400000, 0, true), 0);
  assert.equal(offset(ticks(-400000), 0, true), 0);
  assert.equal(offset({ ticks: ticks(3612.5) }, 3600), 12.5);
  assert.equal(offset("7.25", 0, true), 7.25);
});
