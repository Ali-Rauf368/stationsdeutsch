import type { Rating } from "./types.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MAX_INTERVAL = 365;
/** A word counts as mastered once it is only shown every three weeks or less often. */
export const MASTERED_DAYS = 21;

export interface CardState { ease: number; intervalDays: number; reps: number; lapses: number; dueAt: number }

export const NEW_CARD: CardState = { ease: 2.5, intervalDays: 0, reps: 0, lapses: 0, dueAt: 0 };

/**
 * A small SM-2 variant. Intervals of a day or more fall due at the start of the learner's day,
 * so a word studied in the evening is ready the next morning.
 */
export function schedule(card: CardState, rating: Rating, now: number, timezone: string): CardState {
  const { intervalDays: old } = card;
  const reps = card.reps + 1;
  if (rating === "again") {
    const wasLearned = old >= 1;
    return {
      ease: wasLearned ? Math.max(1.3, card.ease - 0.2) : card.ease,
      intervalDays: 0,
      reps,
      lapses: card.lapses + (wasLearned ? 1 : 0),
      dueAt: now + MINUTE,
    };
  }
  if (old < 1) {
    if (rating === "hard") return { ...card, intervalDays: 0, reps, dueAt: now + 10 * MINUTE };
    const intervalDays = rating === "good" ? 1 : 4;
    return { ...card, intervalDays, reps, dueAt: dueInDays(now, intervalDays, timezone) };
  }
  // Each button must give a longer interval than the one before it.
  const hard = Math.max(old + 1, Math.round(old * 1.2));
  const good = Math.max(hard + 1, Math.round(old * card.ease));
  const easy = Math.max(good + 1, Math.round(old * card.ease * 1.3));
  const intervalDays = Math.min(MAX_INTERVAL, { hard, good, easy }[rating]);
  const ease = Math.max(1.3, card.ease + { hard: -0.15, good: 0, easy: 0.15 }[rating]);
  return { ...card, ease, intervalDays, reps, dueAt: dueInDays(now, intervalDays, timezone) };
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function parts(at: number, timezone: string) {
  let f = formatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatters.set(timezone, f);
  }
  return Object.fromEntries(f.formatToParts(at).map((p) => [p.type, p.value])) as Record<string, string>;
}

/** The calendar date (YYYY-MM-DD) at a moment, as the learner sees it. */
export function localDate(at: number, timezone: string): string {
  const p = parts(at, timezone);
  return `${p.year}-${p.month}-${p.day}`;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** The first moment of a calendar date in a timezone. */
export function startOfDate(date: string, timezone: string): number {
  const utc = Date.parse(`${date}T00:00:00Z`);
  const offset = (at: number) => {
    const p = parts(at, timezone);
    return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - at;
  };
  // The second pass corrects the offset when a clock change lies between the two moments.
  const guess = utc - offset(utc);
  const start = utc - offset(guess);
  // Where clocks jump forward at midnight, 00:00 doesn't exist and we may land on the day before.
  return localDate(start, timezone) < date ? start + 60 * MINUTE : start;
}

const dueInDays = (now: number, days: number, timezone: string) =>
  startOfDate(addDays(localDate(now, timezone), days), timezone);

/** Consecutive study days ending today, or yesterday if today has no reviews yet. */
export function streak(dates: Iterable<string>, today: string): number {
  const studied = new Set(dates);
  let day = studied.has(today) ? today : addDays(today, -1);
  let count = 0;
  while (studied.has(day)) { count++; day = addDays(day, -1); }
  return count;
}
