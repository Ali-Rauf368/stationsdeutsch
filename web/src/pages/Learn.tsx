import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { RATINGS, type Rating, type StudyCard, type StudyQueue, type User, type Word } from "../../../shared/types.ts";
import { schedule } from "../../../shared/schedule.ts";
import { save, savedApi, useVocabulary } from "../api.ts";
import { addReview, pendingReviews, sync } from "../offline.ts";
import { Await, CategorySelect, German, Picture, SpeakButton, speak, useKeys, usePageTitle } from "../ui.tsx";

const LABELS: Record<Rating, string> = { again: "Forgot", hard: "Hard", good: "Good", easy: "Easy" };
/** Cards due again this soon come back in the same session. */
const SAME_SESSION = 15 * 60_000;

function formatWait(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (ms <= SAME_SESSION) return `${minutes} min`;
  // Longer waits end at midnight, so round up to whole days.
  const days = Math.ceil(ms / 86_400_000);
  return days === 1 ? "tomorrow" : `${days} days`;
}

export function Learn({ user }: { user: User }) {
  usePageTitle("Learn");
  const [params, setParams] = useSearchParams();
  const topic = params.get("topic") ?? "";
  const [round, setRound] = useState(0);
  const vocabulary = useVocabulary();
  const path = `/study/queue${topic ? `?category=${encodeURIComponent(topic)}` : ""}`;
  const queue = useQuery({
    queryKey: ["queue", topic, round],
    queryFn: async () => {
      // Send waiting answers first, or the server would offer those words again.
      await sync(user.id);
      const data = await savedApi<StudyQueue>(path);
      const waiting = new Set(pendingReviews(user.id).map((r) => r.wordId));
      // A saved queue already reflects earlier answers, including words that must come back.
      return { ...data, cards: data.cards.filter((c) => c.state.dueAt > 0 || !waiting.has(c.wordId)) };
    },
    staleTime: Infinity, gcTime: 0, refetchOnReconnect: false,
  });
  return (
    <div className="narrow stack">
      <h1 className="sr-only">Learn</h1>
      <CategorySelect value={topic} onChange={(id) => setParams(id ? { topic: id } : {})} />
      <Await query={vocabulary}>{(v) => (
        <Await query={queue}>{(q) => (
          <Session key={`${topic}/${round}`} user={user} path={path} cards={q.cards} words={v.byId} onMore={() => setRound(round + 1)} />
        )}</Await>
      )}</Await>
    </div>
  );
}

function Session({ user, path, cards, words, onMore }: { user: User; path: string; cards: StudyCard[]; words: Map<number, Word>; onMore: () => void }) {
  const [pending, setPending] = useState(cards);
  const [revealed, setRevealed] = useState(false);
  const [done, setDone] = useState(0);
  const card = pending[0];
  const word = card && words.get(card.wordId);

  // Load the pictures now, so the round can be finished without a connection.
  useEffect(() => { for (const c of cards) new Image().src = `/images/${c.wordId}.jpg`; }, [cards]);

  // The answer is stored on the device and sent in the background, so learning never waits for the network.
  const rate = (rating: Rating) => {
    if (!card) return;
    const now = Date.now();
    const state = schedule(card.state, rating, now, user.timezone);
    addReview(user, card.wordId, rating, now);
    const returns = state.dueAt - now <= SAME_SESSION;
    const rest = pending.slice(1);
    const remaining = returns ? [...rest, { wordId: card.wordId, state }] : rest;
    setPending(remaining);
    save(path, { cards: remaining, dueCount: 0, newCount: 0 } satisfies StudyQueue);
    if (!returns) setDone(done + 1);
    setRevealed(false);
  };
  const reveal = () => { setRevealed(true); if (word) speak(word); };
  useKeys((key) => {
    if (!card) return false;
    if (!revealed) { if (key !== " " && key !== "Enter") return false; reveal(); return true; }
    const rating = RATINGS[Number(key) - 1];
    if (!rating) return false;
    rate(rating);
    return true;
  });

  if (!card || !word) {
    return (
      <div className="panel stack center">
        <h2>{done ? `${done} ${done === 1 ? "word" : "words"} learned in this round` : "Nothing to learn here right now"}</h2>
        <p className="muted">{done ? "You can check for more, or test yourself with a quiz." : "You've reached today's limit for this topic. You can raise the number of new words in Settings."}</p>
        <p className="actions">
          {done > 0 && <button className="button primary" onClick={onMore}>Check for more</button>}
          <Link className="button" to="/quiz">Take a quiz</Link>
        </p>
      </div>
    );
  }
  const now = Date.now();
  return (
    <>
      <div className="progress" role="progressbar" aria-label="Words finished" aria-valuemin={0} aria-valuemax={done + pending.length} aria-valuenow={done}>
        <i style={{ width: `${(100 * done) / (done + pending.length)}%` }} />
      </div>
      <article className="panel card">
        <p className="muted">{card.state.reps === 0 ? "New word" : "Review"}</p>
        <Picture word={word} />
        <p className="prompt">{word.english}</p>
        <div className="answer" aria-live="polite">
          {revealed && <><German word={word} /><SpeakButton word={word} /></>}
        </div>
      </article>
      {revealed ? (
        <div className="ratings" role="group" aria-label="How well did you know it?">
          {RATINGS.map((r, i) => (
            <button key={r} className="button" onClick={() => rate(r)}>
              <strong>{LABELS[r]}</strong><small>{formatWait(schedule(card.state, r, now, user.timezone).dueAt - now)}</small><kbd aria-hidden>{i + 1}</kbd>
            </button>
          ))}
        </div>
      ) : <button className="button primary big" onClick={reveal}>Show German word</button>}
    </>
  );
}
