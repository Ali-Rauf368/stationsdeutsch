import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Vocabulary, Word } from "../shared/types.ts";

export const vocabulary: Vocabulary = JSON.parse(
  readFileSync(join(import.meta.dirname, "data/vocabulary.json"), "utf8"),
);
const byId = new Map(vocabulary.words.map((w) => [w.id, w]));
const categoryIds = new Set(vocabulary.categories.map((c) => c.id));

export const findWord = (id: number): Word | undefined => byId.get(id);
export const isCategory = (id: string) => categoryIds.has(id);
export const wordsIn = (category?: string) =>
  category ? vocabulary.words.filter((w) => w.category === category) : vocabulary.words;
