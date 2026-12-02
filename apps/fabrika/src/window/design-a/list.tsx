import { Heading } from "@manti-ui/react";
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { clock, type List, STATE } from "./data.ts";
import { moveRow, T, Ticks, textStyles, typing } from "./parts.tsx";

// Design A's tracker: a list, as Linear's issue list. One row per ticket: its state in a mark and
// a word, its number, its title, what it last said, and when. The picked row, the one sent down
// the pipe to the ticket, is a full-row fill and stronger text. No accent here: a ticket that
// waits on you says so in words, and its ask is drawn once, in the ticket (P2).

export function ListA({ view }: { readonly view: List }): ReactNode {
  const [picked, setPicked] = useState(view.picked);
  const root = useRef<HTMLDivElement>(null);
  const head = useId();
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!typing(e) && root.current !== null && moveRow(root.current, e)) {
      e.preventDefault();
    }
  };
  const turns = view.rows.filter((r) => r.state === "turn").length;
  return (
    <div className="view dA dA-list" ref={root} onKeyDown={onKeyDown}>
      <header className="dA-list-head">
        <Heading level={1} id={head} {...textStyles.strong}>
          Open
        </Heading>
        <T s="label">{view.rows.length}</T>
        <T s="label" className="dA-list-sum">
          {turns === 0 ? "nothing waits on you" : `${turns} waits on you`}
        </T>
      </header>
      <ul className="dA-list-rows" aria-labelledby={head}>
        {view.rows.map((r) => (
          <li key={`${r.repo ?? ""}${r.number}`}>
            <button
              type="button"
              data-row
              className="dA-list-row"
              data-state={r.state}
              aria-current={r.number === picked || undefined}
              aria-label={`${r.repo === null ? "" : `${r.repo} `}#${r.number}, ${r.title.replaceAll("`", "")}, ${STATE[r.state].word}: ${r.said}`}
              onClick={() => setPicked(r.number)}
            >
              <span className="dA-list-mark" data-state={r.state} aria-hidden="true">
                {STATE[r.state].mark}
              </span>
              <T s="label" className="dA-list-num">
                {r.repo === null ? "" : `${r.repo} `}#{r.number}
              </T>
              <T s="strong" className="dA-list-title">
                <Ticks text={r.title} />
              </T>
              <span className="dA-list-said">
                <span className="dA-state" data-state={r.state}>
                  <T s="body">{STATE[r.state].word}</T>
                </span>
                <T s="quiet"> · {r.said}</T>
              </span>
              <T s="label" className="dA-list-at">
                {clock(r.at)}
              </T>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
