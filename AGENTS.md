# AutoSubs agent guide

AutoSubs is a local-first Tauri v2 app (React + Rust) for generating subtitles. It runs standalone or integrates with DaVinci Resolve and Adobe Premiere Pro / After Effects.

## How the app fits together

Paths below are relative to `AutoSubs-App/` unless noted.

- **Desktop shell:** React runs in a Tauri webview, not against a web server API. Start in `src/App.tsx` for pane routing, `src/contexts/` for app workflows, and `src-tauri/src/main.rs` for the production IPC command registry.
- **Transcription:** `TranscriptionRunContext.tsx` uses a local file or asks the active editor to export timeline audio. Both paths call the same `transcribe_audio` command (`transcription_api.rs`), which runs the native `transcription-engine` crate. Tauri events carry progress and draft segments; the command returns the final transcript. The editor exports audio and receives captions; it does not run the models.
- **CLI:** `autosubs <file>` runs the same binary headlessly, without the React UI or an editor; no arguments launches the desktop app. The CLI entry point is `src-tauri/src/cli.rs`. On macOS and Windows, **Settings > Command line** optionally adds the command to `PATH`; Linux packages already put it there. See the [CLI guide](CLI.md).
- **Resolve:** `src/api/resolve-api.ts` calls `resolve_bridge.rs`, which exchanges files with sandboxed Lua (`resources/modules/autosubs_core.lua` under `src-tauri/`). There is no socket server. Start the launcher from Resolve's Workspace > Scripts once per Resolve session; restarting AutoSubs does not restart the resident Lua loop.
- **Adobe:** `src/api/adobe-api.ts` calls `adobe_bridge.rs`, the app's loopback WebSocket server on `8185`. The CEP panel in `Adobe-Extension/` at the repo root is the client and calls scripts inside the editor. For connection issues, check that the panel is running as well as the desktop app.

## Directory map

```text
.
|-- AutoSubs-App/
|   |-- src/                         React desktop UI
|   |   |-- api/                     Editor IPC adapters
|   |   |-- components/
|   |   |   |-- kit/                 AutoSubs controls built on ui-sdk
|   |   |   `-- panes/               Screen and pane components
|   |   |-- contexts/                App workflows and state
|   |   `-- i18n/                    UI translations
|   `-- src-tauri/
|       |-- src/                     Rust commands and editor bridges
|       |-- crates/                  Native transcription and diarization
|       `-- resources/modules/       Lua that runs inside Resolve
|-- Adobe-Extension/                 CEP panel and Adobe host scripts
`-- Resolve-Integration/             Fusion macro and Resolve integration docs
```

## Development

- In `AutoSubs-App/`: `npm install`; `npm run dev` selects the platform's Cargo features. Use `npm run dev:frontend` for browser-only work (only `/#kit` renders without Tauri), `npm run build:web` to type-check and build the frontend, and `npm test` for the Node tests.
- In `Adobe-Extension/`: `npm install` and `npm run build` for the CEP extension.
- For Resolve Lua, parse without executing: `luajit -bl <file> /dev/null`. Install the dev launcher with `npm run setup-resolve` from `AutoSubs-App/`.
- For prerequisites and native builds, see [CONTRIBUTING.md](CONTRIBUTING.md#dev-setup).

## Rules that are easy to miss

- Propagate native engine errors as Rust `Result`s so Tauri can reject the frontend call rather than crash.
- For any UI change, use the [ui-sdk skill](.claude/skills/ui-sdk/SKILL.md). ui-sdk supplies interaction primitives such as keyboard navigation, focus, and popup dismissal; AutoSubs builds its own styled controls on top in `src/components/kit/`. Reuse those controls and their `size` prop instead of reimplementing behavior. Use `data-region` to find UI code, not to style it.
- Add or remove UI translation keys in all eight locales together. For compact UI, cap titles at 25 characters and descriptions at 60 in every locale. Use plain language and no em or en dashes.
- Resolve caption logic must handle both the bundled Fusion macro and user-supplied Text+ / Fusion titles. Use `src/lib/caption-style.ts` for what the app sends and `caption_style.lua` for what Resolve applies; don't branch separately in send, restyle, and preview. Fusion owns style editing; skip unknown preset keys rather than adding migrations.

## Read only what applies

- React layout, component kit, Alt+R region finder: [Finding UI code](AutoSubs-App/README.md#finding-ui-code).
- UI copy and locale checks: [Translation guide](AutoSubs-App/src/i18n/README.md).
- For AutoSubs Resolve integration work, read the [Resolve integration guide](Resolve-Integration/README.md#integration-constraints). For Resolve scripting or Fusion authoring, use the [davinci-resolve-fusion skill](.claude/skills/davinci-resolve-fusion/SKILL.md).
- Fusion macros, presets, and previews: [Caption styles](Resolve-Integration/docs/caption-styles.md).
- Adobe panel setup and host scripting: [Adobe extension](Adobe-Extension/README.md).
- Rust engine and app layout: [App architecture](AutoSubs-App/README.md#architecture-overview).
