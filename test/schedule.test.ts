import { describe, expect, it } from "vitest";
import { addDays, localDate, NEW_CARD, schedule, startOfDate, streak } from "../shared/schedule.ts";
import { RATINGS } from "../shared/types.ts";

const TZ = "Europe/Berlin";
const evening = Date.parse("2026-12-28T20:00:00+01:00");

describe("schedule", () => {
  it("brings a word learned in the evening back the next morning", () => {
    const next = schedule(NEW_CARD, "good", evening, TZ);
    expect(next.intervalDays).toBe(1);
    expect(next.dueAt).toBe(Date.parse("2026-12-29T00:00:00+01:00"));
  });

  it("gives longer intervals for better ratings, at every interval and ease", () => {
    for (const intervalDays of [1, 2, 3, 10, 100]) for (const ease of [1.3, 2.5, 3]) {
      const due = RATINGS.map((r) => schedule({ ...NEW_CARD, intervalDays, ease, reps: 3 }, r, evening, TZ).dueAt);
      expect(due).toEqual([...due].sort((a, b) => a - b));
      expect(new Set(due).size).toBe(4);
    }
  });

  it("resets a forgotten word and counts the lapse once", () => {
    const learned = { ...NEW_CARD, intervalDays: 30, reps: 5 };
    const once = schedule(learned, "again", evening, TZ);
    expect(once).toMatchObject({ intervalDays: 0, lapses: 1, ease: 2.3 });
    expect(schedule(once, "again", evening, TZ)).toMatchObject({ lapses: 1, ease: 2.3 });
  });

  it("keeps ease and interval within bounds", () => {
    let card = NEW_CARD;
    for (let i = 0; i < 40; i++) card = schedule(card, "easy", evening, TZ);
    expect(card.intervalDays).toBe(365);
    for (let i = 0; i < 40; i++) card = schedule({ ...card, intervalDays: 5 }, "again", evening, TZ);
    expect(card.ease).toBeCloseTo(1.3);
  });
});

describe("local dates", () => {
  it("uses the learner's calendar day", () => {
    const at = Date.parse("2026-12-28T23:30:00Z");
    expect(localDate(at, TZ)).toBe("2026-12-29");
    expect(localDate(at, "America/New_York")).toBe("2026-12-28");
  });

  it.each([
    ["2026-03-29", TZ, "2026-03-28T23:00:00Z"], // clocks go forward later that day
    ["2026-03-30", TZ, "2026-03-29T22:00:00Z"],
    ["2026-10-26", TZ, "2026-10-25T23:00:00Z"], // the day after clocks go back
    ["2026-07-01", "Asia/Kolkata", "2026-06-30T18:30:00Z"],
  ])("finds the start of %s in %s", (date, tz, expected) => {
    expect(new Date(startOfDate(date, tz)).toISOString().replace(".000", "")).toBe(expected);
  });

  it("starts every day of a year on that day, even where midnight is skipped", () => {
    for (const tz of ["Africa/Cairo", "America/Santiago", "Australia/Lord_Howe", TZ]) {
      for (let day = "2026-01-01"; day < "2027-01-01"; day = addDays(day, 1)) {
        const start = startOfDate(day, tz);
        expect([localDate(start, tz), localDate(start - 1, tz)]).toEqual([day, addDays(day, -1)]);
      }
    }
  });
});

describe("streak", () => {
  it("survives until today is over", () => {
    const days = ["2026-12-25", "2026-12-26", "2026-12-27"];
    expect(streak(days, "2026-12-28")).toBe(3);
    expect(streak([...days, "2026-12-28"], "2026-12-28")).toBe(4);
    expect(streak(days, "2026-12-29")).toBe(0);
    expect(streak([], "2026-12-28")).toBe(0);
  });
});
