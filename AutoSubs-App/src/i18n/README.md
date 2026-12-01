# UI copy and translations

- Add and remove keys in all eight `locales/<lang>/translation.json` files in the same change: `de`, `en`, `es`, `fr`, `ja`, `ko`, `ru`, `zh`.
- Edit the eight files with a script to keep them in sync. Preserve UTF-8, two-space indentation, and a trailing newline.
- For compact UI (settings rows, toggles, buttons, badges, and menus), keep titles at 25 characters or fewer and descriptions at 60 or fewer in every locale. Translate to fit rather than translating literally. Long-form dialog text, errors, and onboarding can exceed the budget.
- Settings descriptions use balanced wrapping and line clamping: long copy can split into two short lines or lose its ending to an ellipsis.
- Write for non-technical editors. Refer to another feature by its localized title, and use commas, periods, or parentheses instead of em or en dashes.

## Check edited copy

From `AutoSubs-App/`, pass the added or edited dotted keys to this check. It prints each locale's character count and flags missing keys and dashes. Compare counts to the budget for each key.

```bash
python3 - settings.exampleTitle settings.exampleDescription <<'PY'
import json
import sys
from pathlib import Path

for path in sorted(Path("src/i18n/locales").glob("*/translation.json")):
    catalog = json.loads(path.read_text(encoding="utf-8"))
    for key in sys.argv[1:]:
        value = catalog
        for part in key.split("."):
            value = value.get(part) if isinstance(value, dict) else None
        if not isinstance(value, str):
            print(f"{path.parent.name} MISSING {key}")
            continue
        dash = " (dash)" if "\u2013" in value or "\u2014" in value else ""
        print(f"{path.parent.name} {len(value):3} {key}{dash}")
PY
```
