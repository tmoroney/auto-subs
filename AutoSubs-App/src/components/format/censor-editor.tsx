import * as React from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { BUILT_IN_CENSOR_LISTS } from "@/censor/built-in-lists";
import { useSettingsStore } from "@/stores/settings-store";
import type { CensorStyle } from "@/types";

/**
 * Which words to censor and how: the built-in word lists, the user's own
 * words, and the censor style. Turning on a list or adding a word turns
 * censoring on, since that is plainly what the user wants.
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
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="censor-style" className="text-sm">
          {t("actionBar.censor.styleTitle")}
        </Label>
        <Select
          value={censorStyle}
          onValueChange={(value: CensorStyle) => updateSetting("censorStyle", value)}
        >
          <SelectTrigger id="censor-style" className="h-8 w-auto min-w-0 bg-background text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            <SelectItem value="middle">{t("actionBar.censor.styleMiddle")}</SelectItem>
            <SelectItem value="whole">{t("actionBar.censor.styleWhole")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {t("actionBar.censor.lists")}
        </span>
        {BUILT_IN_CENSOR_LISTS.map((list) => {
          const isActive = (activeCensorLists ?? []).includes(list.id);
          return (
            <div key={list.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">{list.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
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
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {t("actionBar.censor.customSection")}
        </span>
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!canAdd) return;
            updateSetting("censoredWords", [...words, trimmed]);
            if (!enableCensor) updateSetting("enableCensor", true);
            setNewWord("");
          }}
        >
          <Input
            value={newWord}
            onChange={(e) => setNewWord(e.target.value)}
            placeholder={t("actionBar.censor.inputPlaceholder")}
            className="h-8 flex-1 bg-background text-sm"
          />
          <Button type="submit" size="sm" className="h-8" disabled={!canAdd}>
            {t("common.add")}
          </Button>
        </form>
        {words.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {words.map((word) => (
              <Badge
                key={word}
                variant="secondary"
                className="gap-1 bg-background py-0.5 pl-2 pr-1 text-xs font-normal"
              >
                {word}
                <button
                  type="button"
                  className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label={`${t("common.delete")}: ${word}`}
                  onClick={() =>
                    updateSetting(
                      "censoredWords",
                      words.filter((w) => w !== word),
                    )
                  }
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
