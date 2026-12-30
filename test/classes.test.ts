import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../server/app.ts";
import { openDatabase } from "../server/db.ts";
import type { ClassDetail, ClassList, Stats } from "../shared/types.ts";

const DAY = 86_400_000;
let app: FastifyInstance;
let db: ReturnType<typeof openDatabase>;
let now: number;

beforeEach(async () => {
  now = Date.now();
  db = openDatabase(":memory:");
  app = await buildApp({ db, passwordCost: 2 ** 10, cookieSecure: false, loginLimit: 1000, clock: () => now, webRoot: "/nonexistent" });
});
afterEach(async () => { await app.close(); db.close(); });

async function signUp(name: string) {
  const r = await app.inject({ method: "POST", url: "/api/auth/register", payload: { email: `${name}@example.com`, name, password: "a long enough one", timezone: "Europe/Berlin" } });
  const headers = { cookie: `session=${r.cookies[0]!.value}` };
  const send = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) => app.inject({ method, url: `/api${url}`, headers, ...(payload && { payload }) });
  return { id: r.json<{ id: number }>().id, send, review: (wordId: number, rating = "good", reviewedAt?: number) => send("POST", "/study/reviews", { id: randomUUID(), wordId, rating, reviewedAt }) };
}
async function setUpClass() {
  const teacher = await signUp("Teacher");
  const learner = await signUp("Learner");
  const { id } = (await teacher.send("POST", "/classes", { name: "Station 3" })).json<{ id: number }>();
  const detail = async () => (await teacher.send("GET", `/classes/${id}`)).json<ClassDetail>();
  const { code } = await detail();
  expect((await learner.send("POST", "/classes/join", { code: ` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} ` })).statusCode).toBe(200);
  return { teacher, learner, id, code, detail };
}

describe("classes", () => {
  it("shows homework to the learner and progress to the teacher", async () => {
    const { teacher, learner, id, detail } = await setUpClass();
    expect((await teacher.send("POST", `/classes/${id}/assignments`, { category: "laboratory", dueOn: "2027-01-15" })).statusCode).toBe(204);
    await learner.review(191);
    await learner.review(1);
    const list = (await learner.send("GET", "/classes")).json<ClassList>();
    expect(list.joined).toMatchObject([{ name: "Station 3", teacher: "Teacher", assignments: [{ category: "laboratory", dueOn: "2027-01-15", started: 1, total: 15 }] }]);
    const d = await detail();
    expect(d.members).toMatchObject([{ name: "Learner", started: 2, mastered: 0, reviewsThisWeek: 2, homework: [1] }]);
    expect(JSON.stringify(d)).not.toContain("@example.com");
  });

  it("changes the date when the same topic is set twice", async () => {
    const { teacher, id, detail } = await setUpClass();
    for (const dueOn of ["2027-01-15", "2027-02-01"]) await teacher.send("POST", `/classes/${id}/assignments`, { category: "ward", dueOn });
    const { assignments } = await detail();
    expect(assignments.map((a) => a.dueOn)).toEqual(["2027-02-01"]);
    await teacher.send("DELETE", `/classes/${id}/assignments/${assignments[0]!.id}`);
    expect((await detail()).assignments).toEqual([]);
    for (const bad of [{ category: "nope", dueOn: "2027-01-01" }, { category: "ward", dueOn: "2027-02-31" }]) {
      expect((await teacher.send("POST", `/classes/${id}/assignments`, bad)).statusCode).toBe(400);
    }
  });

  it("keeps a class closed to everyone but its teacher", async () => {
    const { teacher, learner, id } = await setUpClass();
    const stranger = await signUp("Stranger");
    for (const who of [learner, stranger]) {
      const tries = [
        await who.send("GET", `/classes/${id}`), await who.send("DELETE", `/classes/${id}`), await who.send("POST", `/classes/${id}/code`),
        await who.send("POST", `/classes/${id}/assignments`, { category: "ward", dueOn: "2027-01-01" }), await who.send("DELETE", `/classes/${id}/assignments/1`),
      ];
      expect(tries.map((t) => t.statusCode)).toEqual([404, 404, 404, 404, 404]);
    }
    expect((await stranger.send("DELETE", `/classes/${id}/members/${learner.id}`)).statusCode).toBe(404);
    expect((await teacher.send("GET", `/classes/${id}`)).json<ClassDetail>().members).toHaveLength(1);
  });

  it("lets learners leave, and stops an old code after a change", async () => {
    const { teacher, learner, id, code, detail } = await setUpClass();
    expect((await learner.send("DELETE", `/classes/${id}/members/${learner.id}`)).statusCode).toBe(204);
    expect((await detail()).members).toEqual([]);
    await teacher.send("POST", `/classes/${id}/code`);
    expect((await learner.send("POST", "/classes/join", { code })).statusCode).toBe(404);
    expect((await teacher.send("POST", "/classes/join", { code: (await detail()).code })).statusCode).toBe(409);
  });

  it("keeps a learner's progress when the class is deleted", async () => {
    const { teacher, learner, id } = await setUpClass();
    await learner.review(1);
    expect((await teacher.send("DELETE", `/classes/${id}`)).statusCode).toBe(204);
    expect((await learner.send("GET", "/classes")).json<ClassList>().joined).toEqual([]);
    expect((await learner.send("GET", "/stats")).json<Stats>().reviewedToday).toBe(1);
  });
});

describe("offline reviews", () => {
  it("count for the day they were done", async () => {
    const a = await signUp("A");
    await a.review(1, "good", now - DAY);
    const s = (await a.send("GET", "/stats")).json<Stats>();
    expect(s.activity.slice(-2).map((d) => d.count)).toEqual([1, 0]);
    expect(s.dueCount).toBe(1);
  });

  it("don't undo a newer review from another device", async () => {
    const a = await signUp("A");
    const newer = (await a.review(1, "easy")).json();
    expect((await a.review(1, "again", now - DAY)).json()).toEqual(newer);
    expect((await a.send("GET", "/stats")).json<Stats>().activity.at(-2)!.count).toBe(1);
  });

  it("can't be dated in the future or long ago", async () => {
    const a = await signUp("A");
    await a.review(1, "good", now + 400 * DAY);
    await a.review(2, "good", 0);
    const rows = db.prepare("SELECT reviewed_at AS at FROM reviews ORDER BY word_id").all() as { at: number }[];
    expect(rows.map((r) => r.at)).toEqual([now, now - 30 * DAY]);
  });
});

it("exports only the user's own data, without secrets", async () => {
  const { learner } = await setUpClass();
  await learner.review(7);
  const r = await learner.send("GET", "/me/export");
  expect(r.headers["content-disposition"]).toContain("attachment");
  expect(r.json()).toMatchObject({ account: { name: "Learner" }, reviews: [{ word_id: 7 }], classesJoined: [{ name: "Station 3" }] });
  expect(r.body).not.toMatch(/scrypt|Teacher@/);
});

it("upgrades a database from the first release without losing reviews", () => {
  const dir = mkdtempSync(join(tmpdir(), "stationsdeutsch-"));
  try {
    const path = join(dir, "app.db");
    const old = openDatabase(path);
    old.exec(`DROP TABLE assignments; DROP TABLE class_members; DROP TABLE classes; ALTER TABLE cards DROP COLUMN last_reviewed_at; PRAGMA user_version = 1;
      INSERT INTO users (id, email, name, password_hash, timezone, created_at) VALUES (1, 'a@b.de', 'A', 'x', 'UTC', 0);
      INSERT INTO cards VALUES (1, 5, 2.5, 1, 1, 0, 99, '2026-12-28');
      INSERT INTO reviews VALUES (1, 'r1', 5, 'good', 42, '2026-12-28');`);
    old.close();
    const upgraded = openDatabase(path);
    expect(upgraded.prepare("SELECT word_id, last_reviewed_at FROM cards").get()).toMatchObject({ word_id: 5, last_reviewed_at: 42 });
    upgraded.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
