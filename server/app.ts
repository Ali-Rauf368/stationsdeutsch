import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyError } from "fastify";
import { ZodError } from "zod";
import { createAuth } from "./auth.ts";
import { classRoutes } from "./classes.ts";
import { HttpError } from "./errors.ts";
import { quizRoutes } from "./quiz.ts";
import { studyRoutes } from "./study.ts";
import { vocabulary } from "./vocabulary.ts";

export interface AppOptions {
  db: DatabaseSync;
  cookieSecure: boolean;
  trustProxy?: boolean;
  logger?: boolean;
  /** Attempts per minute to sign in to one account, or to confirm a password. */
  loginLimit?: number;
  /** Sign-ups, and tries at a class code, per minute and address. A whole class may share one address. */
  signupLimit?: number;
  /** Lowered in tests only. */
  passwordCost?: number;
  clock?: () => number;
  webRoot?: string;
}

export async function buildApp(options: AppOptions) {
  const { db, signupLimit = 60, clock = Date.now, webRoot = join(import.meta.dirname, "../dist") } = options;
  const app = Fastify({ logger: options.logger ?? false, trustProxy: options.trustProxy ?? false, bodyLimit: 16 * 1024 });
  // JSON only: a cross-site form can't send it.
  app.removeContentTypeParser("text/plain");

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      return reply.code(400).send({ error: issue?.message ?? "Invalid request", field: issue?.path.join(".") || undefined });
    }
    const status = error.statusCode ?? 500;
    if (error instanceof HttpError || status < 500) return reply.code(status).send({ error: error.message });
    request.log.error(error);
    return reply.code(500).send({ error: "Something went wrong on our side" });
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:"], fontSrc: ["'self'"],
        workerSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], upgradeInsecureRequests: null,
      },
    },
    strictTransportSecurity: options.cookieSecure,
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    max: 600, timeWindow: "1 minute",
    allowList: (request) => !request.url.startsWith("/api/"),
    errorResponseBuilder: (_request, context) => new HttpError(429, `Too many attempts. Try again in ${context.after}.`),
  });

  app.addHook("onRequest", async (request) => {
    const site = request.headers["sec-fetch-site"];
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && site && site !== "same-origin" && site !== "none") {
      throw new HttpError(403, "Cross-site request blocked");
    }
  });
  app.addHook("onSend", async (request, reply) => {
    if (request.url.startsWith("/api/") && !reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
  });

  const auth = createAuth(db, { cookieSecure: options.cookieSecure, loginLimit: options.loginLimit ?? 10, signupLimit, passwordCost: options.passwordCost });
  app.get("/api/health", async () => {
    db.prepare("SELECT 1").get();
    return { status: "ok" };
  });
  app.get("/api/vocabulary", async (_request, reply) => {
    reply.header("cache-control", "public, max-age=300");
    return vocabulary;
  });
  await app.register(auth.routes);
  await app.register(async (secured) => {
    secured.addHook("onRequest", auth.requireUser);
    await secured.register(studyRoutes(db, clock));
    await secured.register(quizRoutes(db, clock));
    await secured.register(classRoutes(db, { clock, joinLimit: signupLimit }));
  });

  const hasWeb = existsSync(join(webRoot, "index.html"));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: webRoot,
      cacheControl: false,
      setHeaders: (response, path) => {
        // Files in assets/ have a content hash in their name.
        response.header("cache-control", path.includes("/assets/") ? "public, max-age=31536000, immutable"
          : path.includes("/images/") ? "public, max-age=86400" : "no-cache");
      },
    });
  }
  app.setNotFoundHandler((request, reply) => {
    const isPage = request.method === "GET" && !request.url.startsWith("/api/") && request.headers.accept?.includes("text/html");
    if (hasWeb && isPage) return reply.header("cache-control", "no-cache").sendFile("index.html");
    return reply.code(404).send({ error: "Not found" });
  });
  return app;
}
