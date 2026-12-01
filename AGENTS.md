# AutoSubs agent guide

AutoSubs is a local-first Tauri v2 app (React + Rust) for generating subtitles. It runs standalone or integrates with DaVinci Resolve and Adobe Premiere Pro / After Effects.

## Development

- In `AutoSubs-App/`: `npm install`; `npm run dev` selects the platform's Cargo features. Use `npm run dev:frontend` for browser-only work (only `/#kit` renders without Tauri), `npm run build:web` to type-check and build the frontend, and `npm test` for the Node tests.
- In `Adobe-Extension/`: `npm install` and `npm run build` for the CEP extension.
- For Resolve Lua, parse without executing: `luajit -bl <file> /dev/null`. Install the dev launcher with `npm run setup-resolve` from `AutoSubs-App/`.
- For prerequisites and native builds, see [CONTRIBUTING.md](CONTRIBUTING.md#dev-setup).

## Rules that are easy to miss

- Propagate native engine errors as Rust `Result`s so Tauri can reject the frontend call rather than crash.
- Use shared kit controls and their `size` prop. Use `data-region` to find UI code, not to style it.
- Add or remove UI translation keys in all eight locales together. For compact UI, cap titles at 25 characters and descriptions at 60 in every locale. Use plain language and no em or en dashes.
- Caption logic must handle both the bundled Fusion macro and user-supplied Text+ / Fusion titles. Fusion owns style editing; skip unknown preset keys rather than adding migrations.

## Read only what applies

- React layout, component kit, Alt+R region finder: [Finding UI code](AutoSubs-App/README.md#finding-ui-code).
- UI copy and locale checks: [Translation guide](AutoSubs-App/src/i18n/README.md).
- For AutoSubs Resolve integration work, read the [Resolve integration guide](Resolve-Integration/README.md#integration-constraints). For Resolve scripting or Fusion authoring, use the [davinci-resolve-fusion skill](.claude/skills/davinci-resolve-fusion/SKILL.md).
- Fusion macros, presets, and previews: [Caption styles](Resolve-Integration/docs/caption-styles.md).
- Adobe CEP WebSocket (`8185`): [Adobe extension](Adobe-Extension/README.md).
- Rust engine and app layout: [App architecture](AutoSubs-App/README.md#architecture-overview). CLI work: [CLI guide](CLI.md).
