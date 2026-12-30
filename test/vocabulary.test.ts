import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildQuestion, distractors } from "../server/quiz.ts";
import { findWord, vocabulary } from "../server/vocabulary.ts";
import { isTypedAnswerCorrect, sameMeaning } from "../shared/answers.ts";
import { withArticle } from "../shared/types.ts";

const { words, categories } = vocabulary;
const typed = (input: string, id: number) => isTypedAnswerCorrect(input, findWord(id)!, words);

describe("vocabulary data", () => {
  it("has 220 complete words with pictures", () => {
    expect(words).toHaveLength(220);
    const ids = new Set(categories.map((c) => c.id));
    for (const w of words) {
      expect(ids.has(w.category)).toBe(true);
      expect(["der", "die", "das", "plural"]).toContain(w.article);
      expect(existsSync(join(import.meta.dirname, `../web/public/images/${w.id}.jpg`)), `image ${w.id}`).toBe(true);
    }
  });

  // The last part of a German compound decides its gender, which catches slips in the hand-added articles.
  it("gives compounds the article of their last part", () => {
    const heads: Record<string, string> = {
      wagen: "der", beutel: "der", becher: "der", schlauch: "der", verband: "der", spender: "der", stuhl: "der", kittel: "der",
      flasche: "die", maske: "die", schürze: "die", binde: "die", spritze: "die", pumpe: "die", akte: "die", lampe: "die",
      kissen: "das", tuch: "das", laken: "das", gerät: "das", mittel: "das", thermometer: "das", gel: "das", pflaster: "das",
    };
    for (const w of words.filter((x) => x.article !== "plural")) for (const [head, article] of Object.entries(heads)) {
      if (w.german.toLowerCase().endsWith(head) && !w.german.endsWith("Klingel")) expect(`${w.article} ${w.german}`).toBe(`${article} ${w.german}`);
    }
  });
});

describe("quiz questions", () => {
  it("never offer two options that could both be right", () => {
    const problems: string[] = [];
    for (const w of words) for (let round = 0; round < 5; round++) {
      const set = [w, ...distractors(w)];
      if (set.length !== 4) problems.push(`${w.german}: ${set.length} options`);
      set.forEach((a, i) => set.slice(i + 1).forEach((b) => {
        if (a.picture === b.picture || a.german === b.german || sameMeaning(a, b)) problems.push(`${a.german} / ${b.german}`);
      }));
    }
    expect(problems).toEqual([]);
  });

  it("include the right answer among four different options", () => {
    for (const w of words) {
      const picture = buildQuestion("picture", w, 0).options!;
      const german = buildQuestion("german", w, 0).options!;
      expect([new Set(picture).size, new Set(german).size]).toEqual([4, 4]);
      expect(picture.includes(withArticle(w)) && german.includes(w.english)).toBe(true);
    }
  });
});

describe("typed answers", () => {
  it("accept umlaut spellings, any case and an optional article", () => {
    for (const input of ["Fußstütze", "fussstuetze", "die Fußstütze", " DIE  FUSSSTÜTZE ", "Fu\u00dfstu\u0308tze"]) expect(typed(input, 79)).toBe(true);
    expect(typed("ffp2 maske", 4)).toBe(true);
    expect(typed("die Einmalhandschuhe", 2)).toBe(true);
  });
  it("accept a synonym with the same English meaning", () => {
    expect(typed("die Bettpfanne", 8)).toBe(true);
    expect(typed("Rollbrett", 76)).toBe(true);
  });
  it("reject wrong articles, wrong words and empty input", () => {
    for (const input of ["der Fußstütze", "Fußbank", "", "die", "Fußstütz"]) expect(typed(input, 79)).toBe(false);
  });
});
