import { useMutation } from "@tanstack/react-query";
import { Volume2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Quiz, QuizAnswer, QuizMode, Word } from "../../../shared/types.ts";
import { api, queryClient, useVocabulary, withRetry } from "../api.ts";
import { Await, CategorySelect, German, Picture, SpeakButton, canSpeak, speak, useKeys, usePageTitle } from "../ui.tsx";

const MODES: { id: QuizMode; title: string; text: string }[] = [
  { id: "picture", title: "Picture", text: "See a picture, choose the German word" },
  { id: "german", title: "Meaning", text: "Read the German word, choose the English one" },
  { id: "article", title: "der, die or das", text: "Choose the right article" },
  { id: "typing", title: "Typing", text: "Write the German word yourself" },
  ...(canSpeak ? [{ id: "listening" as const, title: "Listening", text: "Hear the German word, choose the English one" }] : []),
];

export function QuizPage() {
  usePageTitle("Quiz");
  const [mode, setMode] = useState<QuizMode>("picture");
  const [category, setCategory] = useState("");
  const vocabulary = useVocabulary();
  const start = useMutation({
    mutationFn: () => api<Quiz>("/quizzes", "POST", { mode, category: category || undefined, count: 10 }),
  });
  if (start.data) {
    return (
      <Await query={vocabulary}>{(v) => (
        <Round key={start.data.id} quiz={start.data} words={v.byId} again={() => start.mutate()} change={() => start.reset()} />
      )}</Await>
    );
  }
  return (
    <form className="narrow stack" onSubmit={(e) => { e.preventDefault(); start.mutate(); }}>
      <h1>Quiz</h1>
      <fieldset className="modes">
        <legend>What do you want to practise?</legend>
        {MODES.map((m) => (
          <label key={m.id}>
            <input type="radio" name="mode" checked={mode === m.id} onChange={() => setMode(m.id)} />
            <span><strong>{m.title}</strong><small>{m.text}</small></span>
          </label>
        ))}
      </fieldset>
      <CategorySelect value={category} onChange={setCategory} />
      {start.error && <p className="error" role="alert">{start.error.message}</p>}
      <button className="button primary big" disabled={start.isPending}>Start 10 questions</button>
    </form>
  );
}

function Round({ quiz, words, again, change }: { quiz: Quiz; words: Map<number, Word>; again: () => void; change: () => void }) {
  const [index, setIndex] = useState(0);
  const [given, setGiven] = useState("");
  const [results, setResults] = useState<QuizAnswer[]>([]);
  const nextButton = useRef<HTMLButtonElement>(null);
  const question = quiz.questions[index];
  const result = results[index];
  const total = quiz.questions.length;

  const answer = useMutation({
    mutationFn: (text: string) => withRetry(() => api<QuizAnswer>(`/quizzes/${quiz.id}/answers`, "POST", { position: index, answer: text })),
    onSuccess: (r) => {
      setResults((all) => [...all, r]);
      void queryClient.invalidateQueries({ queryKey: ["stats"] });
    },
  });
  const choose = (text: string) => {
    if (result || answer.isPending) return;
    setGiven(text);
    answer.mutate(text);
  };
  const next = () => { setIndex(index + 1); setGiven(""); answer.reset(); };
  useEffect(() => { if (result) nextButton.current?.focus(); }, [result]);
  const spoken = quiz.mode === "listening" ? question?.prompt : undefined;
  useEffect(() => { if (spoken) speak(spoken); }, [spoken]);
  useKeys((key) => {
    const option = question?.options?.[Number(key) - 1];
    if (!option || result) return false;
    choose(option);
    return true;
  });

  if (!question) {
    const wrong = results.filter((r) => !r.correct);
    return (
      <div className="narrow stack">
        <h1>{total - wrong.length} of {total} right</h1>
        {wrong.length === 0 ? <p className="muted">No mistakes this time.</p> : (
          <section><h2>Look at these again</h2>
            <ul className="weak">{wrong.map((r) => {
              const w = words.get(r.wordId);
              return w && <li key={r.wordId}><Picture word={w} /><span><German word={w} /><small>{w.english}</small></span><SpeakButton word={w} /></li>;
            })}</ul>
          </section>
        )}
        <p className="actions"><button className="button primary" onClick={again}>New round</button><button className="button" onClick={change}>Change quiz</button></p>
      </div>
    );
  }

  const word = result && words.get(result.wordId);
  const submitTyped = (e: FormEvent) => { e.preventDefault(); if (given.trim()) choose(given); };
  return (
    <div className="narrow stack">
      <h1 className="sr-only">Quiz</h1>
      <p className="muted">Question {index + 1} of {total}</p>
      <article className="panel card">
        {question.wordId && <Picture word={{ id: question.wordId }} alt={quiz.mode === "picture" ? "Which item is this?" : ""} />}
        {spoken
          ? <><button type="button" className="button" onClick={() => speak(spoken)}><Volume2 aria-hidden />Play again</button><p className="prompt">What did you hear?</p></>
          : <p className="prompt" lang={quiz.mode === "german" || quiz.mode === "article" ? "de" : undefined}>{question.prompt || "What is this in German?"}</p>}
      </article>
      {question.options ? (
        <div className={quiz.mode === "article" ? "options three" : "options"}>
          {question.options.map((o, i) => {
            const state = !result ? "" : o === result.solution ? "right" : o === given ? "wrong" : "";
            return (
              <button key={o} className={`button ${state}`} disabled={!!result || answer.isPending} lang={quiz.mode === "german" || quiz.mode === "listening" ? undefined : "de"} onClick={() => choose(o)}>
                <kbd aria-hidden>{i + 1}</kbd>{o}
              </button>
            );
          })}
        </div>
      ) : (
        <form className="typed" onSubmit={submitTyped}>
          <label className="field"><span>German word</span>
            <input key={index} autoFocus lang="de" value={given} onChange={(e) => setGiven(e.target.value)} readOnly={!!result} maxLength={200}
              autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
            <small>You can write ae, oe, ue and ss. The article is optional.</small>
          </label>
          {!result && <button className="button primary" disabled={!given.trim() || answer.isPending}>Check</button>}
        </form>
      )}
      {answer.error && (
        <div className="notice bad" role="alert"><p>{answer.error.message}</p><button className="button" onClick={() => answer.mutate(given)}>Try again</button></div>
      )}
      <div aria-live="polite">
        {result && word && (
          <div className={`notice ${result.correct ? "good" : "bad"}`}>
            <p><strong>{result.correct ? "Right" : "Not quite"}</strong><br /><German word={word} /> <span className="muted">{word.english}</span></p>
            <SpeakButton word={word} />
          </div>
        )}
      </div>
      {result && <button ref={nextButton} className="button primary big" onClick={next}>{index + 1 < total ? "Next question" : "See result"}</button>}
    </div>
  );
}
