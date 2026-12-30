// Rebuilds server/data/vocabulary.json and web/public/images from the source PDF.
// Usage: node scripts/extract-vocabulary.mjs <file.pdf>   (needs poppler-utils)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const pdf = process.argv[2];
if (!pdf) throw new Error("Usage: node scripts/extract-vocabulary.mjs <file.pdf>");
const root = join(import.meta.dirname, "..");
const imagesOut = join(root, "web/public/images");
const check = (ok, message) => { if (!ok) throw new Error(message); };

const CATEGORIES = [
  ["basics", 1, 70, "Basic equipment & body care"],
  ["mobility", 71, 85, "Mobility & walking aids"],
  ["furniture", 86, 100, "Hospital furniture"],
  ["examination", 101, 115, "Examination supplies"],
  ["care", 116, 130, "More care items"],
  ["devices", 131, 145, "Medical devices"],
  ["medication", 146, 160, "Medication & supplies"],
  ["wounds", 161, 175, "Wound care & dressings"],
  ["hygiene", 176, 190, "Hygiene & protection"],
  ["laboratory", 191, 205, "Laboratory & diagnostics"],
  ["ward", 206, 220, "More ward items"],
];

// The PDF has no articles. These were added by hand; everything not listed is "die".
const ARTICLES = {
  der: [5, 18, 23, 24, 25, 30, 31, 38, 40, 53, 58, 59, 60, 64, 69, 71, 72, 73, 75, 78, 82, 85, 87, 88, 89, 90, 91, 96, 97,
    98, 99, 104, 105, 109, 111, 116, 119, 120, 121, 136, 139, 140, 142, 143, 145, 147, 148, 149, 152, 154, 155, 156, 158,
    159, 167, 166, 168, 170, 171, 174, 175, 176, 177, 178, 181, 185, 186, 187, 188, 192, 193, 195, 196, 199, 206, 207, 208,
    211, 212, 213, 215, 216],
  das: [7, 8, 12, 14, 20, 26, 27, 29, 33, 34, 41, 43, 44, 45, 46, 50, 55, 76, 77, 80, 83, 86, 114, 115, 128, 129, 130, 131,
    132, 134, 138, 160, 164, 165, 172, 173, 179, 190, 191, 194, 197, 198, 201, 202, 219, 220],
  plural: [2, 17, 21, 22, 47, 68, 74, 106, 117, 126, 127, 133, 137, 183, 200],
};
const articleOf = (id) => Object.keys(ARTICLES).find((a) => ARTICLES[a].includes(id)) ?? "die";
// Adjectives are capitalised in the PDF's list but not after an article.
const LOWERCASE_FIRST = [113, 161];

// Different files that show nearly the same thing. Quizzes must not make people choose between them.
const LOOKALIKES = [
  [1, 121, 125], [2, 17], [11, 161, 162], [18, 185], [24, 191, 192, 193, 195], [26, 28, 29, 30, 130], [41, 42],
  [50, 212, 213], [51, 144], [69, 206, 207, 208], [82, 83, 86], [103, 104, 218], [106, 194, 197],
];

const text = execFileSync("pdftotext", ["-layout", pdf, "-"], { encoding: "utf8" });
const [table, credits] = text.split("Bildnachweise · Image credits");
check(credits, "Image credits section not found");

const words = [];
const headings = new Map();
for (const line of table.split("\n")) {
  const heading = line.match(/^\s*(\d+)–(\d+) · (.+?)\s*$/);
  if (heading) headings.set(Number(heading[1]), heading[3]);
  const row = line.match(/^\s*(\d+)\s{3,}(\S.*?)\s{3,}(\S.*?)\s*$/);
  if (row) words.push({ id: Number(row[1]), german: row[2], english: row[3], drawing: false });
  else if (/^\s*Zeichnung\s*$/.test(line)) words.at(-1).drawing = true;
}
check(words.length === 220 && words.every((w, i) => w.id === i + 1), `Expected words 1–220, got ${words.length}`);

// Long credit lines wrap in the PDF, so glue continuation lines back together first.
const creditLines = [];
for (const raw of credits.split("\n")) {
  const line = raw.trim();
  if (/^\d+\. /.test(line)) creditLines.push(line);
  else if (creditLines.length && line && !line.startsWith("Krankenhaus-Vokabeln")) creditLines.push(creditLines.pop() + line);
}
const sources = new Map();
for (const line of creditLines) {
  const m = line.match(/^(\d+)\. .+ · (https:\/\/commons\.wikimedia\.org\/wiki\/File:\S+)$/);
  check(m, `Unreadable credit: ${line}`);
  sources.set(Number(m[1]), m[2]);
}

const tmp = mkdtempSync(join(tmpdir(), "vocab-"));
try {
  execFileSync("pdfimages", ["-all", pdf, join(tmp, "img")]);
  const files = readdirSync(tmp).sort();
  check(files.length === 220 && files.every((f) => f.endsWith(".jpg")), `Expected 220 JPEGs, got ${files.length}`);
  mkdirSync(imagesOut, { recursive: true });
  const output = words.map((w, i) => {
    check(w.drawing !== sources.has(w.id), `Word ${w.id} needs either a photo credit or a drawing mark`);
    const category = CATEGORIES.find(([, from, to]) => w.id >= from && w.id <= to);
    const file = join(tmp, files[i]);
    copyFileSync(file, join(imagesOut, `${w.id}.jpg`));
    const group = LOOKALIKES.find((ids) => ids.includes(w.id));
    return {
      id: w.id,
      category: category[0],
      article: articleOf(w.id),
      german: LOWERCASE_FIRST.includes(w.id) ? w.german[0].toLowerCase() + w.german.slice(1) : w.german,
      english: w.english,
      // Words with the same picture key look identical, so quizzes never offer them together.
      picture: group ? `group-${group[0]}` : sources.get(w.id) ?? createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16),
      source: sources.get(w.id) ?? null,
    };
  });
  const categories = CATEGORIES.map(([id, from, , english]) => {
    check(headings.has(from), `Heading for ${id} not found`);
    return { id, german: headings.get(from), english };
  });
  writeFileSync(join(root, "server/data/vocabulary.json"), JSON.stringify({ categories, words: output }, null, 1) + "\n");
  console.log(`Wrote ${output.length} words, ${categories.length} categories, ${sources.size} photo credits`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
