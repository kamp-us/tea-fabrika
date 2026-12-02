import { Heading, Kbd, Text } from "@manti-ui/react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type NowMsg, type NowRow, type NowShown, type Signer } from "./now-data.ts";

// A design tryout (guidelines study, design D, "the cockpit"), today's version. Not a program
// yet: the window alone, drawn from data a shot script hands it (now-shots.ts).
//
// The `now` tile is dark when all is well, like an airliner's dark cockpit: it lights a row only
// where the person must act. Three kinds of row light it, each with its own mark and word:
//
//   your turn   an ask waits on you                  ring mark, "Your turn"
//   started     something started and has gone quiet  arrow mark, "Started 35 min ago"
//   unknown     a run stopped and its reason is lost  dashed "?" mark, "Unknown"
//
// What runs on time stays below, quiet but in words (P3), and the last fact written closes the
// view, signed, with its build (P1, P5). Picking a row sends `open` with its ticket: in the line
// `now | ticket` the ticket tile beside shows it.

// The six text styles, as decided: Manti's own props, spread. No size, weight or text color in CSS.
const ts = {
  heading: { size: "xl/semibold" },
  strong: { size: "base/medium" },
  body: { size: "base" },
  quiet: { size: "base", emphasis: "muted" },
  label: { size: "sm", emphasis: "muted" },
} as const;

const SPARK = (
  <svg viewBox="0 0 10 10" aria-hidden="true">
    <path d="M5 0.8 6.1 3.9 9.2 5 6.1 6.1 5 9.2 3.9 6.1 0.8 5 3.9 3.9Z" fill="currentColor" />
  </svg>
);

/** Code's mark: two angle brackets, in the agent's box, so code never reads as a person or an agent. */
const CODE = (
  <svg viewBox="0 0 10 10" aria-hidden="true">
    <path
      d="M3.6 2.6 1.4 5l2.2 2.4M6.4 2.6 8.6 5 6.4 7.4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const minutes = (ms: number) => Math.max(1, Math.round(ms / 60_000));
const ago = (since: number, now: number) => `${minutes(now - since)} min`;
const clock = (at: number) => new Date(at).toISOString().slice(11, 16);

/** The signer's mark: a person's initial, an agent's spark, code's ring. The same mark as Activity. */
function By({ by }: { readonly by: Signer }) {
  const mark =
    by.kind === "user" ? (
      <span className="m p" aria-hidden="true">
        {by.id.slice(0, 1).toUpperCase()}
      </span>
    ) : by.kind === "agent" ? (
      <span className="m a" aria-hidden="true">
        {SPARK}
      </span>
    ) : (
      <span className="m a now-code" aria-hidden="true">
        {CODE}
      </span>
    );
  return (
    <span className="now-by">
      {mark}
      <Text as="span" {...ts.label} className="now-who">
        {by.id}
      </Text>
      {by.kind === "agent" && <span className="sr"> (an agent)</span>}
      {by.kind === "code" && <span className="sr"> (code)</span>}
    </span>
  );
}

/** Each kind's mark and word. The word always says it; the mark's shape says it again; no hue alone. */
const kindOf = (row: NowRow, now: number): { readonly mark: string; readonly word: string } => {
  switch (row._tag) {
    case "turn":
      return { mark: "turn", word: "Your turn" };
    case "started":
      return { mark: "started", word: `Started ${ago(row.since, now)} ago` };
    case "unknown":
      return { mark: "unknown", word: "Unknown" };
  }
};

const MARK: Readonly<Record<string, ReactNode>> = {
  turn: <span className="now-mark turn" aria-hidden="true" />,
  started: (
    <span className="now-mark started" aria-hidden="true">
      →
    </span>
  ),
  unknown: (
    <span className="now-mark unknown" aria-hidden="true">
      ?
    </span>
  ),
};

/** The second line: who, where, and for the quiet kinds what they last said. */
const detailOf = (row: NowRow, now: number): string => {
  switch (row._tag) {
    case "turn":
      return `asked ${ago(row.since, now)} ago`;
    case "started":
      return row.said;
    case "unknown":
      return row.lost;
  }
};

function Row(props: {
  readonly row: NowRow;
  readonly now: number;
  readonly on: boolean;
  readonly cursor: boolean;
  readonly pick: () => void;
  readonly into: (el: HTMLLIElement | null) => void;
}) {
  const { row, now, on, cursor, pick, into } = props;
  const kind = kindOf(row, now);
  const detail = detailOf(row, now);
  const name = `${kind.word}: ${row.what}. ${row.where.label} ${row.where.title}. ${row.by.id}, ${detail}.`;
  return (
    <li
      ref={into}
      role="option"
      aria-selected={on}
      aria-label={name}
      tabIndex={cursor ? 0 : -1}
      className="now-row"
      data-kind={row._tag}
      onClick={pick}
    >
      {MARK[kind.mark]}
      <span className="now-line">
        <Text as="span" {...ts.strong} className="now-word">
          {kind.word}
        </Text>
        <Text as="span" {...ts.label} className="now-dot" aria-hidden="true">
          ·
        </Text>
        <Text as="span" {...(on ? ts.strong : ts.body)} truncate className="now-what">
          {row.what}
        </Text>
      </span>
      <Text as="span" {...ts.label} className="now-age">
        {row._tag === "started" ? `since ${clock(row.since)}` : ago(row.since, now)}
      </Text>
      <span className="now-sub">
        <By by={row.by} />
        <Text as="span" {...ts.label} truncate className="now-where">
          <span className="now-ref">{row.where.label}</span> {row.where.title}
          <span aria-hidden="true"> · </span>
          {detail}
        </Text>
      </span>
    </li>
  );
}

export function NowWindow({ view, send }: { readonly view: NowShown; readonly send: (msg: NowMsg) => void }) {
  const { now, needs, running, last } = view;
  // The cursor is what the person is in the middle of; the program owns what is open.
  const [cursor, setCursor] = useState<string | null>(view.selected ?? needs[0]?.key ?? null);
  const rows = useRef(new Map<string, HTMLLIElement>());
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const held = document.activeElement;
    const program = listRef.current?.closest(".program");

    if (held === program && cursor !== null) {
      rows.current.get(cursor)?.focus();
    }
  }, []);

  const open = (row: NowRow) => {
    setCursor(row.key);
    send({ type: "open", key: row.key, ticket: row.where.ticket });
  };

  const walk = (e: KeyboardEvent<HTMLUListElement>) => {
    const at = needs.findIndex((r) => r.key === cursor);
    const step = e.key === "j" || e.key === "ArrowDown" ? 1 : e.key === "k" || e.key === "ArrowUp" ? -1 : 0;

    if (step !== 0) {
      e.preventDefault();
      const next = needs[Math.min(needs.length - 1, Math.max(0, at + step))];

      if (next !== undefined) {
        setCursor(next.key);
        rows.current.get(next.key)?.focus();
      }
    } else if (e.key === "Enter" || e.key === " ") {
      const row = needs[at];

      if (row !== undefined) {
        e.preventDefault();
        open(row);
      }
    }
  };

  const count = needs.length;
  return (
    <div className="view now-view">
      <header className="now-head">
        <Heading level={1} {...ts.heading} className="now-title">
          Needs you
        </Heading>
        <Text as="span" {...ts.label} role="status" className="now-count">
          {count === 0 ? "nothing" : `${count}`}
          <span className="sr">{count === 1 ? " thing needs you" : " things need you"}</span>
        </Text>
        {count > 0 && (
          <Text as="span" {...ts.label} className="now-keys" aria-hidden="true">
            <Kbd>J</Kbd>
            <Kbd>K</Kbd> move <Kbd>↵</Kbd> open
          </Text>
        )}
      </header>

      {count === 0 ? (
        <div className="now-calm">
          <span className="now-mark calm" aria-hidden="true" />
          <span className="now-calm-text">
            <Text as="span" {...ts.strong}>
              All quiet. Nothing needs you.
            </Text>
            <Text as="span" {...ts.label}>
              A row lights here when an ask waits on you, something goes quiet too long, or a result is unknown.
            </Text>
          </span>
        </div>
      ) : (
        <ul ref={listRef} role="listbox" aria-label={`Needs you, ${count}`} className="now-list" onKeyDown={walk}>
          {needs.map((row) => (
            <Row
              key={row.key}
              row={row}
              now={now}
              on={row.key === view.selected}
              cursor={row.key === cursor}
              pick={() => open(row)}
              into={(el) => {
                if (el === null) {
                  rows.current.delete(row.key);
                } else {
                  rows.current.set(row.key, el);
                }
              }}
            />
          ))}
        </ul>
      )}

      <section className="now-quiet" aria-labelledby="now-running">
        <Heading level={2} {...ts.label} id="now-running" className="now-h2">
          {running.length === 0 ? "Nothing running" : "Running on time"}
          {running.length > 0 && <span className="now-n"> {running.length}</span>}
        </Heading>
        {running.length > 0 && (
          <ul className="now-runs">
            {running.map((r) => (
              <li key={r.key} className="now-run">
                <span className="now-mark running" aria-hidden="true" />
                <Text as="span" {...ts.label} className="now-run-word">
                  Running
                </Text>
                <Text as="span" {...ts.label} truncate className="now-run-what">
                  {r.what} · {r.where}
                </Text>
                <By by={r.by} />
                <Text as="span" {...ts.label} className="now-run-age">
                  {ago(r.since, now)}
                </Text>
              </li>
            ))}
          </ul>
        )}
      </section>
      {last !== null && (
        <section className="now-quiet" aria-labelledby="now-last">
          <Heading level={2} {...ts.label} id="now-last" className="now-h2">
            Last fact
          </Heading>
          <p className="now-run">
            <span className="now-mark done" aria-hidden="true">
              ✓
            </span>
            <Text as="span" {...ts.label} className="now-run-word">
              Done
            </Text>
            <Text as="span" {...ts.label} truncate className="now-run-what">
              {last.what} · build <span className="mono">{last.build}</span>
            </Text>
            <By by={last.by} />
            <Text as="span" {...ts.label} className="now-run-age">
              {clock(last.at)}
            </Text>
          </p>
        </section>
      )}
    </div>
  );
}
