// The real app with an empty in-memory database. Limits are raised because every test signs up from one address.
import { buildApp } from "../server/app.ts";
import { openDatabase } from "../server/db.ts";

const app = await buildApp({ db: openDatabase(":memory:"), cookieSecure: false, signupLimit: 1000, passwordCost: 2 ** 10 });
await app.listen({ host: "127.0.0.1", port: Number(process.env.PORT) });
