import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { ClassDetail, ClassList, User } from "../../../shared/types.ts";
import { api, queryClient, useClasses, useVocabulary } from "../api.ts";
import { Await, CategorySelect, usePageTitle } from "../ui.tsx";

const refresh = () => queryClient.invalidateQueries({ queryKey: ["classes"] });
const formatDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const field = (e: FormEvent<HTMLFormElement>, name: string) => { e.preventDefault(); return String(new FormData(e.currentTarget).get(name)); };

export function Homework({ classes }: { classes: ClassList["joined"] }) {
  const { data } = useVocabulary();
  return (
    <ul className="topics">
      {classes.flatMap((c) => c.assignments.map((a) => (
        <li key={a.id}>
          <Link to={`/learn?topic=${a.category}`}>
            <span><strong>{data?.categories.find((x) => x.id === a.category)?.english}</strong><small>{c.name}, due {formatDate(a.dueOn)}</small></span>
            <span className="count">{a.started >= a.total ? "Done" : `${a.started} / ${a.total} started`}</span>
            <span className="bar" aria-hidden><b style={{ width: `${(100 * a.started) / a.total}%` }} /></span>
          </Link>
        </li>
      )))}
    </ul>
  );
}

export function Classes({ user }: { user: User }) {
  usePageTitle("Classes");
  const navigate = useNavigate();
  const classes = useClasses();
  const join = useMutation({
    mutationFn: ({ code }: { code: string; form: HTMLFormElement }) => api<{ name: string }>("/classes/join", "POST", { code }),
    onSuccess: (_r, { form }) => { form.reset(); return refresh(); },
  });
  const create = useMutation({
    mutationFn: (name: string) => api<{ id: number }>("/classes", "POST", { name }),
    onSuccess: ({ id }) => { void refresh(); void navigate(`/classes/${id}`); },
  });
  const leave = useMutation({ mutationFn: (id: number) => api(`/classes/${id}/members/${user.id}`, "DELETE"), onSuccess: refresh });
  return (
    <div className="stack wide-gap">
      <h1>Classes</h1>
      <Await query={classes}>{(c) => (
        <>
          {c.joined.length > 0 && (
            <section className="stack">
              <h2>Your classes</h2>
              {c.joined.map((x) => (
                <article key={x.id} className="panel stack">
                  <div className="row"><h3>{x.name}<small> with {x.teacher}</small></h3>
                    <button className="button" disabled={leave.isPending} onClick={() => confirm(`Leave ${x.name}? Your learning progress stays.`) && leave.mutate(x.id)}>Leave</button></div>
                  {x.assignments.length ? <Homework classes={[x]} /> : <p className="muted">No homework right now.</p>}
                </article>
              ))}
              {leave.error && <p className="error" role="alert">{leave.error.message}</p>}
            </section>
          )}
          {c.teaching.length > 0 && (
            <section>
              <h2>Classes you teach</h2>
              <ul className="links">{c.teaching.map((x) => (
                <li key={x.id}><Link to={`/classes/${x.id}`}><strong>{x.name}</strong><span className="count">{x.memberCount} {x.memberCount === 1 ? "learner" : "learners"}</span></Link></li>
              ))}</ul>
            </section>
          )}
        </>
      )}</Await>
      <div className="split">
        <form className="stack" onSubmit={(e) => join.mutate({ code: field(e, "code"), form: e.currentTarget })}>
          <h2>Join a class</h2>
          <label className="field"><span>Class code</span><input name="code" required maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} /></label>
          <p className="muted">Your teacher will see your name, how many words you have started and mastered, and when you last practised. They won't see your email.</p>
          {join.error && <p className="error" role="alert">{join.error.message}</p>}
          <p className="actions"><button className="button" disabled={join.isPending}>Join class</button><span role="status">{join.data && `You joined ${join.data.name}`}</span></p>
        </form>
        <form className="stack" onSubmit={(e) => create.mutate(field(e, "name"))}>
          <h2>Teach a class</h2>
          <label className="field"><span>Class name</span><input name="name" required maxLength={80} autoComplete="off" /></label>
          <p className="muted">You get a code to share. Then you can set homework and see how everyone is doing.</p>
          {create.error && <p className="error" role="alert">{create.error.message}</p>}
          <p><button className="button" disabled={create.isPending}>Create class</button></p>
        </form>
      </div>
    </div>
  );
}

export function ClassPage() {
  const { id } = useParams();
  const detail = useQuery({ queryKey: ["classes", id], queryFn: () => api<ClassDetail>(`/classes/${id}`), staleTime: 0 });
  usePageTitle(detail.data?.name ?? "Class");
  return (
    <div className="stack wide-gap">
      <p><Link to="/classes">All classes</Link></p>
      <Await query={detail}>{(c) => <Teacher detail={c} />}</Await>
    </div>
  );
}

function Teacher({ detail: c }: { detail: ClassDetail }) {
  const navigate = useNavigate();
  const { data: vocabulary } = useVocabulary();
  const [category, setCategory] = useState("");
  const topic = (cat: string) => vocabulary?.categories.find((x) => x.id === cat)?.english ?? cat;
  const change = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: object }) => api(`/classes/${c.id}${path}`, method, body),
    onSuccess: (_r, { path, method }) => {
      if (!path && method === "DELETE") { void navigate("/classes"); queryClient.removeQueries({ queryKey: ["classes", String(c.id)] }); }
      return refresh();
    },
  });
  const code = `${c.code.slice(0, 4)}-${c.code.slice(4)}`;
  return (
    <>
      <section className="today">
        <div><h1>{c.name}</h1><p className="muted">Learners join with this code under Classes.</p></div>
        <div><p className="code">{code}</p>
          <button className="link" onClick={() => confirm("Make a new code? The old one stops working. Current learners stay in the class.") && change.mutate({ path: "/code", method: "POST" })}>Make a new code</button></div>
      </section>
      {change.error && <p className="error" role="alert">{change.error.message}</p>}
      <section className="stack">
        <h2>Homework</h2>
        {c.assignments.length > 0 && (
          <ul className="links">{c.assignments.map((a, i) => (
            <li key={a.id} className="row"><span><strong>{topic(a.category)}</strong><small> due {formatDate(a.dueOn)}</small></span>
              <span className="count">{c.members.filter((m) => m.homework[i]! >= a.total).length} of {c.members.length} done</span>
              <button className="button" aria-label={`Remove homework: ${topic(a.category)}`} onClick={() => change.mutate({ path: `/assignments/${a.id}`, method: "DELETE" })}>Remove</button></li>
          ))}</ul>
        )}
        <form className="assign" onSubmit={(e) => change.mutate({ path: "/assignments", method: "POST", body: { category, dueOn: field(e, "dueOn") } })}>
          <CategorySelect value={category} onChange={setCategory} allLabel="Choose a topic" />
          <label className="field"><span>Due</span><input name="dueOn" type="date" required /></label>
          <button className="button primary" disabled={!category || change.isPending}>Set homework</button>
        </form>
      </section>
      <section>
        <h2>Learners</h2>
        {c.members.length === 0 ? <p className="muted">Nobody has joined yet. Share the code {code} with your class.</p> : (
          <div className="table" role="region" aria-label="Learners" tabIndex={0}>
            <table>
              <thead><tr><th scope="col">Name</th><th scope="col">Last practised</th><th scope="col">Reviews, 7 days</th><th scope="col">Started</th><th scope="col">Mastered</th>
                {c.assignments.map((a) => <th key={a.id} scope="col">{topic(a.category)}</th>)}<th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{c.members.map((m) => (
                <tr key={m.id}><th scope="row">{m.name}</th><td>{m.lastActive ? formatDate(m.lastActive) : "Not yet"}</td><td>{m.reviewsThisWeek}</td><td>{m.started}</td><td>{m.mastered}</td>
                  {c.assignments.map((a, i) => <td key={a.id}>{m.homework[i]} / {a.total}</td>)}
                  <td><button className="link" aria-label={`Remove ${m.name}`} onClick={() => confirm(`Remove ${m.name} from this class?`) && change.mutate({ path: `/members/${m.id}`, method: "DELETE" })}>Remove</button></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
      <p><button className="button danger" onClick={() => confirm(`Delete ${c.name}? Learners keep their own progress.`) && change.mutate({ path: "", method: "DELETE" })}>Delete class</button></p>
    </>
  );
}
