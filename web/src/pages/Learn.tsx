import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { RATINGS, type Rating, type ReviewResult, type StudyCard, type StudyQueue, type Word } from "../../../shared/types.ts";
import { api, queryClient, useVocabulary, withRetry } from "../api.ts";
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

export function Learn() {
  usePageTitle("Learn");
  const [params, setParams] = useSearchParams();
  const topic = params.get("topic") ?? "";
  const [round, setRound] = useState(0);
  const vocabulary = useVocabulary();
  const queue = useQuery({
    queryKey: ["queue", topic, round],
    queryFn: () => api<StudyQueue>(`/study/queue${topic ? `?category=${encodeURIComponent(topic)}` : ""}`),
    staleTime: Infinity, gcTime: 0, refetchOnReconnect: false,
  });
  return (
    <div className="narrow stack">
      <h1 className="sr-only">Learn</h1>
      <CategorySelect value={topic} onChange={(id) => setParams(id ? { topic: id } : {})} />
      <Await query={vocabulary}>{(v) => (
        <Await query={queue}>{(q) => (
          <Session key={`${topic}/${round}`} cards={q.cards} words={v.byId} onMore={() => setRound(round + 1)} />
        )}</Await>
      )}</Await>
    </div>
  );
}

function Session({ cards, words, onMore }: { cards: StudyCard[]; words: Map<number, Word>; onMore: () => void }) {
  const [pending, setPending] = useState(cards);
  const [revealed, setRevealed] = useState(false);
  const [done, setDone] = useState(0);
  const reviewId = useRef<string | null>(null);
  const card = pending[0];
  const word = card && words.get(card.wordId);

  const rate = useMutation({
    // The id stays the same until the server confirms, so a retry can't count twice.
    mutationFn: (rating: Rating) => {
      const id = (reviewId.current ??= randomId());
      return withRetry(() => api<ReviewResult>("/study/reviews", "POST", { id, wordId: card!.wordId, rating }));
    },
    onSuccess: (result) => {
      reviewId.current = null;
      void queryClient.invalidateQueries({ queryKey: ["stats"] });
      const returns = result.dueAt - Date.now() <= SAME_SESSION;
      setPending(([, ...rest]) => (returns ? [...rest, result.card] : rest));
      if (!returns) setDone((n) => n + 1);
      setRevealed(false);
    },
  });
  const reveal = () => { setRevealed(true); if (word) speak(word); };
  useKeys((key) => {
    if (!card) return false;
    if (!revealed) { if (key !== " " && key !== "Enter") return false; reveal(); return true; }
    const rating = RATINGS[Number(key) - 1];
    if (!rating || rate.isPending) return false;
    rate.mutate(rating);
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
  return (
    <>
      <div className="progress" role="progressbar" aria-label="Words finished" aria-valuemin={0} aria-valuemax={done + pending.length} aria-valuenow={done}>
        <i style={{ width: `${(100 * done) / (done + pending.length)}%` }} />
      </div>
      <article className="panel card">
        <p className="muted">{card.isNew ? "New word" : "Review"}</p>
        <Picture word={word} />
        <p className="prompt">{word.english}</p>
        <div className="answer" aria-live="polite">
          {revealed && <><German word={word} /><SpeakButton word={word} /></>}
        </div>
      </article>
      {rate.error && <p className="error" role="alert">{rate.error.message} Your answer isn't saved yet: choose it again.</p>}
      {revealed ? (
        <div className="ratings" role="group" aria-label="How well did you know it?">
          {RATINGS.map((r, i) => (
            <button key={r} className="button" disabled={rate.isPending} onClick={() => rate.mutate(r)}>
              <strong>{LABELS[r]}</strong><small>{formatWait(card.next[r])}</small><kbd aria-hidden>{i + 1}</kbd>
            </button>
          ))}
        </div>
      ) : <button className="button primary big" onClick={reveal}>Show German word</button>}
    </>
  );
}

/** crypto.randomUUID needs HTTPS; this also works on a plain-HTTP home network. */
function randomId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
