import * as React from "react";
import { Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { IconButton, Label, Segmented, Switch } from "@/components/kit";
import { BUILT_IN_CENSOR_LISTS } from "@/censor/built-in-lists";
import { useSettingsStore } from "@/stores/settings-store";
import type { CensorStyle } from "@/types";

/**
 * Which words to censor and how: the censor style, the built-in word lists
 * and the user's own words. Turning on a list or adding a word turns
 * censoring on, since that is plainly what the user wants. Laid out like the
 * format controls above it: a mono label over each control.
 */
export function CensorEditor() {
  const { t } = useTranslation();
  const { enableCensor, activeCensorLists, censoredWords, censorStyle } = useSettingsStore(
    useShallow((s) => ({
      enableCensor: s.enableCensor,
      activeCensorLists: s.activeCensorLists,
      censoredWords: s.censoredWords,
      censorStyle: s.censorStyle,
    })),
  );
  const updateSetting = useSettingsStore((s) => s.updateSetting);
  const [newWord, setNewWord] = React.useState("");

  const words = censoredWords || [];
  const trimmed = newWord.trim();
  const canAdd = Boolean(trimmed) && !words.includes(trimmed);

  return (
    <div className="flex flex-col gap-6 rounded-[22px] border border-border p-4">
      <div className="flex flex-col gap-2.5">
        <Label>{t("actionBar.censor.styleTitle")}</Label>
        <Segmented
          aria-label={t("actionBar.censor.styleTitle")}
          size="lg"
          value={censorStyle}
          onValueChange={(value: CensorStyle) => updateSetting("censorStyle", value)}
          options={[
            {
              value: "middle",
              label: <span className="font-mono tracking-wider">H***o</span>,
              "aria-label": t("actionBar.censor.styleMiddle"),
            },
            {
              value: "whole",
              label: <span className="font-mono tracking-wider">*****</span>,
              "aria-label": t("actionBar.censor.styleWhole"),
            },
          ]}
        />
      </div>

      <div className="flex flex-col gap-2.5">
        <Label>{t("actionBar.censor.lists")}</Label>
        {BUILT_IN_CENSOR_LISTS.map((list) => {
          const isActive = (activeCensorLists ?? []).includes(list.id);
          return (
            <label key={list.id} className="flex cursor-pointer items-center gap-3">
              <span className="min-w-0 flex-1 truncate text-[15px] tracking-tight">{list.name}</span>
              <span className="k-label shrink-0">
                {t("actionBar.censor.listWordCount", { count: list.words.length })}
              </span>
              <Switch
                checked={isActive}
                aria-label={list.name}
                onCheckedChange={(checked: boolean) => {
                  const current = activeCensorLists ?? [];
                  updateSetting(
                    "activeCensorLists",
                    checked ? [...current, list.id] : current.filter((id) => id !== list.id),
                  );
                  if (checked && !enableCensor) updateSetting("enableCensor", true);
                }}
              />
            </label>
          );
        })}
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <Label>{t("actionBar.censor.customSection")}</Label>
          {words.length > 0 && (
            <Label strong>{t("actionBar.censor.listWordCount", { count: words.length })}</Label>
          )}
        </div>
        <form
          className="flex h-11 items-center gap-2 rounded-full border border-border bg-[hsl(var(--slab-raised))] pl-4 pr-1.5 transition-colors focus-within:border-[hsl(var(--signal))]"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canAdd) return;
            updateSetting("censoredWords", [...words, trimmed]);
            if (!enableCensor) updateSetting("enableCensor", true);
            setNewWord("");
          }}
        >
          <input
            value={newWord}
            onChange={(e) => setNewWord(e.target.value)}
            placeholder={t("actionBar.censor.inputPlaceholder")}
            aria-label={t("actionBar.censor.inputPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
          />
          <IconButton type="submit" size="sm" variant={canAdd ? "ink" : "default"} disabled={!canAdd} label={t("common.add")}>
            <Plus size={14} aria-hidden="true" />
          </IconButton>
        </form>
        {words.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {words.map((word) => (
              <span
                key={word}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-[hsl(var(--slab-raised))] pl-3 pr-1 text-[13px]"
              >
                {word}
                <button
                  type="button"
                  className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-[hsl(var(--foreground)/0.06)] hover:text-foreground"
                  aria-label={`${t("common.delete")}: ${word}`}
                  onClick={() =>
                    updateSetting(
                      "censoredWords",
                      words.filter((w) => w !== word),
                    )
                  }
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
