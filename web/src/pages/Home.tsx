import { Link } from "react-router";
import type { User } from "../../../shared/types.ts";
import { useClasses, useStats, useVocabulary } from "../api.ts";
import { Homework } from "./Classes.tsx";
import { Await, German, Picture, usePageTitle } from "../ui.tsx";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const dayName = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...options });

export function Home({ user }: { user: User }) {
  usePageTitle("Today");
  const stats = useStats();
  const vocabulary = useVocabulary();
  const homework = useClasses().data?.joined.filter((c) => c.assignments.some((a) => a.started < a.total)) ?? [];
  return (
    <Await query={stats}>{(s) => {
      const waiting = s.dueCount + s.newCount;
      const busiest = Math.max(1, ...s.activity.map((d) => d.count));
      return (
        <div className="stack wide-gap">
          <section className="today">
            <div>
              <h1>{waiting ? `${plural(waiting, "word")} for you today, ${user.name}` : `You're done for today, ${user.name}`}</h1>
              <p className="muted">
                {waiting
                  ? `${plural(s.dueCount, "review")} and ${plural(s.newCount, "new word")}.`
                  : "New words and reviews arrive tomorrow. A quiz is good practice until then."}
              </p>
              <p className="actions">
                {waiting > 0 && <Link className="button primary" to="/learn">Start learning</Link>}
                <Link className={waiting ? "button" : "button primary"} to="/quiz">Take a quiz</Link>
              </p>
            </div>
            <dl className="figures">
              <div><dt>Day streak</dt><dd>{s.streak}</dd></div>
              <div><dt>Reviews today</dt><dd>{s.reviewedToday}</dd></div>
              <div><dt>Words started</dt><dd>{s.categories.reduce((n, c) => n + c.started, 0)}<small> / {s.categories.reduce((n, c) => n + c.total, 0)}</small></dd></div>
            </dl>
          </section>

          {homework.length > 0 && <section><h2>Homework</h2><Homework classes={homework} /></section>}

          <section>
            <h2>Topics</h2>
            <Await query={vocabulary}>{(v) => (
              <ul className="topics">
                {v.categories.map((c) => {
                  const p = s.categories.find((x) => x.id === c.id)!;
                  return (
                    <li key={c.id}>
                      <Link to={`/learn?topic=${c.id}`}>
                        <span><strong>{c.english}</strong><small lang="de">{c.german}</small></span>
                        <span className="count">{p.started} / {p.total} started{p.mastered > 0 && `, ${p.mastered} mastered`}</span>
                        <span className="bar" aria-hidden>
                          <i style={{ width: `${(100 * p.started) / p.total}%` }} /><b style={{ width: `${(100 * p.mastered) / p.total}%` }} />
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}</Await>
          </section>

          <div className="split">
            <section>
              <h2>Reviews in the last 14 days</h2>
              <ol className="activity">
                {s.activity.map((d) => (
                  <li key={d.date} title={`${dayName(d.date, { day: "numeric", month: "long" })}: ${plural(d.count, "review")}`}>
                    <span className="column" aria-hidden><i style={{ height: `${(100 * d.count) / busiest}%` }} /></span>
                    <span aria-hidden>{dayName(d.date, { weekday: "narrow" })}</span>
                    <span className="sr-only">{dayName(d.date, { day: "numeric", month: "long" })}: {plural(d.count, "review")}</span>
                  </li>
                ))}
              </ol>
            </section>
            <section>
              <h2>Words to practise</h2>
              {s.weakWords.length === 0
                ? <p className="muted">Words you get wrong will appear here.</p>
                : <ul className="weak">
                    {s.weakWords.map((w) => {
                      const word = vocabulary.data?.byId.get(w.wordId);
                      return word && (
                        <li key={w.wordId}><Picture word={word} /><span><German word={word} /><small>{word.english}</small></span>
                          <span className="count">wrong {w.wrong} of {w.attempts}</span></li>
                      );
                    })}
                  </ul>}
            </section>
          </div>
        </div>
      );
    }}</Await>
  );
}
