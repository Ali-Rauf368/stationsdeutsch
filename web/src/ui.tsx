import { Volume2 } from "lucide-react";
import { Component, useEffect, type ReactNode } from "react";
import { withArticle, type Word } from "../../shared/types.ts";
import { useVocabulary } from "./api.ts";

export function usePageTitle(title: string) {
  useEffect(() => { document.title = `${title} · Stationsdeutsch`; }, [title]);
}

export const Loading = () => <p className="muted center" role="status">Loading…</p>;

export function Failed({ error, retry }: { error: Error; retry?: () => void }) {
  return (
    <div className="notice bad" role="alert">
      <p>{error.message}</p>
      {retry && <button className="button" onClick={retry}>Try again</button>}
    </div>
  );
}

/** Shows loading and error states until a query has data. */
export function Await<T>({ query, children }: {
  query: { data: T | undefined; error: Error | null; refetch: () => unknown };
  children: (data: NonNullable<T>) => ReactNode;
}) {
  if (query.data) return children(query.data);
  return query.error ? <Failed error={query.error} retry={() => void query.refetch()} /> : <Loading />;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="notice bad" role="alert">
        <p>This page stopped working. Your saved progress is safe.</p>
        <button className="button" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}

export function German({ word }: { word: Word }) {
  const article = word.article === "plural" ? "die" : word.article;
  return (
    <span lang="de" className="german">
      <span className={`article ${word.article}`}>{article}</span> {word.german}
      {word.article === "plural" && <span className="plural-mark" lang="en"> plural</span>}
    </span>
  );
}

export const Picture = ({ word, alt = "" }: { word: Pick<Word, "id">; alt?: string }) => (
  <span className="picture"><img src={`/images/${word.id}.jpg`} alt={alt} loading="lazy" /></span>
);

export const canSpeak = "speechSynthesis" in window;
export function speak(word: Word | string) {
  if (!canSpeak) return;
  const utterance = new SpeechSynthesisUtterance(typeof word === "string" ? word : withArticle(word));
  utterance.lang = "de-DE";
  utterance.rate = 0.9;
  const voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith("de"));
  if (voice) utterance.voice = voice;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}
export const SpeakButton = ({ word }: { word: Word }) => canSpeak
  ? <button type="button" className="icon-button" onClick={() => speak(word)} aria-label={`Listen to ${withArticle(word)}`}><Volume2 aria-hidden /></button>
  : null;

export function CategorySelect({ value, onChange, allLabel = "All topics" }: { value: string; onChange: (id: string) => void; allLabel?: string }) {
  const { data } = useVocabulary();
  return (
    <label className="field">
      <span>Topic</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {data?.categories.map((c) => <option key={c.id} value={c.id}>{c.english}</option>)}
      </select>
    </label>
  );
}

/** Calls the handler for key presses that aren't meant for a form field or a focused button. */
export function useKeys(handler: (key: string) => boolean) {
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const target = event.target as HTMLElement;
      if (target.closest("input, select, textarea")) return;
      if ((event.key === " " || event.key === "Enter") && target.closest("button, a, summary")) return;
      if (handler(event.key)) event.preventDefault();
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  });
}
