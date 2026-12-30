import { randomInt } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { addDays, localDate, MASTERED_DAYS } from "../shared/schedule.ts";
import type { Assignment, ClassDetail, ClassList } from "../shared/types.ts";
import { HttpError } from "./errors.ts";
import { findWord, isCategory, wordsIn } from "./vocabulary.ts";

// No 0/O or 1/I/L: codes get read aloud and copied from whiteboards.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const MAX_CLASSES = 20;
const MAX_MEMBERS = 200;
const MAX_ASSIGNMENTS = 50;

const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const id = z.coerce.number().int().positive();
const classParams = z.object({ id });
const className = z.object({ name: z.string().trim().min(1, "Enter a class name").max(80) });
const joinBody = z.object({ code: z.string().max(40).transform((c) => c.toUpperCase().replace(/[^A-Z0-9]/g, "")) });
const assignmentBody = z.object({ category: z.string().refine(isCategory, "Unknown topic"), dueOn: z.iso.date("Choose a date") });

interface ClassRow { id: number; ownerId: number; name: string; code: string }

export function classRoutes(db: DatabaseSync, options: { clock: () => number; joinLimit: number }) {
  const count = (sql: string, ...values: (number | string)[]) => (db.prepare(sql).get(...values) as { n: number }).n;

  /** Says "not found" for other people's classes too, so ids reveal nothing. */
  function ownedClass(classId: number, userId: number): ClassRow {
    const row = db.prepare("SELECT id, owner_id AS ownerId, name, code FROM classes WHERE id = ? AND owner_id = ?").get(classId, userId);
    if (!row) throw new HttpError(404, "Class not found");
    return row as unknown as ClassRow;
  }
  const assignmentsOf = (classId: number) => (db.prepare(
    "SELECT id, category, due_on AS dueOn FROM assignments WHERE class_id = ? ORDER BY due_on, id",
  ).all(classId) as unknown as Omit<Assignment, "total">[]).map((a) => ({ ...a, total: wordsIn(a.category).length }));

  /** How many words of each topic a learner has started. */
  function startedByCategory(wordIds: number[]) {
    const started = new Map<string, number>();
    for (const wordId of wordIds) {
      const category = findWord(wordId)?.category;
      if (category) started.set(category, (started.get(category) ?? 0) + 1);
    }
    return started;
  }

  return async function routes(app: FastifyInstance) {
    app.get("/api/classes", async (request): Promise<ClassList> => {
      const { user } = request;
      const teaching = db.prepare(
        `SELECT c.id, c.name, COUNT(m.user_id) AS memberCount FROM classes c LEFT JOIN class_members m ON m.class_id = c.id
         WHERE c.owner_id = ? GROUP BY c.id ORDER BY c.name, c.id`,
      ).all(user.id) as unknown as ClassList["teaching"];
      const joined = db.prepare(
        `SELECT c.id, c.name, u.name AS teacher FROM class_members m JOIN classes c ON c.id = m.class_id JOIN users u ON u.id = c.owner_id
         WHERE m.user_id = ? ORDER BY c.name, c.id`,
      ).all(user.id) as { id: number; name: string; teacher: string }[];
      const words = db.prepare("SELECT word_id AS id FROM cards WHERE user_id = ?").all(user.id) as { id: number }[];
      const started = startedByCategory(words.map((w) => w.id));
      return {
        teaching,
        joined: joined.map((c) => ({ ...c, assignments: assignmentsOf(c.id).map((a) => ({ ...a, started: started.get(a.category) ?? 0 })) })),
      };
    });

    app.post("/api/classes", async (request, reply) => {
      const { name } = className.parse(request.body);
      if (count("SELECT COUNT(*) AS n FROM classes WHERE owner_id = ?", request.user.id) >= MAX_CLASSES) {
        throw new HttpError(409, `You can have up to ${MAX_CLASSES} classes`);
      }
      const added = db.prepare("INSERT INTO classes (owner_id, name, code, created_at) VALUES (?, ?, ?, ?)")
        .run(request.user.id, name, newCode(), options.clock());
      return reply.code(201).send({ id: Number(added.lastInsertRowid) });
    });

    app.post("/api/classes/join", { config: { rateLimit: { max: options.joinLimit, timeWindow: "1 minute" } } }, async (request) => {
      const { code } = joinBody.parse(request.body);
      const row = db.prepare("SELECT id, owner_id AS ownerId, name FROM classes WHERE code = ?").get(code) as Omit<ClassRow, "code"> | undefined;
      if (!row) throw new HttpError(404, "No class has this code. Check it with your teacher.");
      if (row.ownerId === request.user.id) throw new HttpError(409, "This is your own class");
      if (count("SELECT COUNT(*) AS n FROM class_members WHERE class_id = ?", row.id) >= MAX_MEMBERS) throw new HttpError(409, "This class is full");
      db.prepare("INSERT INTO class_members (class_id, user_id, joined_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING")
        .run(row.id, request.user.id, options.clock());
      return { id: row.id, name: row.name };
    });

    app.get("/api/classes/:id", async (request): Promise<ClassDetail> => {
      const { user } = request;
      const { id: classId, name, code } = ownedClass(classParams.parse(request.params).id, user.id);
      const weekStart = addDays(localDate(options.clock(), user.timezone), -6);
      const members = db.prepare(
        `SELECT u.id, u.name,
           (SELECT COUNT(*) FROM reviews r WHERE r.user_id = u.id AND r.local_date >= ?) AS reviewsThisWeek,
           (SELECT MAX(r.local_date) FROM reviews r WHERE r.user_id = u.id) AS lastActive
         FROM class_members m JOIN users u ON u.id = m.user_id WHERE m.class_id = ? ORDER BY u.name COLLATE NOCASE, u.id`,
      ).all(weekStart, classId) as { id: number; name: string; reviewsThisWeek: number; lastActive: string | null }[];
      const cards = db.prepare(
        `SELECT c.user_id AS userId, c.word_id AS wordId, c.interval_days AS intervalDays
         FROM cards c JOIN class_members m ON m.user_id = c.user_id WHERE m.class_id = ?`,
      ).all(classId) as { userId: number; wordId: number; intervalDays: number }[];
      const byMember = Map.groupBy(cards, (c) => c.userId);
      const assignments = assignmentsOf(classId);
      return {
        id: classId, name, code, assignments,
        members: members.map((m) => {
          const own = byMember.get(m.id) ?? [];
          const started = startedByCategory(own.map((c) => c.wordId));
          return {
            ...m,
            started: own.length,
            mastered: own.filter((c) => c.intervalDays >= MASTERED_DAYS).length,
            homework: assignments.map((a) => started.get(a.category) ?? 0),
          };
        }),
      };
    });

    app.delete("/api/classes/:id", async (request, reply) => {
      const { id: classId } = ownedClass(classParams.parse(request.params).id, request.user.id);
      db.prepare("DELETE FROM classes WHERE id = ?").run(classId);
      return reply.code(204).send();
    });

    app.post("/api/classes/:id/code", async (request) => {
      const { id: classId } = ownedClass(classParams.parse(request.params).id, request.user.id);
      const code = newCode();
      db.prepare("UPDATE classes SET code = ? WHERE id = ?").run(code, classId);
      return { code };
    });

    // A teacher can remove anyone; a learner can only leave.
    app.delete("/api/classes/:id/members/:userId", async (request, reply) => {
      const { id: classId, userId } = classParams.extend({ userId: id }).parse(request.params);
      if (userId !== request.user.id) ownedClass(classId, request.user.id);
      const removed = db.prepare("DELETE FROM class_members WHERE class_id = ? AND user_id = ?").run(classId, userId);
      if (!removed.changes) throw new HttpError(404, "Class not found");
      return reply.code(204).send();
    });

    app.post("/api/classes/:id/assignments", async (request, reply) => {
      const { id: classId } = ownedClass(classParams.parse(request.params).id, request.user.id);
      const { category, dueOn } = assignmentBody.parse(request.body);
      if (count("SELECT COUNT(*) AS n FROM assignments WHERE class_id = ?", classId) >= MAX_ASSIGNMENTS) {
        throw new HttpError(409, "Remove old homework before adding more");
      }
      db.prepare(
        "INSERT INTO assignments (class_id, category, due_on) VALUES (?, ?, ?) ON CONFLICT (class_id, category) DO UPDATE SET due_on = excluded.due_on",
      ).run(classId, category, dueOn);
      return reply.code(204).send();
    });

    app.delete("/api/classes/:id/assignments/:assignmentId", async (request, reply) => {
      const { id: classId, assignmentId } = classParams.extend({ assignmentId: id }).parse(request.params);
      ownedClass(classId, request.user.id);
      db.prepare("DELETE FROM assignments WHERE id = ? AND class_id = ?").run(assignmentId, classId);
      return reply.code(204).send();
    });
  };
}
