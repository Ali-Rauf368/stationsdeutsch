import { useMutation } from "@tanstack/react-query";
import type { FormEvent } from "react";
import type { User } from "../../../shared/types.ts";
import { api, clearSaved, queryClient, save as saveLocally } from "../api.ts";
import { forgetPending, sync } from "../offline.ts";
import { usePageTitle } from "../ui.tsx";

const values = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };

function signedOut() {
  clearSaved();
  queryClient.setQueryData(["me"], null);
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" && q.queryKey[0] !== "vocabulary" });
}

export function Settings({ user }: { user: User }) {
  usePageTitle("Settings");
  const zones = [...new Set([user.timezone, ...Intl.supportedValuesOf("timeZone")])].sort();
  const save = useMutation({
    mutationFn: (v: Record<string, string>) => api<User>("/me", "PATCH", { name: v.name, dailyNew: Number(v.dailyNew), timezone: v.timezone }),
    onSuccess: (u) => { saveLocally("/me", u); queryClient.setQueryData(["me"], u); void queryClient.invalidateQueries({ queryKey: ["stats"] }); },
  });
  const password = useMutation({ mutationFn: ({ body }: { body: object; form: HTMLFormElement }) => api("/me/password", "POST", body), onSuccess: (_r, { form }) => form.reset() });
  const logout = useMutation({ mutationFn: async () => { await sync(user.id); return api("/auth/logout", "POST"); }, onSuccess: signedOut });
  const remove = useMutation({ mutationFn: (body: object) => api("/me/delete", "POST", body), onSuccess: () => { forgetPending(user.id); signedOut(); } });

  return (
    <div className="narrow stack wide-gap">
      <h1>Settings</h1>
      <form className="stack" onSubmit={(e) => save.mutate(values(e))}>
        <h2>Learning</h2>
        <label className="field"><span>Name</span><input name="name" defaultValue={user.name} required maxLength={60} autoComplete="name" /></label>
        <label className="field"><span>New words per day</span><input name="dailyNew" type="number" min={0} max={50} required defaultValue={user.dailyNew} /></label>
        <label className="field"><span>Time zone <small>(decides when a new day starts)</small></span>
          <select name="timezone" defaultValue={user.timezone}>{zones.map((z) => <option key={z}>{z}</option>)}</select>
        </label>
        {save.error && <p className="error" role="alert">{save.error.message}</p>}
        <p className="actions"><button className="button primary" disabled={save.isPending}>Save</button><span role="status">{save.isSuccess && "Saved"}</span></p>
      </form>
      <form className="stack" onSubmit={(e) => password.mutate({ body: values(e), form: e.currentTarget })}>
        <h2>Password</h2>
        <input type="email" name="username" autoComplete="username" value={user.email} readOnly hidden />
        <label className="field"><span>Current password</span><input name="currentPassword" type="password" required autoComplete="current-password" /></label>
        <label className="field"><span>New password <small>(at least 10 characters)</small></span><input name="newPassword" type="password" required minLength={10} autoComplete="new-password" /></label>
        {password.error && <p className="error" role="alert">{password.error.message}</p>}
        <p className="actions"><button className="button" disabled={password.isPending}>Change password</button><span role="status">{password.isSuccess && "Changed. Other devices are signed out."}</span></p>
      </form>
      <section className="stack">
        <h2>Account</h2>
        <p className="muted">Signed in as {user.email}</p>
        {logout.error && <p className="error" role="alert">{logout.error.message}</p>}
        <p><button className="button" onClick={() => logout.mutate()} disabled={logout.isPending}>Sign out</button></p>
        <p><a className="button" href="/api/me/export" download>Download my data</a></p>
        <details>
          <summary>Delete account</summary>
          <form className="stack" onSubmit={(e) => remove.mutate(values(e))}>
            <p>This deletes your account and all your progress, including classes you teach. It can't be undone.</p>
            <label className="field"><span>Password</span><input name="password" type="password" required autoComplete="current-password" /></label>
            {remove.error && <p className="error" role="alert">{remove.error.message}</p>}
            <p><button className="button danger" disabled={remove.isPending}>Delete my account</button></p>
          </form>
        </details>
      </section>
    </div>
  );
}
