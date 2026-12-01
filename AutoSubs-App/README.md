# AutoSubs App

A cross-platform desktop app for generating subtitles with speaker diarization, translation, DaVinci Resolve integration, and Adobe Premiere Pro / After Effects integration via the bundled CEP extension — powered by AI transcription models running locally on your machine.

## Documentation

- **[CLI Guide](../CLI.md)** - Command-line interface reference
- **[Contributing Guide](../CONTRIBUTING.md)** - Development setup and contribution workflow
- **[AGENTS.md](../AGENTS.md)** - AI agent context with architecture gotchas and bridge details
- **[Resolve Integration](../Resolve-Integration/README.md)** - DaVinci Resolve integration architecture and development
- **[Adobe Extension](../Adobe-Extension/README.md)** - Adobe Premiere Pro/After Effects integration details

## Tech Stack

- **Frontend:** React + TypeScript (Vite)
- **Desktop Framework:** Tauri 2
- **Backend:** Rust (async via Tokio)
- **Transcription:** Whisper, Parakeet, Moonshine (via whisper-rs / ONNX Runtime)
- **Speaker Diarization:** Pyannote
- **Translation:** Google Translate API
- **Audio Processing:** FFmpeg (bundled sidecar)

## Architecture Overview

```mermaid
graph TB
    subgraph Frontend ["Frontend (React + TypeScript)"]
        UI[UI Components]
        CTX[State Contexts<br><i>Transcript, Models, Progress,<br>Settings, Integrations</i>]
        UI <--> CTX
    end

    subgraph Tauri ["Tauri Bridge"]
        IPC[IPC Commands + Events]
    end

    subgraph Backend ["Rust Backend"]
        API[Tauri Command Handlers]
        AP[Audio Preprocessor]
        API --> AP
    end

    subgraph Engine ["Transcription Engine Crate"]
        direction TB
        EM[Engine Manager]
        EM --> W[Whisper]
        EM --> P[Parakeet]
        EM --> M[Moonshine]
        EM --> D[Pyannote Diarization]
        EM --> FMT[Formatter<br><i>line breaking, timing, CPS</i>]
        EM --> TR[Translator]
    end

    subgraph External ["External"]
        FF[FFmpeg Sidecar]
        HF[HuggingFace Hub<br><i>model downloads</i>]
    end

    subgraph Resolve ["DaVinci Resolve-Integration (Optional)"]
        LUA[AutoSubs.lua Script]
    end

    subgraph Adobe ["Adobe Integration (Optional)"]
        WS[Adobe Bridge + Extension<br><i>WebSocket :8185</i>]
        PR[Premiere Pro]
        AE[After Effects]
        WS --> PR
        WS --> AE
    end

    Frontend <--> Tauri
    Tauri <--> Backend
    Backend --> Engine
    AP --> FF
    Engine --> HF
    LUA <-.-> Tauri
    Backend <--> WS
```

**How a transcription works end-to-end:**
1. User selects a file and clicks Transcribe
2. Rust backend preprocesses audio via FFmpeg (normalization, format conversion)
3. Transcription engine runs the chosen AI model (Whisper / Parakeet / Moonshine) locally
4. Optionally runs Pyannote for speaker diarization and Google Translate for translation
5. Formatter applies line-breaking, timing constraints, and language-specific rules
6. Results stream back to the UI in real time; user edits and exports

---

## Key Directories

| Directory | Purpose |
|---|---|
| `src/` | React frontend: components, contexts, hooks, and helpers in `lib/` |
| `src/components/` | UI organized by what's on screen: `panes/` (setup, source, running, queue, subtitles, output), `shared/`, `dialogs/`, and `kit/` (the shared controls) |
| `src/contexts/` | Global state management (transcript, progress, models, settings, editor integrations) |
| `src-tauri/src/` | Rust backend — Tauri commands, audio preprocessing, logging |
| `src-tauri/crates/transcription-engine/` | Core engine — transcription, diarization, formatting, translation |
| `src-tauri/crates/transcription-engine/src/engines/` | Model-specific implementations (Whisper, Parakeet, Moonshine) |
| `src-tauri/resources/` | DaVinci Resolve Lua script, Adobe CEP extension resources, and subtitle templates |

## Finding UI Code

`src/components/` follows the screen:

| Folder | What's in it |
|---|---|
| `panes/setup/` | The left pane: transcription settings, Format, Speakers, models (`setup-pane.tsx`) |
| `panes/source/` | The right pane before a run: Timeline/File, file list, Generate (`source-pane.tsx`) |
| `panes/running/` | The right pane during a run (`running-pane.tsx`) |
| `panes/queue/` | The right pane for a batch of files (`queue-pane.tsx`) |
| `panes/subtitles/` | The right pane after a run: search, subtitle list (`subtitles-pane.tsx`) |
| `panes/output/` | The captions page: style, presets, send to timeline (`output-pane.tsx`) |
| `shared/` | Pieces several panes use: pane header, editor picker, export and history popovers |
| `dialogs/` | Modal windows |
| `kit/` | The controls everything is built from, styled in `kit/styles/` (one CSS file per control) |

**Region names.** Each pane's main areas carry a `data-region` attribute named `<pane>-<area>`, such as `source-actions` (the Generate button row), `subtitles-search` or `setup-format`. To find the code for something on screen:

1. Run `npm run dev` (or `npm run dev:frontend` for the browser).
2. Press **Alt+R** (Option+R on macOS). Every region gets a dashed outline, and the one under the pointer shows its path, e.g. `setup-pane › setup-body › setup-format`.
3. Search the code for the last name in the path.

Spacing *between* things usually lives on the region itself (its `gap` or padding), and the look of a control lives in its file in `kit/styles/` (`buttons.css`, `segmented.css`, `popups.css` and so on). When you add a new area, give it a name in the same pattern. The names are for finding code only, so don't style or select on them.

**Controls and sizes.** Build with the kit (`@/components/kit`) and size controls with their `size` prop (`sm` 28px, `md` 32px, `lg` 40px, and `xl` 48px for a pane's main action) rather than height classes, so a row of controls lines up. The heights are the `--control-*` variables in `kit/styles/tokens.css`. Transitions use the `--motion-*` durations and easing in the same file, never a hard-coded `ms` value, so every popup opens at the same pace. Popover triggers open on press, like menus. `#kit` in `npm run dev:frontend` shows every control at every size.

**Checking UI changes.** In a plain browser the app itself doesn't render, because it needs Tauri's APIs. `/#kit` (`src/dev/kit-preview.tsx`) does: it shows the kit controls, the control size chart and the format and source sections with sample data, in light and dark. Anything that needs the backend (dialogs, menus, panes) needs `npm run dev`. When you add or change a kit control, add it to `#kit`.

**Building kit controls.** Kit controls wrap ui-sdk parts imported from their entries (`@ui-sdk/react/menu`, docs in `node_modules/@ui-sdk/react/docs/`) and are styled in `kit/styles/` by class and `data-slot` attributes. A new control gets its own CSS file there, imported from `kit.css`. Turn a button into a trigger with `render={<PillButton />}` (there's no `asChild`), use `onSelect` on menu items, and `toast` from `@ui-sdk/react/toast`. Don't add a second component library or a `components/ui` folder.

## Model Cache Location

AI transcription models are downloaded to the app's cache directory. The location varies by platform:

- **macOS**: `~/Library/Caches/com.autosubs/models`
- **Linux**: `~/.cache/com.autosubs/models` (or `$XDG_CACHE_HOME/com.autosubs/models` if set)
- **Windows**: `%LOCALAPPDATA%\com.autosubs\models` (typically `C:\Users\{username}\AppData\Local\com.autosubs\models`)

The cache directory is automatically created on first model download. Models can be managed through the app's model selection UI.

## Development

For development setup, build commands, and platform-specific prerequisites, see the **[Contributing Guide](../CONTRIBUTING.md)**.

## Detailed Documentation

For in-depth architecture docs, component breakdowns, and to ask questions about the codebase, visit **[AutoSubs on DeepWiki](https://deepwiki.com/tmoroney/auto-subs)** — it provides detailed documentation with agentic search and Q&A.
