import { Button, Text } from "@manti-ui/react";
import { Schema } from "effect";
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Run, Said, Scrollback, Signer, State, Step, Unit } from "./record.ts";
import { Scrollback as ScrollbackSchema } from "./record.ts";

// Design C, "the shell": fabsh's scrollback is the view (record.ts says what it draws).
//
//   fabsh$ ci watch 3139                                    ● running   35 min · you
//          github   Run 46815253109 on #3139 is in progress, 35 min so far.
//   fabsh$ pipeline --ticket 7                              ◆ your turn  5 min · you
//          ✓ triage  ✓ plan  ◆ approval
//          ✦ lane   Approve plan v1?                    [Approve plan v1]   No
//   fabsh$ ▏
//
// Keys: the prompt has focus. Esc, or ↑ on an empty line, moves into the scrollback; ↑ ↓ (or k j)
// move between units, Enter opens a unit to its record, Esc or any letter goes back to the prompt.
// Tab reaches the ask's two buttons. `answer 7/a-1 approve` typed at the prompt answers too (F8).
// Mouse: a click on a unit picks it, a click on its line opens it, the buttons answer.

/** The six text styles of the typography note, on Manti's own props (no new prop on Manti). */
const ts = {
  heading: { size: "xl/semibold" },
  strong: { size: "base/medium" },
  body: { size: "base" },
  quiet: { size: "base", emphasis: "muted" },
  label: { size: "sm", emphasis: "muted" },
} as const;

const STAR = (
  <svg viewBox="0 0 10 10" aria-hidden="true">
    <path d="M5 0.8 6.1 3.9 9.2 5 6.1 6.1 5 9.2 3.9 6.1 0.8 5 3.9 3.9Z" fill="currentColor" />
  </svg>
);

/** A signer's mark, the app's own: a person a circle, an agent a square, a service a ring (P5). */
function Mark({ by }: { readonly by: Signer }): ReactNode {
  switch (by._tag) {
    case "person":
      return (
        <span className="m p" aria-hidden="true">
          {by.name.slice(0, 1).toUpperCase()}
        </span>
      );
    case "agent":
      return (
        <span className="m a" aria-hidden="true">
          {STAR}
        </span>
      );
    case "service":
      return (
        <span className="m s" aria-hidden="true">
          {by.name.slice(0, 1)}
        </span>
      );
  }
}

const nameOf = (by: Signer): string => (by._tag === "person" && by.you ? "you" : by.name);

/** A signer as words for a screen reader: "lane, an agent for owner". */
const spokenSigner = (by: Signer): string =>
  by._tag === "agent"
    ? `${by.name}, an agent for ${by.for}`
    : by._tag === "service"
      ? `${by.name}, a service`
      : nameOf(by);

function Sign({ by }: { readonly by: Signer }): ReactNode {
  return (
    <span className="fc-sign" aria-label={spokenSigner(by)}>
      <Mark by={by} />
      <span aria-hidden="true">{nameOf(by)}</span>
    </span>
  );
}

/** A state's mark and word: shared by the family (P6), never color alone (P2's 1.4.1). */
const wordOf = (state: State): { readonly glyph: string; readonly word: string; readonly took: string } => {
  switch (state._tag) {
    case "done":
      return { glyph: "✓", word: "done", took: state.took };
    case "refused":
      return { glyph: "✕", word: "refused", took: state.why };
    case "running":
      return { glyph: "●", word: "running", took: state.for };
    case "started":
      return { glyph: "→", word: `started in ${state.tile}`, took: "" };
    case "turn":
      return { glyph: "◆", word: "your turn", took: state.for };
    case "unknown":
      return { glyph: "?", word: state.what, took: state.took };
  }
};

const STEP: Readonly<Record<Step["state"], { readonly glyph: string; readonly word: string }>> = {
  done: { glyph: "✓", word: "done" },
  refused: { glyph: "✕", word: "refused" },
  running: { glyph: "●", word: "running" },
  turn: { glyph: "◆", word: "your turn" },
  unknown: { glyph: "?", word: "unknown" },
  skipped: { glyph: "–", word: "did not run" },
};

function Words({ text }: { readonly text: readonly Run[] }): ReactNode {
  return text.map((run, i) =>
    typeof run === "string" ? (
      run
    ) : (
      // biome-ignore lint: a sentence's runs never reorder
      <code key={i} className="fc-code">
        {run.text}
      </code>
    ),
  );
}

/**
 * A typed line, each word by its role, by weight and step, never hue (F3): the verb bold, a flag
 * or a key the low step, the rest as typed.
 */
function Typed({ line }: { readonly line: string }): ReactNode {
  const words = line.split(" ");
  return (
    <code className="fc-typed">
      {words.map((word, i) => {
        const eq = word.indexOf("=");
        const part =
          i === 0 ? (
            <span className="fc-verb">{word}</span>
          ) : word.startsWith("-") ? (
            <span className="fc-key">{word}</span>
          ) : eq > 0 ? (
            <>
              <span className="fc-key">{word.slice(0, eq + 1)}</span>
              {word.slice(eq + 1)}
            </>
          ) : (
            word
          );
        return (
          // A line's words never reorder.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          <span key={i}>
            {i === 0 ? "" : " "}
            {part}
          </span>
        );
      })}
    </code>
  );
}

function Steps({ steps }: { readonly steps: readonly Step[] }): ReactNode {
  return (
    <ol className="fc-steps" aria-label="stages">
      {steps.map((step) => (
        <li key={step.name} data-state={step.state}>
          <span className="fc-glyph" aria-hidden="true">
            {STEP[step.state].glyph}
          </span>
          <Text as="span" {...(step.state === "turn" ? ts.strong : ts.body)} className="fc-step-name">
            {step.name}
          </Text>
          <span className="fc-sr">, {STEP[step.state].word}</span>
          {step.note !== undefined && (
            <Text as="span" {...ts.label} className="fc-note">
              {step.note}
            </Text>
          )}
        </li>
      ))}
    </ol>
  );
}

function Ask(props: {
  readonly said: Extract<Said, { _tag: "ask" }>;
  readonly answered: boolean;
  readonly onAnswer: (pick: "approve" | "no") => void;
}): ReactNode {
  const { said } = props;

  if (props.answered) {
    return (
      <div className="fc-said-row">
        <Sign by={{ _tag: "person", name: "owner", you: true }} />
        <Text {...ts.body} className="fc-sentence">
          <span className="fc-glyph" aria-hidden="true">
            ✓
          </span>{" "}
          Approved plan v1 at 10:14. lane goes on to the test writer.
        </Text>
      </div>
    );
  }

  return (
    // The one action waiting on the person in this view: the accent is on its button alone (P2).
    <div className="fc-said-row fc-ask" role="group" aria-label={`${spokenSigner(said.by)} asks: ${said.question}`}>
      <Sign by={said.by} />
      <div className="fc-ask-words">
        <Text as="h3" {...ts.strong} className="fc-question">
          {said.question}
        </Text>
        <Text {...ts.label} className="fc-context">
          {said.context} · or type <code className="fc-code">{said.word}</code>
        </Text>
      </div>
      <div className="fc-ask-picks">
        <Button size="sm" variant="primary" className="fc-yes" onClick={() => props.onAnswer("approve")}>
          {said.yes}
        </Button>
        <Button size="sm" variant="tertiary" className="fc-no" onClick={() => props.onAnswer("no")}>
          {said.no}
        </Button>
      </div>
    </div>
  );
}

function SaidRow(props: {
  readonly said: Said;
  readonly answered: boolean;
  readonly onAnswer: (pick: "approve" | "no") => void;
  /** Did the row above come from the same signer: then the name is not said again, as in a chat. */
  readonly same: boolean;
}): ReactNode {
  const { said } = props;
  switch (said._tag) {
    case "steps":
      return (
        <div className="fc-said-row fc-steps-row">
          <Steps steps={said.steps} />
        </div>
      );
    case "sentence":
      return (
        <div className="fc-said-row">
          {props.same ? (
            <span className="fc-who-same">
              <span className="fc-sr">{spokenSigner(said.by)}</span>
            </span>
          ) : (
            <Sign by={said.by} />
          )}
          <Text {...(said.quiet ? ts.quiet : ts.body)} className="fc-sentence">
            <Words text={said.text} />
          </Text>
        </div>
      );
    case "ask":
      return <Ask said={said} answered={props.answered} onAnswer={props.onAnswer} />;
  }
}

/** Who said a row, by name, or none for a row of steps. */
const signerOf = (said: Said | undefined): string | null =>
  said === undefined || said._tag === "steps" ? null : said.by.name;

/** A unit after its ask is answered: the run goes on, and approval is done. */
const afterAnswer = (unit: Unit): Unit => ({
  ...unit,
  state: { _tag: "running", for: "just now" },
  said: unit.said.map((said) =>
    said._tag === "steps"
      ? {
          ...said,
          steps: [
            ...said.steps.map((s) => (s.state === "turn" ? { ...s, state: "done" as const, note: "by you" } : s)),
            { name: "test writer", state: "running" as const },
          ],
        }
      : said,
  ),
});

function UnitView(props: {
  readonly unit: Unit;
  readonly selected: boolean;
  readonly open: boolean;
  readonly answered: boolean;
  readonly onPick: () => void;
  readonly onToggle: () => void;
  readonly onAnswer: (pick: "approve" | "no") => void;
  readonly headRef: (el: HTMLElement | null) => void;
}): ReactNode {
  const unit = props.answered ? afterAnswer(props.unit) : props.unit;
  const state = wordOf(unit.state);
  return (
    <article
      className="fc-unit"
      data-unit={unit.id}
      data-selected={props.selected || undefined}
      aria-label={`${unit.line}, ${state.word}${state.took === "" ? "" : `, ${state.took}`}, by ${nameOf(unit.by)}`}
      aria-current={props.selected || undefined}
      onPointerDown={props.onPick}
    >
      <header className="fc-head" ref={props.headRef}>
        <button
          type="button"
          className="fc-line"
          tabIndex={-1}
          aria-expanded={props.open}
          aria-label={`${props.open ? "close" : "open"} the record of ${unit.line}`}
          onClick={props.onToggle}
        >
          <span className="fc-ps" aria-hidden="true">
            fabsh$
          </span>
          <Typed line={unit.line} />
        </button>
        <span className="fc-state" data-state={unit.state._tag}>
          <span className="fc-glyph" aria-hidden="true">
            {state.glyph}
          </span>
          <Text as="span" {...(unit.state._tag === "turn" ? ts.strong : ts.body)} className="fc-word">
            {state.word}
          </Text>
        </span>
        <Text as="span" {...ts.label} className="fc-meta">
          {state.took === "" ? "" : `${state.took} · `}
          {unit.at} · <Sign by={unit.by} />
        </Text>
      </header>
      <div className="fc-said">
        {unit.said.map((said, i) => (
          // biome-ignore lint: what a unit said never reorders
          <SaidRow
            key={i}
            said={said}
            same={signerOf(unit.said[i - 1]) === signerOf(said) && signerOf(said) !== null}
            answered={props.answered}
            onAnswer={props.onAnswer}
          />
        ))}
        {props.open && (
          <dl className="fc-record" aria-label="the record, as an agent reads it">
            {unit.record.map((field) => (
              <div key={field.key} className="fc-field">
                <Text as="dt" {...ts.label}>
                  {field.key}
                </Text>
                <Text as="dd" {...ts.body}>
                  {field.value}
                </Text>
              </div>
            ))}
          </dl>
        )}
      </div>
    </article>
  );
}

/** A line typed at the prompt, read: an answer to the ask, or a word fabsh does not know. */
const typed = (
  line: string,
): { readonly kind: "answer"; readonly key: string } | { readonly kind: "refused"; readonly word: string } | null => {
  const words = line.trim().split(/\s+/);

  if (words[0] === undefined || words[0] === "") {
    return null;
  }

  if (words[0] === "answer" && words[1] !== undefined && words[2] === "approve") {
    return { kind: "answer", key: words[1] };
  }

  return { kind: "refused", word: words[0] };
};

const refusedUnit = (n: number, line: string, word: string): Unit => ({
  id: `typed-${n}`,
  line,
  by: { _tag: "person", name: "owner", you: true },
  at: "10:14",
  state: { _tag: "refused", why: "not a word" },
  said: [
    {
      _tag: "sentence",
      by: { _tag: "service", name: "fabsh" },
      quiet: false,
      text: [{ _tag: "code", text: word }, " is not a built-in or a program."],
    },
  ],
  record: [],
});

export function FabshWindow({
  view,
  send,
}: {
  readonly view: Scrollback;
  readonly send: (msg: unknown) => void;
}): ReactNode {
  const [units, setUnits] = useState<readonly Unit[]>(view.units);
  const [selected, setSelected] = useState<number | null>(
    view.opened === null ? null : view.units.findIndex((u) => u.id === view.opened),
  );
  const [open, setOpen] = useState<readonly string[]>(view.opened === null ? [] : [view.opened]);
  const [answered, setAnswered] = useState<readonly string[]>(view.answered === null ? [] : [view.answered]);
  const [line, setLine] = useState("");
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const [said, setSaid] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const prompt = useRef<HTMLInputElement>(null);
  const heads = useRef(new Map<string, HTMLElement>());

  const answer = (key: string) => {
    setAnswered((a) => (a.includes(key) ? a : [...a, key]));
    setSaid("Approved plan v1. lane goes on.");
    send({ type: "answer", ask: key, pick: "approve" });
    prompt.current?.focus();
  };

  // Newest at the bottom, by the prompt, as a terminal keeps it.
  useLayoutEffect(() => {
    const el = scroller.current;

    if (el !== null && view.opened === null) {
      el.scrollTop = el.scrollHeight;
    }
  }, [units.length, view.opened]);

  // Running and waiting units out of sight still say so, on one quiet line above the prompt (P3).
  useEffect(() => {
    const root = scroller.current;

    if (root === null || typeof IntersectionObserver === "undefined") {
      return;
    }

    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          seen.set((e.target as HTMLElement).dataset.head ?? "", e.isIntersecting);
        }

        setHidden([...seen].filter(([, v]) => !v).map(([k]) => k));
      },
      { root, threshold: 0.9, rootMargin: "0px 0px -64px 0px" },
    );

    for (const [id, el] of heads.current) {
      el.dataset.head = id;
      io.observe(el);
    }

    return () => io.disconnect();
  }, [units]);

  const shown = units.map((u) =>
    answered.some((a) => u.said.some((s) => s._tag === "ask" && s.key === a)) ? afterAnswer(u) : u,
  );
  const away = shown.filter((u) => hidden.includes(u.id) && (u.state._tag === "running" || u.state._tag === "turn"));

  const pick = (i: number) => {
    setSelected(i);
    heads.current.get(units[i]?.id ?? "")?.scrollIntoView({ block: "nearest" });
  };

  const toggle = (id: string) => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));

  const onLogKey = (e: KeyboardEvent) => {
    if (e.target !== log.current) {
      return;
    }

    const at = selected ?? units.length - 1;

    if (e.key === "ArrowUp" || e.key === "k") {
      e.preventDefault();
      pick(Math.max(0, at - 1));
    } else if (e.key === "ArrowDown" || e.key === "j") {
      e.preventDefault();

      if (at >= units.length - 1) {
        setSelected(null);
        prompt.current?.focus();
      } else {
        pick(at + 1);
      }
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const unit = units[at];

      if (unit !== undefined) {
        toggle(unit.id);
      }
    } else if (e.key === "Escape" || (e.key.length === 1 && !e.metaKey && !e.ctrlKey)) {
      setSelected(null);
      prompt.current?.focus();
    }
  };

  const onPromptKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" || (e.key === "ArrowUp" && line === "")) {
      e.preventDefault();
      log.current?.focus();
      pick(units.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const read = typed(line);

      if (read?.kind === "answer") {
        answer(read.key);
      } else if (read?.kind === "refused") {
        setUnits((u) => [...u, refusedUnit(u.length, line.trim(), read.word)]);
        setSaid(`${read.word} is not a built-in or a program.`);
      }

      setLine("");
    }
  };

  return (
    <div className="view fabsh-c" data-owner={view.owner._tag}>
      {/* One box scrolls: the log, then the prompt, which follows the last line and sticks to
          the tile's foot once the log is taller than the tile (F1). */}
      <div className="fc-scroll" ref={scroller}>
        <div
          className="fc-log"
          ref={log}
          role="log"
          aria-label={`${nameOf(view.owner) === "you" ? "your" : `${nameOf(view.owner)}'s`} fabsh scrollback`}
          tabIndex={0}
          onKeyDown={onLogKey}
          onFocus={() => {
            if (selected === null) {
              setSelected(units.length - 1);
            }
          }}
        >
          {shown.map((unit, i) => (
            <UnitView
              key={unit.id}
              unit={units[i] ?? unit}
              selected={selected === i}
              open={open.includes(unit.id)}
              answered={answered.some((a) => unit.said.some((s) => s._tag === "ask" && s.key === a))}
              onPick={() => setSelected(i)}
              onToggle={() => toggle(unit.id)}
              onAnswer={(p) =>
                p === "approve"
                  ? answer(unit.said.find((s) => s._tag === "ask")?.key ?? "")
                  : setSaid("Said no to plan v1.")
              }
              headRef={(el) => {
                if (el === null) {
                  heads.current.delete(unit.id);
                } else {
                  heads.current.set(unit.id, el);
                }
              }}
            />
          ))}
        </div>
        <div className="fc-foot">
          {away.length > 0 && (
            <div className="fc-away" aria-label="out of sight">
              {away.map((u) => {
                const w = wordOf(u.state);
                return (
                  <button
                    key={u.id}
                    type="button"
                    className="fc-away-item"
                    data-state={u.state._tag}
                    onClick={() => heads.current.get(u.id)?.scrollIntoView({ block: "nearest" })}
                  >
                    <span className="fc-glyph" aria-hidden="true">
                      {w.glyph}
                    </span>
                    <Typed line={u.line} />
                    <Text as="span" {...ts.label}>
                      {w.word} · {w.took}
                    </Text>
                  </button>
                );
              })}
            </div>
          )}
          <form
            className="fc-prompt"
            onSubmit={(e) => e.preventDefault()}
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) {
                e.preventDefault();
                prompt.current?.focus();
              }
            }}
          >
            <span className="fc-ps" aria-hidden="true">
              fabsh$
            </span>
            <input
              ref={prompt}
              className="fc-input"
              aria-label="fabsh line"
              autoComplete="off"
              spellCheck={false}
              value={line}
              onChange={(e) => setLine(e.target.value)}
              onKeyDown={onPromptKey}
            />
          </form>
        </div>
      </div>
      <p className="fc-sr" role="status" aria-live="polite">
        {said}
      </p>
    </div>
  );
}

const read = Schema.decodeUnknownExit(ScrollbackSchema);

/** The window's entry in the app's list: its data read by its schema, else refused. */
export const fabshWindow = {
  draw: (data: unknown, send: (msg: unknown) => void): ReactNode => {
    const got = read(data);
    return got._tag === "Success" ? (
      <FabshWindow view={got.value} send={send} />
    ) : (
      <p role="alert">refused what fabsh sent its window</p>
    );
  },
};
