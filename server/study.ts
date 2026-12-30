import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { addDays, localDate, MASTERED_DAYS, NEW_CARD, schedule, streak, type CardState } from "../shared/schedule.ts";
import { RATINGS, type Rating, type ReviewResult, type Stats, type StudyCard, type StudyQueue, type User } from "../shared/types.ts";
import { transaction } from "./db.ts";
import { HttpError } from "./errors.ts";
import { findWord, isCategory, vocabulary, wordsIn } from "./vocabulary.ts";

const SESSION_SIZE = 20;
export const categoryFilter = z.string().refine(isCategory, "Unknown category").optional();
const reviewBody = z.object({ id: z.uuid(), wordId: z.number().int(), rating: z.enum(RATINGS) });

type CardRow = CardState & { wordId: number; introducedOn: string };
const CARD_COLUMNS = `word_id AS wordId, ease, interval_days AS intervalDays, reps, lapses, due_at AS dueAt, introduced_on AS introducedOn`;

export function studyRoutes(db: DatabaseSync, clock: () => number) {
  const cardsOf = (userId: number) =>
    db.prepare(`SELECT ${CARD_COLUMNS} FROM cards WHERE user_id = ? ORDER BY due_at, word_id`).all(userId) as unknown as CardRow[];
  const cardOf = (userId: number, wordId: number) =>
    db.prepare(`SELECT ${CARD_COLUMNS} FROM cards WHERE user_id = ? AND word_id = ?`).get(userId, wordId) as unknown as CardRow | undefined;

  const toStudyCard = (wordId: number, state: CardState, user: User, now: number): StudyCard => ({
    wordId,
    isNew: state.reps === 0,
    next: Object.fromEntries(RATINGS.map((r) => [r, schedule(state, r, now, user.timezone).dueAt - now])) as Record<Rating, number>,
  });

  /** Due cards, plus the new words still allowed today. */
  function plan(user: User, now: number, category?: string) {
    const cards = cardsOf(user.id);
    const today = localDate(now, user.timezone);
    const seen = new Set(cards.map((c) => c.wordId));
    const allowance = Math.max(0, user.dailyNew - cards.filter((c) => c.introducedOn === today).length);
    const pool = wordsIn(category);
    const inPool = new Set(pool.map((w) => w.id));
    return {
      cards,
      due: cards.filter((c) => c.dueAt <= now && inPool.has(c.wordId)),
      fresh: pool.filter((w) => !seen.has(w.id)).slice(0, allowance),
    };
  }

  return async function routes(app: FastifyInstance) {
    app.get("/api/study/queue", async (request): Promise<StudyQueue> => {
      const { category } = z.object({ category: categoryFilter }).parse(request.query);
      const now = clock();
      const { due, fresh } = plan(request.user, now, category);
      const cards = [
        ...due.map((c) => toStudyCard(c.wordId, c, request.user, now)),
        ...fresh.map((w) => toStudyCard(w.id, NEW_CARD, request.user, now)),
      ].slice(0, SESSION_SIZE);
      return { cards, dueCount: due.length, newCount: fresh.length };
    });

    // The client chooses the review id, so retrying after a lost response never counts twice.
    app.post("/api/study/reviews", async (request): Promise<ReviewResult> => {
      const { id, wordId, rating } = reviewBody.parse(request.body);
      if (!findWord(wordId)) throw new HttpError(404, "Unknown word");
      const { user } = request;
      const now = clock();
      const today = localDate(now, user.timezone);
      const state = transaction(db, () => {
        const card = cardOf(user.id, wordId);
        const added = db.prepare(
          "INSERT INTO reviews (user_id, id, word_id, rating, reviewed_at, local_date) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
        ).run(user.id, id, wordId, rating, now, today);
        if (!added.changes) {
          if (!card) throw new HttpError(409, "This review id was already used");
          return card;
        }
        const next = schedule(card ?? NEW_CARD, rating, now, user.timezone);
        db.prepare(
          `INSERT INTO cards (user_id, word_id, ease, interval_days, reps, lapses, due_at, introduced_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, word_id) DO UPDATE SET ease = excluded.ease, interval_days = excluded.interval_days,
             reps = excluded.reps, lapses = excluded.lapses, due_at = excluded.due_at`,
        ).run(user.id, wordId, next.ease, next.intervalDays, next.reps, next.lapses, next.dueAt, today);
        return next;
      });
      return { wordId, dueAt: state.dueAt, card: toStudyCard(wordId, state, user, now) };
    });

    app.get("/api/stats", async (request): Promise<Stats> => {
      const { user } = request;
      const now = clock();
      const today = localDate(now, user.timezone);
      const { cards, due, fresh } = plan(user, now);
      const days = db.prepare(
        "SELECT local_date AS date, COUNT(*) AS count FROM reviews WHERE user_id = ? GROUP BY local_date",
      ).all(user.id) as { date: string; count: number }[];
      const perDay = new Map(days.map((d) => [d.date, d.count]));
      const byWord = new Map(cards.map((c) => [c.wordId, c]));
      const weakWords = db.prepare(
        `SELECT word_id AS wordId, COUNT(*) AS attempts, SUM(wrong) AS wrong FROM (
           SELECT word_id, rating = 'again' AS wrong FROM reviews WHERE user_id = :user
           UNION ALL
           SELECT q.word_id, q.correct = 0 FROM quiz_questions q JOIN quizzes z ON z.id = q.quiz_id
             WHERE z.user_id = :user AND q.correct IS NOT NULL
         ) GROUP BY word_id HAVING SUM(wrong) > 0
         ORDER BY 1.0 * SUM(wrong) / COUNT(*) DESC, SUM(wrong) DESC, word_id LIMIT 6`,
      ).all({ user: user.id }) as unknown as Stats["weakWords"];
      return {
        dueCount: due.length,
        newCount: fresh.length,
        reviewedToday: perDay.get(today) ?? 0,
        streak: streak(perDay.keys(), today),
        activity: Array.from({ length: 14 }, (_, i) => addDays(today, i - 13)).map((date) => ({ date, count: perDay.get(date) ?? 0 })),
        categories: vocabulary.categories.map(({ id }) => {
          const words = wordsIn(id);
          const started = words.flatMap((w) => byWord.get(w.id) ?? []);
          return { id, total: words.length, started: started.length, mastered: started.filter((c) => c.intervalDays >= MASTERED_DAYS).length };
        }),
        weakWords,
      };
    });
  };
}
