import type { Word } from "./types.ts";

/** Folds case, spacing, hyphens and the usual umlaut spellings, so "Fussstuetze" matches "Fußstütze". */
export function normalize(text: string): string {
  return text.normalize("NFC").toLowerCase()
    .replaceAll("ä", "ae").replaceAll("ö", "oe").replaceAll("ü", "ue").replaceAll("ß", "ss")
    .replace(/[\s\-–.,!?]+/g, "");
}

const meanings = (w: Word) => w.english.split("/").map((m) => m.trim().toLowerCase());

/** Whether two words could both be right for the same English prompt. */
export const sameMeaning = (a: Word, b: Word) => {
  const other = new Set(meanings(b));
  return meanings(a).some((m) => other.has(m));
};

/** Accepts the word with or without its article, but never with a wrong one. */
export function isTypedAnswerCorrect(input: string, word: Word, all: readonly Word[]): boolean {
  const given = normalize(input);
  return all.filter((w) => w.id === word.id || sameMeaning(w, word)).some((w) => {
    const german = normalize(w.german);
    return given === german || given === normalize(w.article === "plural" ? "die" : w.article) + german;
  });
}
