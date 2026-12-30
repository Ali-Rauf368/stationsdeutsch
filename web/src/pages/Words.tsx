import { useDeferredValue, useState } from "react";
import { normalize } from "../../../shared/answers.ts";
import { withArticle } from "../../../shared/types.ts";
import { useVocabulary } from "../api.ts";
import { Await, CategorySelect, German, Picture, SpeakButton, usePageTitle } from "../ui.tsx";

export function Words() {
  usePageTitle("Words");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const needle = normalize(useDeferredValue(search));
  return (
    <div className="stack">
      <h1>Words</h1>
      <div className="filters">
        <label className="field"><span>Search German or English</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        <CategorySelect value={category} onChange={setCategory} />
      </div>
      <Await query={useVocabulary()}>{(v) => {
        const found = v.words.filter((w) => (!category || w.category === category)
          && (normalize(withArticle(w)).includes(needle) || normalize(w.english).includes(needle)));
        return (
          <>
            <p className="muted" role="status">{found.length} {found.length === 1 ? "word" : "words"}</p>
            {found.length === 0 && <button className="button" onClick={() => { setSearch(""); setCategory(""); }}>Clear search and topic</button>}
            <ul className="words">
              {found.map((w) => (
                <li key={w.id}>
                  <Picture word={w} />
                  <div><German word={w} /><span>{w.english}</span>
                    {w.source ? <a href={w.source} target="_blank" rel="noreferrer">Photo: Wikimedia<span className="sr-only">, {w.german}</span></a> : <small>Drawing</small>}
                  </div>
                  <SpeakButton word={w} />
                </li>
              ))}
            </ul>
          </>
        );
      }}</Await>
    </div>
  );
}
