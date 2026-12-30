import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.ts";
import { loadConfig } from "../server/config.ts";
import { openDatabase } from "../server/db.ts";
import { hashPassword, verifyPassword } from "../server/passwords.ts";
import { findWord } from "../server/vocabulary.ts";
import { withArticle, type Quiz, type QuizMode, type Stats, type StudyQueue } from "../shared/types.ts";

const passwordCost = 2 ** 10;
const HOUR = 3_600_000;
const PASSWORD = "correct horse battery";
let app: FastifyInstance;
let db: ReturnType<typeof openDatabase>;
let now: number;

beforeEach(async () => {
  now = Date.now();
  db = openDatabase(":memory:");
  app = await buildApp({ db, passwordCost, cookieSecure: false, loginLimit: 1000, clock: () => now, webRoot: "/nonexistent" });
});
afterEach(async () => { await app.close(); db.close(); });

type Method = "GET" | "POST" | "PATCH";
function client(cookie = "") {
  return {
    async send(method: Method, url: string, payload?: object) {
      const response = await app.inject({ method, url, ...(payload && { payload }), headers: { cookie } });
      const set = response.cookies.find((c) => c.name === "session");
      if (set) cookie = `session=${set.value}`;
      return response;
    },
    get cookie() { return cookie; },
  };
}
async function signUp(email = "learner@example.com") {
  const c = client();
  const r = await c.send("POST", "/api/auth/register", { email, name: "Learner", password: PASSWORD, timezone: "Europe/Berlin" });
  expect(r.statusCode).toBe(201);
  return c;
}
type Client = ReturnType<typeof client>;
const review = (c: Client, wordId: number, rating: string, id: string = randomUUID()) => c.send("POST", "/api/study/reviews", { id, wordId, rating });
const queue = async (c: Client, query = "") => (await c.send("GET", `/api/study/queue${query}`)).json<StudyQueue>();
const stats = async (c: Client) => (await c.send("GET", "/api/stats")).json<Stats>();

describe("accounts", () => {
  it("registers, signs out and signs back in", async () => {
    const c = await signUp();
    expect((await c.send("GET", "/api/me")).json()).toMatchObject({ email: "learner@example.com", dailyNew: 10 });
    const old = c.cookie;
    expect((await c.send("POST", "/api/auth/logout")).statusCode).toBe(204);
    expect((await client(old).send("GET", "/api/me")).statusCode).toBe(401);
    const login = await c.send("POST", "/api/auth/login", { email: "Learner@Example.com", password: PASSWORD });
    expect(login.statusCode).toBe(200);
    expect(login.cookies[0]).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    expect(login.body).not.toContain("hash");
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    await signUp();
    const wrong = await client().send("POST", "/api/auth/login", { email: "learner@example.com", password: "nope" });
    const unknown = await client().send("POST", "/api/auth/login", { email: "nobody@example.com", password: "nope" });
    expect([wrong.statusCode, unknown.statusCode]).toEqual([401, 401]);
    expect(wrong.body).toBe(unknown.body);
  });

  it("rejects duplicates and invalid input", async () => {
    await signUp();
    const base = { email: "LEARNER@example.com", name: "X", password: PASSWORD, timezone: "UTC" };
    expect((await client().send("POST", "/api/auth/register", base)).statusCode).toBe(409);
    for (const bad of [{ password: "short" }, { email: "nope" }, { timezone: "Mars/Base" }, { name: "  " }]) {
      const r = await client().send("POST", "/api/auth/register", { ...base, email: "new@example.com", ...bad });
      expect(r.statusCode).toBe(400);
      expect(r.json().field).toBe(Object.keys(bad)[0]);
    }
  });

  it("signs out other devices when the password changes", async () => {
    const a = await signUp();
    const b = client();
    await b.send("POST", "/api/auth/login", { email: "learner@example.com", password: PASSWORD });
    expect((await a.send("POST", "/api/me/password", { currentPassword: "wrong", newPassword: "another long one" })).statusCode).toBe(400);
    expect((await a.send("POST", "/api/me/password", { currentPassword: PASSWORD, newPassword: "another long one" })).statusCode).toBe(204);
    expect((await a.send("GET", "/api/me")).statusCode).toBe(200);
    expect((await b.send("GET", "/api/me")).statusCode).toBe(401);
  });

  it("deletes an account with all its data", async () => {
    const c = await signUp();
    await review(c, 1, "good");
    await c.send("POST", "/api/quizzes", { mode: "picture" });
    expect((await c.send("POST", "/api/me/delete", { password: "wrong" })).statusCode).toBe(400);
    expect((await c.send("POST", "/api/me/delete", { password: PASSWORD })).statusCode).toBe(204);
    for (const table of ["users", "sessions", "cards", "reviews", "quizzes", "quiz_questions"]) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toMatchObject({ n: 0 });
    }
  });
});

describe("request protection", () => {
  it("requires a session for private routes", async () => {
    for (const url of ["/api/me", "/api/stats", "/api/study/queue"]) expect((await client().send("GET", url)).statusCode).toBe(401);
    expect((await client().send("POST", "/api/quizzes", { mode: "picture" })).statusCode).toBe(401);
  });

  it("blocks cross-site and non-JSON writes", async () => {
    const { cookie } = await signUp();
    const headers = { cookie, "sec-fetch-site": "cross-site" };
    expect((await app.inject({ method: "POST", url: "/api/auth/logout", headers })).statusCode).toBe(403);
    const text = await app.inject({ method: "POST", url: "/api/quizzes", headers: { cookie, "content-type": "text/plain" }, payload: "{}" });
    expect(text.statusCode).toBe(415);
  });

  it("limits sign-in attempts per account, not per network", async () => {
    const limited = await buildApp({ db, passwordCost, cookieSecure: true, loginLimit: 2, webRoot: "/nonexistent" });
    const attempt = (email = "a@b.de") => limited.inject({ method: "POST", url: "/api/auth/login", payload: { email, password: "x" } });
    expect([(await attempt()).statusCode, (await attempt()).statusCode, (await attempt()).statusCode]).toEqual([401, 401, 429]);
    expect((await attempt("A@B.de ")).statusCode).toBe(429);
    expect((await attempt("classmate@b.de")).statusCode).toBe(401);
    await limited.close();
  });

  it("hides internal errors", async () => {
    const c = await signUp();
    db.exec("DROP TABLE cards");
    const r = await c.send("GET", "/api/stats");
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toMatch(/cards|sql/i);
  });
});

describe("study", () => {
  it("introduces new words up to the daily limit, then waits for the next day", async () => {
    const c = await signUp();
    await c.send("PATCH", "/api/me", { dailyNew: 3 });
    const first = await queue(c);
    expect(first).toMatchObject({ dueCount: 0, newCount: 3 });
    for (const card of first.cards) await review(c, card.wordId, "good");
    expect(await queue(c)).toMatchObject({ cards: [], dueCount: 0, newCount: 0 });
    now += 24 * HOUR;
    expect(await queue(c)).toMatchObject({ dueCount: 3, newCount: 3 });
  });

  it("counts a retried review once", async () => {
    const c = await signUp();
    const id = randomUUID();
    const first = await review(c, 5, "good", id);
    const retry = await review(c, 5, "good", id);
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(first.json());
    expect((await stats(c)).reviewedToday).toBe(1);
  });

  it("filters by category and rejects unknown input", async () => {
    const c = await signUp();
    const lab = await queue(c, "?category=laboratory");
    expect(lab.cards.every((x) => findWord(x.wordId)!.category === "laboratory")).toBe(true);
    expect((await c.send("GET", "/api/study/queue?category=nope")).statusCode).toBe(400);
    expect((await review(c, 999, "good")).statusCode).toBe(404);
    expect((await review(c, 1, "perfect")).statusCode).toBe(400);
  });

  it("keeps learners' progress apart", async () => {
    const a = await signUp("a@example.com");
    const b = await signUp("b@example.com");
    const id = randomUUID();
    await review(a, 1, "again", id);
    expect((await review(b, 1, "good", id)).statusCode).toBe(200);
    expect((await stats(a)).weakWords).toHaveLength(1);
    expect((await stats(b)).weakWords).toHaveLength(0);
  });

  it("reports streak, activity and category progress", async () => {
    const c = await signUp();
    await review(c, 1, "good");
    now += 24 * HOUR;
    await review(c, 1, "good");
    const s = await stats(c);
    expect(s).toMatchObject({ streak: 2, reviewedToday: 1 });
    expect(s.activity).toHaveLength(14);
    expect(s.activity.slice(-2).map((d) => d.count)).toEqual([1, 1]);
    expect(s.categories[0]).toMatchObject({ id: "basics", total: 70, started: 1, mastered: 0 });
  });
});

describe("quizzes", () => {
  const create = async (c: Client, mode: QuizMode, category?: string) => {
    const r = await c.send("POST", "/api/quizzes", { mode, category, count: 10 });
    expect(r.statusCode).toBe(201);
    return r.json<Quiz>();
  };
  const answer = (c: Client, quiz: Quiz, position: number, text: string) =>
    c.send("POST", `/api/quizzes/${quiz.id}/answers`, { position, answer: text });

  it.each(["picture", "german", "article", "typing", "listening"] as const)("grades a %s quiz on the server", async (mode) => {
    const c = await signUp();
    const quiz = await create(c, mode);
    expect(quiz.questions).toHaveLength(10);
    for (const q of quiz.questions) {
      const { word_id } = db.prepare("SELECT word_id FROM quiz_questions WHERE quiz_id = ? AND position = ?").get(quiz.id, q.position) as { word_id: number };
      const w = findWord(word_id)!;
      const right = { picture: withArticle(w), german: w.english, article: w.article, typing: w.german, listening: w.english }[mode];
      if (q.options) expect(q.options).toContain(right);
      expect((await answer(c, quiz, q.position, right)).json()).toMatchObject({ correct: true, wordId: w.id });
    }
  });

  it("keeps the first answer", async () => {
    const c = await signUp();
    const quiz = await create(c, "article");
    const first = (await answer(c, quiz, 0, "wrong")).json();
    expect(first.correct).toBe(false);
    expect((await answer(c, quiz, 0, first.solution)).json().correct).toBe(false);
    expect((await stats(c)).weakWords).toMatchObject([{ wordId: first.wordId, wrong: 1 }]);
  });

  it("doesn't let anyone answer someone else's quiz", async () => {
    const quiz = await create(await signUp("a@example.com"), "picture");
    expect((await answer(await signUp("b@example.com"), quiz, 0, "x")).statusCode).toBe(404);
  });
});

describe("setup", () => {
  it("hashes passwords at full strength by default", async () => {
    const hash = await hashPassword(PASSWORD);
    expect(hash).toMatch(/^scrypt\$32768\$8\$3\$/);
    expect(await verifyPassword(PASSWORD, hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });

  it("keeps data across restarts and refuses a newer database", () => {
    const dir = mkdtempSync(join(tmpdir(), "stationsdeutsch-"));
    try {
      const path = join(dir, "nested/app.db");
      const first = openDatabase(path);
      first.exec("INSERT INTO users (email, name, password_hash, timezone, created_at) VALUES ('a@b.de', 'A', 'x', 'UTC', 0)");
      first.close();
      const second = openDatabase(path);
      expect(second.prepare("SELECT COUNT(*) AS n FROM users").get()).toMatchObject({ n: 1 });
      second.exec("PRAGMA user_version = 99");
      second.close();
      expect(() => openDatabase(path)).toThrow(/newer version/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("serves the web app for page addresses only", async () => {
    const dir = mkdtempSync(join(tmpdir(), "stationsdeutsch-web-"));
    writeFileSync(join(dir, "index.html"), "<title>app</title>");
    const web = await buildApp({ db, passwordCost, cookieSecure: false, webRoot: dir });
    try {
      const page = await web.inject({ url: "/words", headers: { accept: "text/html" } });
      expect(page.body).toContain("app");
      expect(page.headers["content-security-policy"]).toContain("default-src 'self'");
      expect((await web.inject({ url: "/api/nope", headers: { accept: "text/html" } })).statusCode).toBe(404);
      expect((await web.inject({ url: "/images/999.jpg", headers: { accept: "image/*" } })).statusCode).toBe(404);
    } finally { await web.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  it("explains invalid configuration", () => {
    expect(() => loadConfig({ PORT: "abc" })).toThrow(/PORT/);
    expect(loadConfig({ NODE_ENV: "production" }).cookieSecure).toBe(true);
    expect(loadConfig({ NODE_ENV: "production", COOKIE_SECURE: "false" }).cookieSecure).toBe(false);
  });
});
