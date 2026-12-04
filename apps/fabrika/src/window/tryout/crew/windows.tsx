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
import { answer, crewAfter, drawn, pick, pickQuestion, putOff, shownOf, useShared } from "./store.ts";

// Design B's three windows, `crew | inbox | trace`, drawn only from the six text styles and the
// design package's tokens.
//
//   crew    everyone at work, grouped by kind; one row each: mark, name, where, how long, and one
//           signed state line. Up and down (or j and k) move the pick, and the trace follows.
//   inbox   the questions waiting on you, each with its answers: the one place you act. Its keys
//           (y, n, o, h, Space) work while it has focus. Its name is a working name, kept in
//           crew.ts as INBOX.
//   trace   the picked thing's record, read-only: what it is doing now, its signed steps, its
//           facts. No buttons.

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

/**
 * Where the crew should stop: the scroll nearest to where it is that keeps the picked row whole
 * and puts a whole row, or a group's name, right under the count and the sticky group name. A
 * stop between two rows would leave a sliver of a name or a group name with no rows under it.
 */
const wholeRows = (view: HTMLElement, row: HTMLElement): number => {
  const at = view.scrollTop;
  const top = view.getBoundingClientRect().top - at;
  const sum = view.querySelector<HTMLElement>(".cw-sum")?.offsetHeight ?? 0;
  const name = view.querySelector<HTMLElement>(".cw-group-name")?.offsetHeight ?? 0;
  const yOf = (el: Element) => el.getBoundingClientRect().top - top;
  const max = view.scrollHeight - view.clientHeight;
  const stops = [
    0,
    max,
    ...[...view.querySelectorAll(".cw-group-name")].map((el) => yOf(el) - sum),
    ...[...view.querySelectorAll(".cw-row")].map((el) => yOf(el) - sum - name),
  ].filter((s) => s >= 0 && s <= max);
  const rowTop = yOf(row);
  const rowBottom = rowTop + row.offsetHeight;
  // Whole means under the count and the sticky name above, and above the tile's bottom edge.
  const keeps = (s: number) => rowTop >= s + sum + name - 1 && rowBottom <= s + view.clientHeight + 1;
  // Better still, no group name is cut at the bottom edge either.
  const names = [...view.querySelectorAll<HTMLElement>(".cw-group-name")].map((el) => [yOf(el), el.offsetHeight]);
  const clean = (s: number) => {
    const edge = s + view.clientHeight;
    return names.every(([y = 0, h = 0]) => y + h <= edge + 1 || y >= edge - 1);
  };
  const fit = stops.filter(keeps);
  const best = fit.some(clean) ? fit.filter(clean) : fit;
  return best.reduce((b, s) => (Math.abs(s - at) < Math.abs(b - at) ? s : b), best[0] ?? at);
};

export function CrewWindow(): ReactNode {
  const { picked, answer: said, inboxes } = useShared();
  const crew = crewAfter(said);
  const order = KINDS.flatMap((k) => crew.filter((m) => m.kind === k.kind));
  const list = useRef<HTMLDivElement>(null);
  useFocusFromView(list);
  // The picked row is always in view, from the first draw on: a pick you cannot see is no pick.
  // And the crew stops on whole rows, so no group name shows cut or with no rows under it.
  useEffect(() => {
    const row = document.getElementById(`cw-${picked}`);
    const view = row?.closest<HTMLElement>(".cw-crew");
    row?.scrollIntoView({ block: "nearest" });

    if (row !== null && row !== undefined && view !== null && view !== undefined) {
      view.scrollTop = wholeRows(view, row);
    }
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
                <Row key={m.id} m={m} picked={m.id === picked} inbox={inboxes > 0} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Row(props: { readonly m: Member; readonly picked: boolean; readonly inbox: boolean }): ReactNode {
  const { m, picked } = props;
  const { words, when } = lineOf(m.state);
  // The accent says your turn in one place on the desk: here, unless an inbox is on screen,
  // where Take rec takes it.
  const turn = m.state.tag === "turn" && !props.inbox;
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
          {...(m.state.tag === "turn"
            ? ts.strong
            : m.state.tag === "done" || m.state.tag === "idle"
              ? ts.quiet
              : ts.body)}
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
  const m = crew.find((c) => c.id === (who ?? shownOf(shared)));
  const root = useRef<HTMLDivElement>(null);
  useFocusFromView(root);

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
        {/* What it is doing now, in words: a record, so even "your turn" is said, never asked. */}
        <p className="cw-now">
          <Mark tag={m.state.tag} />
          <Text {...ts.body} as="span">
            <Words text={words} />
            <Text {...ts.label} as="span">
              {running || m.state.tag === "turn" ? ` · for ${when}` : ` · ${when}`}
            </Text>
          </Text>
        </p>
      </header>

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

type Question = typeof SEVEN_ASK;

/**
 * The inbox: the questions waiting on you, and only those. The picked one opens in place with its
 * answers; Take rec on it is the one accent on the desk while it waits. Once answered, it leaves
 * the list for a quiet "Answered" line, and the inbox shows no accent at all.
 */
export function InboxWindow(): ReactNode {
  const shared = useShared();
  const crew = crewAfter(shared.answer);
  const root = useRef<HTMLDivElement>(null);
  useFocusFromView(root);
  // While it is drawn, the crew's your-turn row gives the accent up to it.
  useEffect(() => drawn(), []);
  const waiting: readonly Question[] = shared.answer === null ? [SEVEN_ASK] : [];
  const picked = shared.from.by === "inbox" ? shared.from.question : waiting[0]?.id;
  const sum = waiting.length === 0 ? "Nothing waits on you" : `${waiting.length} waits on you`;

  return (
    <div className="view cw-inbox" ref={root} tabIndex={-1}>
      <Text {...ts.label} className="cw-sum" aria-live="polite">
        {sum}
      </Text>
      {waiting.length > 0 && (
        <ul className="cw-questions" aria-label="Waiting on you">
          {waiting.map((q) => (
            <li key={q.id} className="cw-question" aria-current={q.id === picked || undefined}>
              {q.id === picked ? (
                <Ask q={q} crew={crew} later={shared.later} />
              ) : (
                <Text {...ts.strong} as="p" onClick={() => pickQuestion(q.id)}>
                  {q.what}
                </Text>
              )}
            </li>
          ))}
        </ul>
      )}
      {shared.answer !== null && (
        <section aria-labelledby="cw-answered" className="cw-answered">
          <Heading level={2} {...ts.section} id="cw-answered" className="cw-sec">
            Answered
          </Heading>
          <p className="cw-now">
            <Mark tag={shared.answer === "approve" ? "done" : "refused"} />
            <Text {...ts.body} as="span">
              {shared.answer === "approve" ? "Approved plan v1" : "Said no to plan v1"}
              <Text {...ts.label} as="span">
                {" "}
                · {SEVEN_ASK.on} · {clock(NOW)}
              </Text>
            </Text>
          </p>
        </section>
      )}
    </div>
  );
}

/**
 * One question, open, in the shape of the app's ask: the question, the four answers right under
 * it, the rec and how sure it is, "Did this need you?", and the evidence behind a toggle. Its
 * keys reach it from anywhere in the inbox.
 */
function Ask(props: { readonly q: Question; readonly crew: readonly Member[]; readonly later: boolean }): ReactNode {
  const { q: ask, crew } = props;
  const by = byHandle(crew, ask.by);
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

  useEffect(() => {
    const inbox = root.current?.closest<HTMLElement>(".cw-inbox");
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
    inbox?.addEventListener("keydown", onKey);
    return () => inbox?.removeEventListener("keydown", onKey);
  }, []);

  return (
    <section ref={root} className="cw-ask" aria-labelledby={`cw-q-${ask.id}`}>
      <Heading level={2} {...ts.heading} id={`cw-q-${ask.id}`} className="cw-q">
        <span className="cw-mark" data-state="turn" aria-hidden="true">
          {markOf("turn").mark}
        </span>
        <span>{ask.what}</span>
      </Heading>
      <Text {...ts.label} as="p" className="cw-by" onClick={() => pickQuestion(ask.id)}>
        {by !== undefined && <Who m={by} small />}
        <span className="cw-ctx">
          {ask.by} asked at {clock(ask.since)} · waiting {lasted(ask.since)} · {ask.on} <Words text={ask.title} />
        </span>
      </Text>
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
