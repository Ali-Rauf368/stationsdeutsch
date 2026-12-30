import { z } from "zod";

const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const schema = z.object({
  NODE_ENV: z.string().default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(0).max(65535).default(4700),
  DATABASE_PATH: z.string().min(1).default("data/stationsdeutsch.db"),
  /** Send the session cookie over HTTPS only. Defaults to true in production. */
  COOKIE_SECURE: flag.optional(),
  /** Set to true only behind a reverse proxy that sets X-Forwarded-For. */
  TRUST_PROXY: flag.default(false),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  const c = parsed.data;
  return {
    host: c.HOST, port: c.PORT, databasePath: c.DATABASE_PATH, trustProxy: c.TRUST_PROXY,
    cookieSecure: c.COOKIE_SECURE ?? c.NODE_ENV === "production",
  };
}
