import * as React from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AddItemInput, IconButton, RemovablePill } from "@/components/kit";
import { appendKeyTerms, KEY_TERM_SEPARATOR } from "@/lib/key-terms";
import { migrateCustomPrompt } from "@/lib/transcription";

export function KeyTermsEditor({
  terms,
  onChange,
  savedContext,
  onRemoveSavedContext,
}: {
  terms: string[];
  onChange: (terms: string[]) => void;
  savedContext: string;
  onRemoveSavedContext: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = React.useState("");
  const input = React.useRef<HTMLInputElement>(null);
  const descriptionId = React.useId();
  const context = migrateCustomPrompt(savedContext).trim() || savedContext.trim();

  function add(text: string) {
    const next = appendKeyTerms(terms, text);
    if (next.length !== terms.length) onChange(next);
  }

  return (
    <div className="flex flex-col gap-2">
      <p id={descriptionId} className="text-xs text-muted-foreground">
        {t("actionBar.keyTerms.description")}
      </p>
      <AddItemInput
        size="md"
        ref={input}
        aria-label={t("actionBar.keyTerms.title")}
        aria-describedby={descriptionId}
        placeholder={t("actionBar.keyTerms.placeholder")}
        value={draft}
        onValueChange={setDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
        }}
        onPaste={(event) => {
          const text = event.clipboardData.getData("text");
          if (!KEY_TERM_SEPARATOR.test(text)) return;
          event.preventDefault();
          add(text);
        }}
        addLabel={t("common.add")}
        canAdd={Boolean(draft.trim())}
        onAdd={() => {
          add(draft);
          setDraft("");
          input.current?.focus();
        }}
      />
      {terms.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5">
          {terms.map((term) => (
            <li key={term} className="flex min-w-0 max-w-full">
              <RemovablePill
                text={term}
                removeLabel={t("actionBar.keyTerms.remove", { term })}
                onRemove={() => {
                  onChange(terms.filter((item) => item !== term));
                  input.current?.focus();
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {context && (
        <div className="flex items-start gap-2 border-t border-border pt-2 text-xs">
          <div className="min-w-0 flex-1">
            <p>{t("actionBar.keyTerms.savedContext")}</p>
            <p className="whitespace-pre-wrap break-words text-muted-foreground">{context}</p>
          </div>
          <IconButton
            size="xs"
            variant="bare"
            label={t("actionBar.keyTerms.remove", { term: t("actionBar.keyTerms.savedContext") })}
            onClick={() => {
              onRemoveSavedContext();
              input.current?.focus();
            }}
          >
            <X size={12} aria-hidden="true" />
          </IconButton>
        </div>
      )}
    </div>
  );
}
