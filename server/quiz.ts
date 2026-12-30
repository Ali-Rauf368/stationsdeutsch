import { randomInt, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { isTypedAnswerCorrect, sameMeaning } from "../shared/answers.ts";
import { QUIZ_MODES, withArticle, type Quiz, type QuizAnswer, type QuizMode, type QuizQuestion, type Word } from "../shared/types.ts";
import { transaction } from "./db.ts";
import { HttpError } from "./errors.ts";
import { categoryFilter } from "./study.ts";
import { findWord, vocabulary, wordsIn } from "./vocabulary.ts";

const KEEP_QUIZZES = 200;
const createBody = z.object({ mode: z.enum(QUIZ_MODES), category: categoryFilter, count: z.number().int().min(5).max(30).default(10) });
const answerBody = z.object({ position: z.number().int().min(0).max(29), answer: z.string().max(200) });

function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** Two words may share a question only if exactly one of them can be right. */
const conflicts = (a: Word, b: Word) => a.german === b.german || a.picture === b.picture || sameMeaning(a, b);

/** Three wrong options, from the same category where possible so they are plausible. */
export function distractors(word: Word): Word[] {
  const others = shuffle(vocabulary.words);
  const candidates = [...others.filter((w) => w.category === word.category), ...others.filter((w) => w.category !== word.category)];
  const chosen: Word[] = [];
  for (const candidate of candidates) {
    if ([word, ...chosen].some((w) => conflicts(w, candidate))) continue;
    chosen.push(candidate);
    if (chosen.length === 3) break;
  }
  return chosen;
}

const solutionFor = (mode: QuizMode, w: Word) =>
  mode === "german" || mode === "listening" ? w.english : mode === "article" ? (w.article === "plural" ? "die" : w.article) : withArticle(w);

export function buildQuestion(mode: QuizMode, word: Word, position: number): QuizQuestion {
  switch (mode) {
    case "picture":
      return { position, wordId: word.id, prompt: "", options: shuffle([word, ...distractors(word)]).map(withArticle) };
    case "german":
    case "listening":
      return { position, wordId: null, prompt: withArticle(word), options: shuffle([word, ...distractors(word)]).map((w) => w.english) };
    case "article":
      return { position, wordId: word.id, prompt: word.german, options: ["der", "die", "das"] };
    case "typing":
      return { position, wordId: word.id, prompt: word.english, options: null };
  }
}

export function quizRoutes(db: DatabaseSync, clock: () => number) {
  return async function routes(app: FastifyInstance) {
    app.post("/api/quizzes", async (request, reply) => {
      const { mode, category, count } = createBody.parse(request.body);
      // Plural nouns always take "die", so they teach nothing in an article quiz.
      const pool = wordsIn(category).filter((w) => mode !== "article" || w.article !== "plural");
      const words = shuffle(pool).slice(0, count);
      const quiz: Quiz = { id: randomUUID(), mode, questions: words.map((w, i) => buildQuestion(mode, w, i)) };
      transaction(db, () => {
        db.prepare("INSERT INTO quizzes (id, user_id, mode, created_at) VALUES (?, ?, ?, ?)").run(quiz.id, request.user.id, mode, clock());
        const insert = db.prepare("INSERT INTO quiz_questions (quiz_id, position, word_id) VALUES (?, ?, ?)");
        words.forEach((w, i) => insert.run(quiz.id, i, w.id));
        db.prepare(
          "DELETE FROM quizzes WHERE user_id = ? AND id NOT IN (SELECT id FROM quizzes WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)",
        ).run(request.user.id, request.user.id, KEEP_QUIZZES);
      });
      return reply.code(201).send(quiz);
    });

    app.post("/api/quizzes/:id/answers", async (request): Promise<QuizAnswer> => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const { position, answer } = answerBody.parse(request.body);
      const row = db.prepare(
        `SELECT z.mode, q.word_id AS wordId, q.correct FROM quizzes z JOIN quiz_questions q ON q.quiz_id = z.id
         WHERE z.id = ? AND z.user_id = ? AND q.position = ?`,
      ).get(id, request.user.id, position) as { mode: QuizMode; wordId: number; correct: number | null } | undefined;
      const word = row && findWord(row.wordId);
      if (!row || !word) throw new HttpError(404, "Question not found");
      const solution = solutionFor(row.mode, word);
      // Only the first answer counts. A repeat gets the stored result.
      const correct = row.correct !== null
        ? row.correct === 1
        : row.mode === "typing" ? isTypedAnswerCorrect(answer, word, vocabulary.words) : answer === solution;
      db.prepare("UPDATE quiz_questions SET correct = ? WHERE quiz_id = ? AND position = ? AND correct IS NULL").run(correct ? 1 : 0, id, position);
      return { correct, solution, wordId: word.id };
    });
  };
}
