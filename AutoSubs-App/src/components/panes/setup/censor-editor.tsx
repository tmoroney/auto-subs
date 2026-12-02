import * as React from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { AddItemInput, Label, RemovablePill, Segmented, Switch } from "@/components/kit";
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
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label>{t("actionBar.censor.styleTitle")}</Label>
        <Segmented
          aria-label={t("actionBar.censor.styleTitle")}
          size="md"
          className="!bg-slab"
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

      <div className="flex flex-col gap-2">
        <Label>{t("actionBar.censor.lists")}</Label>
        {BUILT_IN_CENSOR_LISTS.map((list) => {
          const isActive = (activeCensorLists ?? []).includes(list.id);
          return (
            <label key={list.id} className="flex cursor-pointer items-center gap-3">
              <span className="min-w-0 flex-1 truncate text-sm">{list.name}</span>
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

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <Label>{t("actionBar.censor.customSection")}</Label>
          {words.length > 0 && (
            <Label strong>{t("actionBar.censor.listWordCount", { count: words.length })}</Label>
          )}
        </div>
        <AddItemInput
          size="md"
          value={newWord}
          onValueChange={setNewWord}
          placeholder={t("actionBar.censor.inputPlaceholder")}
          aria-label={t("actionBar.censor.inputPlaceholder")}
          addLabel={t("common.add")}
          canAdd={canAdd}
          onAdd={() => {
            updateSetting("censoredWords", [...words, trimmed]);
            if (!enableCensor) updateSetting("enableCensor", true);
            setNewWord("");
          }}
        />
        {words.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {words.map((word) => (
              <RemovablePill
                key={word}
                text={word}
                removeLabel={`${t("common.delete")}: ${word}`}
                onRemove={() => updateSetting("censoredWords", words.filter((w) => w !== word))}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
