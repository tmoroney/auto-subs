import * as React from "react";
import { Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Segmented, Switch } from "@/components/kit";
import { BUILT_IN_CENSOR_LISTS } from "@/censor/built-in-lists";
import { useSettingsStore } from "@/stores/settings-store";
import type { CensorStyle } from "@/types";

/**
 * Which words to censor and how: the built-in word lists, the user's own
 * words, and the censor style. Turning on a list or adding a word turns
 * censoring on, since that is plainly what the user wants. Rows follow the
 * expanded-row pattern (see setting-rows.tsx): a sans title with a muted
 * description underneath, control on the right.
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
    <div className="flex flex-col gap-4 rounded-[14px] bg-muted p-3.5">
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">{t("actionBar.censor.styleTitle")}</span>
        <Segmented
          aria-label={t("actionBar.censor.styleTitle")}
          value={censorStyle}
          onValueChange={(value: CensorStyle) => updateSetting("censorStyle", value)}
          options={[
            {
              value: "middle",
              label: <span className="font-mono">H***o</span>,
              "aria-label": t("actionBar.censor.styleMiddle"),
            },
            {
              value: "whole",
              label: <span className="font-mono">*****</span>,
              "aria-label": t("actionBar.censor.styleWhole"),
            },
          ]}
        />
      </div>

      {BUILT_IN_CENSOR_LISTS.map((list) => {
        const isActive = (activeCensorLists ?? []).includes(list.id);
        return (
          <div key={list.id} className="flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <span className="block truncate text-sm font-medium">{list.name}</span>
              <p className="text-xs text-muted-foreground">
                {t("actionBar.censor.listWordCount", { count: list.words.length })}
              </p>
            </div>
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
          </div>
        );
      })}

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">{t("actionBar.censor.customSection")}</span>
        {words.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {words.map((word) => (
              <span
                key={word}
                className="inline-flex h-7 items-center gap-1 rounded-full bg-background pl-3 pr-1.5 text-xs"
              >
                {word}
                <button
                  type="button"
                  className="flex size-4 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
                  aria-label={`${t("common.delete")}: ${word}`}
                  onClick={() =>
                    updateSetting(
                      "censoredWords",
                      words.filter((w) => w !== word),
                    )
                  }
                >
                  <X size={11} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}
        <form
          className="flex h-8 items-center gap-1 rounded-full bg-background pl-3.5 pr-1 focus-within:outline focus-within:outline-2 focus-within:outline-signal"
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
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <button
            type="submit"
            disabled={!canAdd}
            aria-label={t("common.add")}
            className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            <Plus size={13} aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
