import * as React from "react";
import { ArrowRight, ChevronsUpDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { PillButton } from "@/components/kit";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { LanguageSelector } from "@/components/settings/language-selector";
import { useSettingsStore } from "@/stores/settings-store";
import { languages, translateLanguages } from "@/lib/languages";

export function LanguageButton({ className }: { className?: string } = {}) {
  const { t } = useTranslation();
  const language = useSettingsStore((s) => s.language);
  const targetLanguage = useSettingsStore((s) => s.targetLanguage);
  const translate = useSettingsStore((s) => s.translate);
  const [open, setOpen] = React.useState(false);

  const sourceLanguageLabel =
    language === "auto"
      ? t("actionBar.common.auto")
      : languages.find((l) => l.value === language)?.label ??
        language;

  const targetLanguageLabel =
    translateLanguages.find((l) => l.value === targetLanguage)
      ?.label ?? targetLanguage;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <PillButton
          variant="ghost"
          size="lg"
          className={cn("w-full min-w-0 select-none justify-start rounded-lg bg-muted/30 pl-4 pr-3 dark:bg-muted", className)}
        >
          <span className="flex min-w-0 items-center gap-2 overflow-hidden">
            <span className="min-w-0 truncate text-[13px] leading-5">
              {sourceLanguageLabel}
            </span>
            {translate ? (
              <>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate text-[13px] leading-5">
                  {targetLanguageLabel}
                </span>
              </>
            ) : null}
          </span>
          <ChevronsUpDown aria-hidden="true" className="ml-auto size-3.5 shrink-0 text-muted-foreground" />
        </PillButton>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="center" side="top">
        <LanguageSelector />
      </PopoverContent>
    </Popover>
  );
}
