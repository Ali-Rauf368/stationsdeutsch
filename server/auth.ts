import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { User } from "../shared/types.ts";
import { transaction } from "./db.ts";
import { HttpError } from "./errors.ts";
import { hashPassword, verifyPassword } from "./passwords.ts";

declare module "fastify" {
  interface FastifyRequest { user: User }
}

const COOKIE = "session";
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const timezone = z.string().max(64).refine((tz) => {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}, "Unknown timezone");
const name = z.string().trim().min(1, "Enter your name").max(60);
const newPassword = z.string().min(10, "Use at least 10 characters").max(200);
const credentials = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) });
const registration = z.object({ name, email: z.email("Enter a valid email address").max(254).toLowerCase(), password: newPassword, timezone });
const settings = z.object({ name, dailyNew: z.number().int().min(0).max(50), timezone }).partial();
const passwordChange = z.object({ currentPassword: z.string().max(200), newPassword });

interface UserRow { id: number; email: string; name: string; daily_new: number; timezone: string; password_hash: string }
const toUser = (r: UserRow): User => ({ id: r.id, email: r.email, name: r.name, dailyNew: r.daily_new, timezone: r.timezone });

export function createAuth(db: DatabaseSync, options: { cookieSecure: boolean; loginLimit: number; signupLimit: number; passwordCost?: number }) {
  const cookieOptions = { path: "/", httpOnly: true, sameSite: "lax", secure: options.cookieSecure } as const;
  const findById = (id: number) => db.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as UserRow;

  function startSession(reply: FastifyReply, userId: number) {
    const token = randomBytes(32).toString("base64url");
    const now = Date.now();
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(hashToken(token), userId, now + SESSION_MS);
    reply.setCookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS / 1000 });
  }

  async function requireUser(request: FastifyRequest) {
    const token = request.cookies[COOKIE];
    const row = token && db.prepare(
      "SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
    ).get(hashToken(token), Date.now());
    if (!row) throw new HttpError(401, "Please sign in");
    request.user = toUser(row as unknown as UserRow);
  }

  async function routes(app: FastifyInstance) {
    const limited = { config: { rateLimit: { max: options.loginLimit, timeWindow: "1 minute" } } };
    // Counted per person, so a whole class can sign in from one network but nobody can guess at one account.
    const perPerson = { config: { rateLimit: {
      ...limited.config.rateLimit,
      hook: "preHandler" as const,
      keyGenerator: (request: FastifyRequest) => {
        const email = (request.body as { email?: unknown } | null)?.email;
        return `${request.ip} ${typeof email === "string" ? email.trim().toLowerCase().slice(0, 254) : ""}`;
      },
    } } };
    const signup = { config: { rateLimit: { max: options.signupLimit, timeWindow: "1 minute" } } };
    // Checked for unknown emails too, so response time doesn't reveal who has an account.
    const decoyHash = await hashPassword(randomBytes(16).toString("hex"), options.passwordCost);

    app.post("/api/auth/register", signup, async (request, reply) => {
      const body = registration.parse(request.body);
      const hash = await hashPassword(body.password, options.passwordCost);
      const added = db.prepare(
        "INSERT INTO users (email, name, password_hash, timezone, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (email) DO NOTHING",
      ).run(body.email, body.name, hash, body.timezone, Date.now());
      if (!added.changes) throw new HttpError(409, "An account with this email already exists");
      const id = Number(added.lastInsertRowid);
      startSession(reply, id);
      return reply.code(201).send(toUser(findById(id)));
    });

    app.post("/api/auth/login", perPerson, async (request, reply) => {
      const body = credentials.parse(request.body);
      const row = db.prepare("SELECT * FROM users WHERE email = ?").get(body.email) as UserRow | undefined;
      const valid = await verifyPassword(body.password, row?.password_hash ?? decoyHash);
      if (!row || !valid) throw new HttpError(401, "Email or password is incorrect");
      startSession(reply, row.id);
      return toUser(row);
    });

    app.post("/api/auth/logout", async (request, reply) => {
      const token = request.cookies[COOKIE];
      if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
      return reply.clearCookie(COOKIE, cookieOptions).code(204).send();
    });

    app.get("/api/me", { onRequest: requireUser }, async (request) => request.user);

    app.patch("/api/me", { onRequest: requireUser }, async (request) => {
      const next = { ...request.user, ...settings.parse(request.body) };
      db.prepare("UPDATE users SET name = ?, daily_new = ?, timezone = ? WHERE id = ?").run(next.name, next.dailyNew, next.timezone, next.id);
      return next;
    });

    app.get("/api/me/export", { onRequest: requireUser }, async (request, reply) => {
      const { id } = request.user;
      const all = (sql: string) => db.prepare(sql).all(id);
      reply.header("content-disposition", 'attachment; filename="stationsdeutsch-export.json"');
      return {
        account: request.user,
        cards: all("SELECT word_id, interval_days, ease, reps, lapses, due_at, introduced_on, last_reviewed_at FROM cards WHERE user_id = ?"),
        reviews: all("SELECT word_id, rating, reviewed_at, local_date FROM reviews WHERE user_id = ? ORDER BY reviewed_at"),
        quizAnswers: all("SELECT z.mode, z.created_at, q.word_id, q.correct FROM quizzes z JOIN quiz_questions q ON q.quiz_id = z.id WHERE z.user_id = ? ORDER BY z.created_at, q.position"),
        classesJoined: all("SELECT c.name, m.joined_at FROM class_members m JOIN classes c ON c.id = m.class_id WHERE m.user_id = ?"),
        classesTaught: all("SELECT name, created_at FROM classes WHERE owner_id = ?"),
      };
    });

    app.post("/api/me/password", { ...limited, onRequest: requireUser }, async (request, reply) => {
      const body = passwordChange.parse(request.body);
      const { id } = request.user;
      if (!(await verifyPassword(body.currentPassword, findById(id).password_hash))) throw new HttpError(400, "Current password is incorrect");
      const hash = await hashPassword(body.newPassword, options.passwordCost);
      transaction(db, () => {
        db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hash, id);
        db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
        startSession(reply, id);
      });
      return reply.code(204).send();
    });

    app.post("/api/me/delete", { ...limited, onRequest: requireUser }, async (request, reply) => {
      const { password } = z.object({ password: z.string().max(200) }).parse(request.body);
      const { id } = request.user;
      if (!(await verifyPassword(password, findById(id).password_hash))) throw new HttpError(400, "Password is incorrect");
      db.prepare("DELETE FROM users WHERE id = ?").run(id);
      return reply.clearCookie(COOKIE, cookieOptions).code(204).send();
    });
  }

  return { requireUser, routes };
}
