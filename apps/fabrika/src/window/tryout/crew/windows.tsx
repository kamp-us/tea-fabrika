import { ASK_COMMANDS, type AskCommand } from "@kampus/pipeline/tickets/ask";
import { Button, Heading, Kbd, Text } from "@manti-ui/react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import {
  clock,
  KINDS,
  lasted,
  lineOf,
  markOf,
  type Member,
  NOW,
  SEVEN_ASK,
  spokenOf,
  type State,
  type Step,
} from "./crew.ts";
import { answer, crewAfter, follow, pick, putOff, useShared } from "./store.ts";

// Design B's two windows, drawn only from the six text styles and the design package's tokens.
//
//   crew    everyone at work, grouped by kind; one row each: mark, name, where, how long, and one
//           signed state line. Up and down (or j and k) move the pick, and the trace follows.
//   trace   the picked member's work: what it is doing now, in words, then its signed steps. When
//           the pick is you and an ask waits, the ask is here, and only here.

/** The six text styles of the typography note, spread onto Manti's own props. */
const ts = {
  title: { size: "2xl/semibold" },
  heading: { size: "xl/semibold" },
  strong: { size: "base/medium" },
  body: { size: "base" },
  quiet: { size: "base", emphasis: "muted" },
  label: { size: "sm", emphasis: "muted" },
  // A section name: an h2 for the outline (T4), drawn as the label style at its own weight.
  section: { size: "sm/regular", emphasis: "muted" },
} as const;

/** Who, as a mark: a person a circle, an agent a square, a program a cut square, a connector a ring. */
function Who({ m, small = false }: { readonly m: Pick<Member, "badge" | "kind">; readonly small?: boolean }) {
  return (
    <span
      className={`cw-who ${m.kind}${small ? " sm" : ""}`}
      data-wide={m.badge.length > 1 || undefined}
      aria-hidden="true"
    >
      {m.badge}
    </span>
  );
}

/** A state's mark, in its state's color, with its word beside it for a screen reader (1.4.1). */
function Mark({ tag, quiet = false }: { readonly tag: State["tag"] | Step["mark"]; readonly quiet?: boolean }) {
  const { mark, word } = markOf(tag);
  return (
    <span className="cw-mark" data-state={tag} data-quiet={quiet || undefined}>
      <span aria-hidden="true">{mark}</span>
      <span className="cw-sr">{word}: </span>
    </span>
  );
}

/** Words with `code` in backticks drawn in mono: typed words only (T6). */
function Words({ text }: { readonly text: string }): ReactNode {
  return text.split(/(`[^`]+`)/).map((part, i) =>
    part.startsWith("`") ? (
      <code key={i} className="cw-code">
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  );
}

const byHandle = (crew: readonly Member[], handle: string) => crew.find((m) => m.handle === handle);

/** Give the list focus whenever the desk focuses the view around it. */
const useFocusFromView = (ref: React.RefObject<HTMLElement | null>) => {
  useEffect(() => {
    const view = ref.current?.closest<HTMLElement>("[data-view]");
    const pass = (e: FocusEvent) => {
      if (e.target === view) {
        ref.current?.focus({ preventScroll: true });
      }
    };
    view?.addEventListener("focus", pass);
    return () => view?.removeEventListener("focus", pass);
  }, [ref]);
};

export function CrewWindow(): ReactNode {
  const { picked, answer: said, followers } = useShared();
  const crew = crewAfter(said);
  const order = KINDS.flatMap((k) => crew.filter((m) => m.kind === k.kind));
  const list = useRef<HTMLDivElement>(null);
  useFocusFromView(list);
  // The picked row is always in view, from the first draw on: a pick you cannot see is no pick.
  useEffect(() => {
    document.getElementById(`cw-${picked}`)?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  const counts = {
    turn: crew.filter((m) => m.state.tag === "turn").length,
    running: crew.filter((m) => m.state.tag === "running" || m.state.tag === "started").length,
    unknown: crew.filter((m) => m.state.tag === "unknown").length,
  };
  const sum = [
    `${crew.length} at work`,
    counts.turn > 0 ? `${counts.turn} waits on you` : null,
    counts.running > 0 ? `${counts.running} running` : null,
    counts.unknown > 0 ? `${counts.unknown} unknown` : null,
  ].filter((s) => s !== null);

  const onKey = (e: KeyboardEvent) => {
    const i = order.findIndex((m) => m.id === picked);
    const to =
      e.key === "ArrowDown" || e.key === "j"
        ? i + 1
        : e.key === "ArrowUp" || e.key === "k"
          ? i - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? order.length - 1
              : null;

    if (to === null) {
      return;
    }

    e.preventDefault();
    const next = order[Math.max(0, Math.min(order.length - 1, to))];

    if (next !== undefined) {
      pick(next.id);
    }
  };

  return (
    <div className="view cw-crew">
      <Text {...ts.label} className="cw-sum" aria-live="polite">
        {sum.join(" · ")}
      </Text>
      <div
        ref={list}
        className="cw-list"
        role="listbox"
        aria-label="crew: everyone at work"
        aria-activedescendant={`cw-${picked}`}
        tabIndex={0}
        onKeyDown={onKey}
      >
        {KINDS.map((k) => {
          const members = crew.filter((m) => m.kind === k.kind);
          return members.length === 0 ? null : (
            <div key={k.kind} role="group" aria-labelledby={`cw-g-${k.kind}`} className="cw-group">
              <Text {...ts.label} as="div" id={`cw-g-${k.kind}`} className="cw-group-name">
                {k.word}
              </Text>
              {members.map((m) => (
                <Row key={m.id} m={m} picked={m.id === picked} shown={m.id === picked && followers > 0} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Row(props: { readonly m: Member; readonly picked: boolean; readonly shown: boolean }): ReactNode {
  const { m, picked } = props;
  const { words, when } = lineOf(m.state);
  // The accent says your turn in one place on the desk: here, unless a trace that follows the
  // crew shows the ask now, where Approve takes it.
  const turn = m.state.tag === "turn" && !props.shown;
  return (
    <div
      id={`cw-${m.id}`}
      role="option"
      aria-selected={picked}
      aria-label={spokenOf(m)}
      className="cw-row"
      data-state={m.state.tag}
      onClick={() => pick(m.id)}
    >
      <Who m={m} />
      <div className="cw-top">
        <Text {...ts.strong} as="span" className="cw-name">
          {m.handle}
        </Text>
        <Text {...ts.label} as="span" className="cw-on" truncate>
          {m.on}
        </Text>
      </div>
      <Text {...ts.label} as="span" className="cw-when">
        {when}
      </Text>
      <div className="cw-line">
        <Mark tag={m.state.tag} />
        <Text
          {...(turn ? ts.strong : m.state.tag === "done" || m.state.tag === "idle" ? ts.quiet : ts.body)}
          as="span"
          className={turn ? "cw-words cw-turn" : "cw-words"}
          truncate
        >
          <Words text={words} />
        </Text>
      </div>
    </div>
  );
}

export function TraceWindow({ who }: { readonly who: string | null }): ReactNode {
  const shared = useShared();
  const crew = crewAfter(shared.answer);
  const m = crew.find((c) => c.id === (who ?? shared.picked));
  const root = useRef<HTMLDivElement>(null);
  useFocusFromView(root);
  // A trace that follows the pick tells the crew, so the ask's accent moves here and is drawn once.
  useEffect(() => (who === null ? follow() : undefined), [who]);

  if (m === undefined) {
    return (
      <div className="view cw-trace">
        <Text {...ts.quiet}>Pick someone in the crew to see their work.</Text>
      </div>
    );
  }

  const { words, when } = lineOf(m.state);
  const running = m.state.tag === "running" || m.state.tag === "started" || m.state.tag === "waiting";
  return (
    <div className="view cw-trace" ref={root} tabIndex={-1}>
      <header className="cw-head">
        <div className="cw-by">
          <Who m={m} small />
          <Text {...ts.label} as="span" truncate>
            {m.handle} · {m.on}
          </Text>
        </div>
        <Heading level={1} {...ts.heading} className="cw-title">
          <Words text={m.title} />
        </Heading>
        {/* For an ask, the ask below says it: the head does not say it twice. */}
        {m.state.tag !== "turn" && (
          <p className="cw-now">
            <Mark tag={m.state.tag} />
            <Text {...ts.body} as="span">
              <Words text={words} />
              <Text {...ts.label} as="span">
                {running ? ` · for ${when}` : ` · ${when}`}
              </Text>
            </Text>
          </p>
        )}
      </header>

      {m.state.tag === "turn" && <Ask key={m.id} m={m} crew={crew} later={shared.later} />}

      <section aria-labelledby={`cw-steps-${m.id}`} className="cw-steps">
        <Heading level={2} {...ts.section} id={`cw-steps-${m.id}`} className="cw-sec">
          Steps
        </Heading>
        <ol>
          {m.steps.map((s, i) => {
            const by = byHandle(crew, s.by);
            return (
              <li key={i} className="cw-step" data-state={s.mark}>
                <Text {...ts.label} as="span" className="cw-at">
                  {clock(s.at)}
                </Text>
                <Mark tag={s.mark} />
                <span className="cw-step-body">
                  <span className="cw-sign">
                    {by !== undefined && <Who m={by} small />}
                    <Text {...ts.strong} as="span">
                      {s.by}
                    </Text>
                  </span>
                  <Text {...ts.body} as="span">
                    <Words text={s.text} />
                    {s.code !== undefined && (
                      <>
                        {" "}
                        <code className="cw-code">{s.code}</code>
                      </>
                    )}
                  </Text>
                  {s.meta !== undefined && (
                    <Text {...ts.label} as="span">
                      {s.meta}
                    </Text>
                  )}
                </span>
              </li>
            );
          })}
          {running && (
            <li className="cw-step cw-live" data-state="running">
              <Text {...ts.label} as="span" className="cw-at">
                {clock(NOW)}
              </Text>
              <Mark tag={m.state.tag === "waiting" ? "waiting" : "running"} quiet />
              <span className="cw-step-body">
                <Text {...ts.quiet} as="span">
                  {m.state.tag === "waiting"
                    ? `Still waiting, ${lasted(m.state.since)} so far`
                    : m.state.tag === "running"
                      ? `Still running, ${m.state.heard}, ${when} so far`
                      : `Under way, ${when} so far`}
                </Text>
              </span>
            </li>
          )}
        </ol>
      </section>

      {m.facts !== undefined && (
        <section aria-labelledby={`cw-facts-${m.id}`} className="cw-facts">
          <Heading level={2} {...ts.section} id={`cw-facts-${m.id}`} className="cw-sec">
            {m.state.tag === "unknown" ? "What is known, and what is lost" : "Facts"}
          </Heading>
          <dl>
            {m.facts.map((f) => (
              <div key={f.term} className="cw-fact">
                <Text {...ts.label} as="dt">
                  {f.term}
                </Text>
                <Text {...ts.body} as="dd">
                  {f.code === true ? <code className="cw-code">{f.value}</code> : f.value}
                </Text>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}

/** The ask's four answers, in the app's own words and keys: Take rec (y), Not the rec (n), Every pick (o), Later (h). */
const TOOLS: readonly AskCommand["_tag"][] = ["rec", "not", "picks", "later"];

const MARKS = [
  [true, "Needed me"],
  [false, "Agent could work it out"],
] as const;

/** "approve" as a person reads it: "Approve". */
const said = (pick: string) => pick.slice(0, 1).toUpperCase() + pick.slice(1);

/**
 * The ask, in the one place it shows, in the shape of the app's ask: the question, the four answers,
 * the rec and how sure it is, "Did this need you?", and the evidence behind a toggle. Take rec is
 * the one control that takes the accent. Its keys work while the trace has focus.
 */
function Ask(props: { readonly m: Member; readonly crew: readonly Member[]; readonly later: boolean }): ReactNode {
  const { m, crew } = props;
  const ask = SEVEN_ASK;
  const by = byHandle(crew, ask.by);
  const since = m.state.tag === "turn" ? m.state.since : NOW;
  const [every, setEvery] = useState(false);
  const [needed, setNeeded] = useState<boolean | null>(null);
  const [evidence, setEvidence] = useState(false);
  const root = useRef<HTMLElement>(null);

  const run = (name: AskCommand["_tag"]) => {
    switch (name) {
      case "rec":
        return answer("approve");
      case "not":
        return answer("no");
      case "picks":
        return setEvery((e) => !e);
      case "later":
        return putOff();
    }
  };

  // The keys reach the ask from anywhere in the trace, as the app's ask keys do in its tile.
  useEffect(() => {
    const trace = root.current?.closest<HTMLElement>(".cw-trace");
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      const tool = TOOLS.find((t) => ASK_COMMANDS[t].keys === e.key);

      if (tool !== undefined) {
        e.preventDefault();
        run(tool);
      } else if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setEvidence((v) => !v);
      }
    };
    trace?.addEventListener("keydown", onKey);
    return () => trace?.removeEventListener("keydown", onKey);
  }, []);

  return (
    <section ref={root} className="cw-ask" aria-labelledby="cw-ask-q">
      <Text {...ts.label} as="p" className="cw-by">
        {by !== undefined && <Who m={by} small />}
        <span>
          {ask.by} asked at {clock(since)} · waiting {lasted(since)}
        </span>
      </Text>
      <Heading level={2} {...ts.heading} id="cw-ask-q" className="cw-q">
        <span className="cw-mark" data-state="turn" aria-hidden="true">
          {markOf("turn").mark}
        </span>
        <span>Your turn: {ask.what}</span>
      </Heading>
      <div role="toolbar" aria-label="Answer" className="cw-picks">
        {TOOLS.map((name) => {
          const { label, keys } = ASK_COMMANDS[name];
          return (
            <Button
              key={name}
              size="sm"
              variant={name === "rec" ? "primary" : "outline"}
              aria-keyshortcuts={keys}
              aria-expanded={name === "picks" ? every : undefined}
              onClick={() => run(name)}
            >
              {label}
              <Kbd size="sm" aria-hidden="true">
                {keys}
              </Kbd>
            </Button>
          );
        })}
      </div>
      {props.later && (
        <Text {...ts.quiet} as="p" role="status" className="cw-later">
          Put off for later. It stays your turn, here and in the crew.
        </Text>
      )}
      {every && (
        <div role="group" aria-label="Every pick" className="cw-every">
          {ask.picks.map((p, i) => (
            <Button
              key={p.pick}
              size="sm"
              variant="tertiary"
              aria-keyshortcuts={String(i + 1)}
              onClick={() => answer(p.pick === "approve" ? "approve" : "no")}
            >
              <Kbd size="sm" aria-hidden="true">
                {i + 1}
              </Kbd>{" "}
              <strong>{said(p.pick)}</strong>{" "}
              <Text {...ts.label} as="span">
                {p.does}
              </Text>
            </Button>
          ))}
        </div>
      )}
      <div className="cw-rec">
        <Text {...ts.label} as="p" className="cw-recwords">
          Recommended{" "}
          <Text {...ts.strong} as="strong" className="cw-recpick">
            {said(ask.rec.pick)}
          </Text>{" "}
          · {ask.rec.sure}% sure
        </Text>
        <div role="group" aria-label="Did this need you?" className="cw-marks">
          <Text {...ts.label} as="span" aria-hidden="true">
            Did this need you?
          </Text>
          {MARKS.map(([value, label]) => (
            <Button
              key={label}
              size="sm"
              variant="tertiary"
              aria-pressed={needed === value}
              onClick={() => setNeeded(needed === value ? null : value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      <div className="cw-why">
        <Text {...ts.label} as="p">
          {ask.rec.why} · {ask.rec.cost}
        </Text>
        <Button
          size="sm"
          variant="tertiary"
          aria-expanded={evidence}
          aria-controls="cw-evidence"
          aria-keyshortcuts="Space"
          onClick={() => setEvidence((v) => !v)}
        >
          {evidence ? "Hide evidence" : "Evidence"}
          <Kbd size="sm" aria-hidden="true">
            Space
          </Kbd>
        </Button>
      </div>
      <div id="cw-evidence" className="cw-evidence" hidden={!evidence}>
        <dl className="cw-plan">
          <div className="cw-fact">
            <Text {...ts.label} as="dt">
              Plan v1
            </Text>
            <Text {...ts.body} as="dd">
              {ask.evidence.summary}
            </Text>
          </div>
          <div className="cw-fact">
            <Text {...ts.label} as="dt">
              Tasks
            </Text>
            <Text {...ts.body} as="dd">
              <ul>
                {ask.evidence.tasks.map((t) => (
                  <li key={t}>
                    <Words text={t} />
                  </li>
                ))}
              </ul>
            </Text>
          </div>
          <div className="cw-fact">
            <Text {...ts.label} as="dt">
              Made by
            </Text>
            <Text {...ts.body} as="dd">
              {ask.evidence.made}
            </Text>
          </div>
        </dl>
      </div>
    </section>
  );
}
