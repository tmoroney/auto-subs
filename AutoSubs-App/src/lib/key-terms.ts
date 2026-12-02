export const KEY_TERM_SEPARATOR = /[,\r\n\u3001\uff0c]/;

export function appendKeyTerms(terms: string[], text: string): string[] {
  const next = [...terms];
  const seen = new Set(terms.map((term) => term.toLowerCase()));
  for (const item of text.split(KEY_TERM_SEPARATOR)) {
    const term = item.trim().replace(/\s+/g, " ");
    const key = term.toLowerCase();
    if (!term || seen.has(key)) continue;
    next.push(term);
    seen.add(key);
  }
  return next;
}

export function buildVocabularyPrompt(terms: string[], savedContext: string): string | undefined {
  return [savedContext.trim(), terms.join(", ")].filter(Boolean).join("\n") || undefined;
}
