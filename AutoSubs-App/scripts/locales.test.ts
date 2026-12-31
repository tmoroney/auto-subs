import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

type Catalog = { [key: string]: string | Catalog };

const root = new URL("../src/i18n/locales/", import.meta.url);
const pluralSuffix = /_(zero|one|two|few|many|other)$/;

function readKeys(locale: string): Set<string> {
  const keys = new Set<string>();
  const walk = (catalog: Catalog, prefix: string) => {
    for (const [key, value] of Object.entries(catalog)) {
      if (typeof value === "string") keys.add(prefix + key);
      else walk(value, `${prefix}${key}.`);
    }
  };
  walk(JSON.parse(readFileSync(new URL(`${locale}/translation.json`, root), "utf8")), "");
  return keys;
}

const english = readKeys("en");
const locales = readdirSync(root, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "en")
  .map((entry) => entry.name);

for (const locale of locales) {
  test(`${locale} translates every English key`, () => {
    // The plural forms this language uses for everyday counts: only `other` in
    // Japanese, but `one`, `few` and `many` in Russian.
    const rules = new Intl.PluralRules(locale);
    const forms = new Set(Array.from({ length: 101 }, (_, count) => rules.select(count)));
    const needed = new Set<string>();
    for (const key of english) {
      const base = key.replace(pluralSuffix, "");
      if (base === key) needed.add(key);
      else for (const form of forms) needed.add(`${base}_${form}`);
    }
    const translated = readKeys(locale);
    assert.deepEqual([...needed].filter((key) => !translated.has(key)), []);
  });
}
