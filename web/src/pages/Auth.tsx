import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import type { User } from "../../../shared/types.ts";
import { api, ApiError, clearSaved, queryClient, save } from "../api.ts";
import { Picture, usePageTitle } from "../ui.tsx";

const SAMPLES = [
  { id: 43, article: "das", german: "Stethoskop" },
  { id: 72, article: "der", german: "Rollator" },
  { id: 16, article: "die", german: "Pinzette" },
];

export function Auth() {
  const [joining, setJoining] = useState(false);
  usePageTitle(joining ? "Create account" : "Sign in");
  const submit = useMutation({
    mutationFn: (body: object) => api<User>(joining ? "/auth/register" : "/auth/login", "POST", body),
    onSuccess: (user) => {
      clearSaved();
      save("/me", user);
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" && q.queryKey[0] !== "vocabulary" });
      queryClient.setQueryData(["me"], user);
    },
  });
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    submit.mutate(joining ? { ...values, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } : values);
  };
  const field = submit.error instanceof ApiError ? submit.error.field : undefined;

  return (
    <main className="auth">
      <section>
        <p className="brand" lang="de">Stationsdeutsch</p>
        <h1>Know the German word before you need it on the ward.</h1>
        <p className="muted">220 hospital items with pictures, articles and pronunciation. A few minutes a day is enough.</p>
        <ul className="samples">
          {SAMPLES.map((s) => (
            <li key={s.id}><Picture word={s} /><span lang="de"><span className={`article ${s.article}`}>{s.article}</span> {s.german}</span></li>
          ))}
        </ul>
      </section>
      <form className="panel stack" onSubmit={onSubmit}>
        <h2>{joining ? "Create account" : "Sign in"}</h2>
        {joining && <label className="field"><span>Name</span><input name="name" autoComplete="name" required maxLength={60} aria-invalid={field === "name"} /></label>}
        <label className="field"><span>Email</span><input name="email" type="email" autoComplete="email" required aria-invalid={field === "email"} /></label>
        <label className="field">
          <span>Password{joining && <small> (at least 10 characters)</small>}</span>
          <input name="password" type="password" autoComplete={joining ? "new-password" : "current-password"} required minLength={joining ? 10 : undefined} aria-invalid={field === "password"} />
        </label>
        {submit.error && <p className="error" role="alert">{submit.error.message}</p>}
        <button className="button primary" disabled={submit.isPending}>{joining ? "Create account" : "Sign in"}</button>
        <button type="button" className="link" onClick={() => { setJoining(!joining); submit.reset(); }}>
          {joining ? "I already have an account" : "I'm new here: create an account"}
        </button>
      </form>
    </main>
  );
}
