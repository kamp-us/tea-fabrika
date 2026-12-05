import { Heading, Kbd, Text } from "@manti-ui/react";
import { AskActions, AskStatus, AskView } from "@tea-fabrika/tracker/ask-window";
import { Effect } from "effect";
import { type KeyboardEvent, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  type AtWork,
  clock,
  going,
  type Head,
  type Lane,
  lasted,
  type Mark as MarkTag,
  markOf,
  type Row,
  SIGNERS,
  type SignerId,
  type Ticket,
} from "./data.ts";
import { answer, pickTicket, pickWho, useShared, whoTicket, worldOf } from "./store.ts";

// Round 3's four windows, drawn only from the six text styles and the design package's tokens.
//
//   tracker  today's tracker, in the family's look: tickets, one state line each. It picks.
//   ticket   one ticket, laid out like a Linear issue. Its card is the one place a person
//            answers: today's AskView, unchanged, with who asked and for how long above it.
//   trace    the ticket's lanes on a time line, read-only, always last. No button at all: it
//            opens rows and steps through facts with keys, as a reader does.
//   who      NEW. Everyone at work, one signed state line each. It sends the picked row's
//            ticket, the same `ticket` the tracker sends, so `who | trace` and `who | ticket`
//            fit today's inputs.

/** The six text styles of the typography note, spread onto Manti's own props. */
const ts = {
  title: { size: "2xl/semibold" },
  heading: { size: "xl/semibold" },
  strong: { size: "base/medium" },
  body: { size: "base" },
  quiet: { size: "base", emphasis: "muted" },
  label: { size: "sm", emphasis: "muted" },
  section: { size: "sm/regular", emphasis: "muted" },
} as const;

/** Who, as a mark: a person a circle, an agent a square, a program a square ring, a connector a round ring. */
function Who({ id, small = false }: { readonly id: SignerId; readonly small?: boolean }) {
  const s = SIGNERS[id];
  return (
    <span
      className={`fl-who ${s.kind}${small ? " sm" : ""}`}
      data-wide={s.badge.length > 1 || undefined}
      aria-hidden="true"
    >
      {s.badge}
    </span>
  );
}

/** A signer's mark and name: every fact says who made it (P5). */
function Signed({ id }: { readonly id: SignerId }) {
  const s = SIGNERS[id];
  return (
    <span className="fl-sign">
      <Who id={id} small />
      <Text {...ts.strong} as="span">
        {s.handle}
      </Text>
      {s.kind !== "person" && <span className="fl-sr"> ({s.kind})</span>}
    </span>
  );
}

/** A state's mark, in its state's color, with its word for a screen reader (1.4.1). */
function Mark({ tag }: { readonly tag: MarkTag }) {
  const { mark, word } = markOf(tag);
  return (
    <span className="fl-mark" data-state={tag}>
      <span aria-hidden="true">{mark}</span>
      <span className="fl-sr">{word}: </span>
    </span>
  );
}

/** Words with `code` in backticks drawn in mono: typed words only. */
function Words({ text }: { readonly text: string }): ReactNode {
  return text.split(/(`[^`]+`)/).map((part, i) =>
    part.startsWith("`") ? (
      <code key={i} className="fl-code">
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  );
}

/** Give the element focus whenever the desk focuses the view around it. */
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

/** The picked row stays in view, from the first draw on: a pick you cannot see is no pick. */
const usePickInView = (id: string) => {
  useEffect(() => {
    document.getElementById(id)?.scrollIntoView({ block: "nearest" });
  }, [id]);
};

/** Up, down, j, k, Home and End over a list: the index to move to, or null. */
const moveOf = (key: string, at: number, last: number): number | null => {
  const to =
    key === "ArrowDown" || key === "j"
      ? at + 1
      : key === "ArrowUp" || key === "k"
        ? at - 1
        : key === "Home"
          ? 0
          : key === "End"
            ? last
            : null;
  return to === null ? null : Math.max(0, Math.min(last, to));
};

/** "for 15 min", or "just now" for a state that began this moment. */
const forHow = (since: number, now: number): string => {
  const l = lasted(since, now);
  return l === "just now" ? l : `for ${l}`;
};

/** The time beside a state: for how long while it goes, when it happened once it is over. */
const whenOf = (tag: MarkTag, at: number, now: number) => (going(tag) ? lasted(at, now) : clock(at, now));

/* ---------------------------------------------------------------------------------------------- */

export function TrackerWindow(): ReactNode {
  const shared = useShared();
  const world = worldOf(shared);
  const rows = world.tracker;
  const list = useRef<HTMLDivElement>(null);
  useFocusFromView(list);
  usePickInView(`fl-t-${shared.ticket}`);
  const waits = rows.filter((r) => r.mark === "turn").length;
  const sum = [`${rows.length} open`, waits > 0 ? `${waits} waits on you` : null].filter((s) => s !== null);

  const onKey = (e: KeyboardEvent) => {
    const at = rows.findIndex((r) => r.number === shared.ticket);
    const to = moveOf(e.key, at, rows.length - 1);
    const next = to === null ? undefined : rows[to];

    if (next !== undefined) {
      e.preventDefault();
      pickTicket(next.number);
    }
  };

  return (
    <div className="view fl-list-view fl-tracker">
      <Text {...ts.label} className="fl-sum" aria-live="polite">
        {sum.join(" · ")}
      </Text>
      <div
        ref={list}
        className="fl-list"
        role="listbox"
        aria-label="tracker: open tickets"
        aria-activedescendant={`fl-t-${shared.ticket}`}
        tabIndex={0}
        onKeyDown={onKey}
      >
        {rows.map((r) => (
          <div
            key={r.number}
            id={`fl-t-${r.number}`}
            role="option"
            aria-selected={r.number === shared.ticket}
            className="fl-row fl-trow"
            data-state={r.mark}
            onClick={() => pickTicket(r.number)}
          >
            <Text {...ts.label} as="span" className="fl-num">
              #{r.number}
            </Text>
            <Text {...ts.strong} as="span" className="fl-title" truncate>
              <Words text={r.title} />
            </Text>
            <Text {...ts.label} as="span" className="fl-when">
              {r.when === null ? "" : whenOf(r.mark, r.when, world.now)}
            </Text>
            <span className="fl-line">
              <Mark tag={r.mark} />
              <Text {...(r.mark === "idle" ? ts.quiet : ts.body)} as="span" truncate>
                {r.line}
              </Text>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- */

export function WhoWindow(): ReactNode {
  const shared = useShared();
  const world = worldOf(shared);
  const KINDS = [
    { kind: "person", word: "People" },
    { kind: "agent", word: "Agents" },
    { kind: "program", word: "Programs" },
    { kind: "connector", word: "Connectors" },
  ] as const;
  const order = KINDS.flatMap((k) => world.who.filter((r) => SIGNERS[r.who].kind === k.kind));
  const list = useRef<HTMLDivElement>(null);
  useFocusFromView(list);
  usePickInView(`fl-w-${shared.who}`);
  const count = (tags: readonly MarkTag[]) => world.who.filter((r) => tags.includes(r.mark)).length;
  const sum = [
    `${world.who.length} at work`,
    count(["turn"]) > 0 ? `${count(["turn"])} waits on you` : null,
    count(["running"]) > 0 ? `${count(["running"])} running` : null,
    count(["unknown"]) > 0 ? `${count(["unknown"])} not known` : null,
  ].filter((s) => s !== null);

  const onKey = (e: KeyboardEvent) => {
    const at = order.findIndex((r) => r.id === shared.who);
    const to = moveOf(e.key, at, order.length - 1);
    const next = to === null ? undefined : order[to];

    if (next !== undefined) {
      e.preventDefault();
      pickWho(next.id);
    }
  };

  return (
    <div className="view fl-list-view fl-whoview">
      <Text {...ts.label} className="fl-sum" aria-live="polite">
        {sum.join(" · ")}
      </Text>
      <div
        ref={list}
        className="fl-list"
        role="listbox"
        aria-label="who: everyone at work"
        aria-activedescendant={`fl-w-${shared.who}`}
        tabIndex={0}
        onKeyDown={onKey}
      >
        {KINDS.map((k) => {
          const rows = order.filter((r) => SIGNERS[r.who].kind === k.kind);
          return rows.length === 0 ? null : (
            <div key={k.kind} role="group" aria-labelledby={`fl-g-${k.kind}`} className="fl-group">
              <Text {...ts.label} as="div" id={`fl-g-${k.kind}`} className="fl-group-name">
                {k.word}
              </Text>
              {rows.map((r) => (
                <WhoRow key={r.id} r={r} picked={r.id === shared.who} now={world.now} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function WhoRow({ r, picked, now }: { readonly r: AtWork; readonly picked: boolean; readonly now: number }) {
  const s = SIGNERS[r.who];
  const when = whenOf(r.mark, r.at, now);
  const word = markOf(r.mark).word;
  const said = r.line.toLowerCase().startsWith(word) ? r.line : `${word}: ${r.line}`;
  return (
    <div
      id={`fl-w-${r.id}`}
      role="option"
      aria-selected={picked}
      aria-label={`${s.handle}${s.kind === "person" ? "" : `, ${s.kind}`}, ${said}, ${when}, on ${r.on}`}
      className="fl-row fl-wrow"
      data-state={r.mark}
      onClick={() => pickWho(r.id)}
    >
      <Who id={r.who} />
      <span className="fl-top">
        <Text {...ts.strong} as="span" className="fl-name">
          {s.handle}
        </Text>
        <Text {...ts.label} as="span" truncate>
          {r.on}
        </Text>
      </span>
      <Text {...ts.label} as="span" className="fl-when">
        {when}
      </Text>
      <span className="fl-line">
        <Mark tag={r.mark} />
        <Text
          {...(r.mark === "turn" ? ts.strong : r.mark === "done" || r.mark === "idle" ? ts.quiet : ts.body)}
          as="span"
          truncate
        >
          {r.line}
        </Text>
      </span>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------------- */

export function TicketWindow(): ReactNode {
  const shared = useShared();
  const world = worldOf(shared);
  const t = world.tickets.get(shared.ticket);
  const root = useRef<HTMLDivElement>(null);
  useFocusFromView(root);

  if (t === undefined) {
    return (
      <div className="view fl-ticket">
        <Text {...ts.quiet}>No ticket #{shared.ticket} in this tryout's fixtures.</Text>
      </div>
    );
  }

  const asks = t.head.tag === "ask" ? [{ ticket: t.number, ask: t.head.ask.ask }] : [];
  return (
    <div className="view fl-ticket" ref={root} tabIndex={-1}>
      <AskStatus asks={asks} left={asks.length}>
        <div className="fl-tk">
          <div className="fl-tk-main">
            <header className="fl-tk-head">
              <Text {...ts.label} as="p" className="fl-idl">
                <span className="fl-code">#{t.number}</span> · filed by {SIGNERS[t.filed.by].handle},{" "}
                {clock(t.filed.at, world.now)}
              </Text>
              <Heading level={1} {...ts.heading} className="fl-tk-title">
                <Words text={t.title} />
              </Heading>
            </header>
            <Card t={t} head={t.head} now={world.now} />
            <dl className="fl-props fl-props-inline" aria-label="Properties">
              {t.props.map((p) => (
                <div key={p.term} className="fl-prop">
                  <Text {...ts.label} as="dt">
                    {p.term}
                  </Text>
                  <Text {...ts.body} as="dd">
                    {p.code === true ? <code className="fl-code">{p.value}</code> : p.value}
                  </Text>
                </div>
              ))}
            </dl>
            <div className="fl-desc">
              {t.body.map((p) => (
                <Text {...ts.body} as="p" key={p}>
                  <Words text={p} />
                </Text>
              ))}
            </div>
            <section aria-labelledby={`fl-act-${t.number}`} className="fl-activity">
              <Heading level={2} {...ts.section} id={`fl-act-${t.number}`} className="fl-sec">
                Activity
              </Heading>
              <ol>
                {[...t.facts, ...(t.answered === undefined ? [] : [t.answered])].map((f) => (
                  <li key={`${f.at}-${f.by}`} className="fl-fact">
                    <Signed id={f.by} />
                    <Text {...ts.label} as="span" className="fl-at">
                      {clock(f.at, world.now)}
                    </Text>
                    <Text {...ts.body} as="p" className="fl-fact-text">
                      <Words text={f.text} />
                    </Text>
                  </li>
                ))}
              </ol>
            </section>
          </div>
          <aside className="fl-tk-side" aria-label="Properties">
            <dl className="fl-props">
              {t.props.map((p) => (
                <div key={p.term} className="fl-prop">
                  <Text {...ts.label} as="dt">
                    {p.term}
                  </Text>
                  <Text {...ts.body} as="dd">
                    {p.code === true ? <code className="fl-code">{p.value}</code> : p.value}
                  </Text>
                </div>
              ))}
            </dl>
            <div className="fl-made">
              <Text {...ts.label} as="p">
                Its lanes, step by step:
              </Text>
              <code className="fl-cmd">trace --ticket {t.number}</code>
            </div>
          </aside>
        </div>
      </AskStatus>
    </div>
  );
}

/**
 * The ticket's one card. An open ask is today's AskView, unchanged: Take rec (y), Not the rec (n),
 * Every pick (o), Later (h), the rec line with how sure, "Did this need you?", Evidence on Space.
 * Round 3 adds only who asked and for how long above it (P5, P3). The save is the tryout's: it
 * answers at once, where the app's goes to the host and back.
 */
function Card({ t, head, now }: { readonly t: Ticket; readonly head: Head; readonly now: number }) {
  const desk = useContext(AskActions);
  const actions = useMemo(
    () =>
      desk === null
        ? null
        : {
            ...desk,
            keys: desk.keys,
            answer: () =>
              Effect.sync(() => {
                answer();
                return { ticket: t.number };
              }),
          },
    [desk, t.number],
  );

  switch (head.tag) {
    case "ask":
      return (
        <section className="fl-card fl-card-ask" aria-label="Whose turn">
          <Text {...ts.label} as="p" className="fl-asked">
            <Who id={head.by} small />
            <span>
              {SIGNERS[head.by].handle} asked at {clock(head.since, now)} · waiting {lasted(head.since, now)}
            </span>
          </Text>
          <AskActions.Provider value={actions}>
            <AskView ticket={t.number} ask={head.ask} />
          </AskActions.Provider>
        </section>
      );
    case "running":
      return (
        <section className="fl-card" aria-label="Whose turn">
          {t.answered !== undefined && (
            <p className="fl-now">
              <Mark tag="done" />
              <Text {...ts.body} as="span">
                {t.answered.text}
                <Text {...ts.label} as="span">
                  {" "}
                  · {SIGNERS[t.answered.by].handle}, {clock(t.answered.at, now)}
                </Text>
              </Text>
            </p>
          )}
          <p className="fl-now">
            <Mark tag="running" />
            <Text {...ts.strong} as="span">
              {head.what}
              <Text {...ts.label} as="span">
                {" "}
                · {SIGNERS[head.by].handle}, {forHow(head.since, now)}
              </Text>
            </Text>
          </p>
          <Text {...ts.quiet} as="p" className="fl-heard">
            {head.heard}
          </Text>
        </section>
      );
    case "unknown":
      return (
        <section className="fl-card fl-card-unknown" aria-label="Whose turn">
          <p className="fl-now">
            <Mark tag="unknown" />
            <Text {...ts.strong} as="span">
              Not known: {head.what}
            </Text>
          </p>
          <Text {...ts.body} as="p" className="fl-heard">
            {head.lost}. Neither is shown as done.
          </Text>
          <Text {...ts.label} as="p" className="fl-heard">
            Since {clock(head.since, now)} · read from @github
          </Text>
        </section>
      );
    case "idle":
      return (
        <section className="fl-card" aria-label="Whose turn">
          <p className="fl-now">
            <Mark tag="idle" />
            <Text {...ts.body} as="span">
              No lane running. {head.what}
              <Text {...ts.label} as="span">
                {" "}
                · since {clock(head.since, now)}
              </Text>
            </Text>
          </p>
        </section>
      );
  }
}

/* ---------------------------------------------------------------------------------------------- */

/** The ticket a trace shows: the one its line carries. */
export function TraceWindow({ from }: { readonly from: "ticket" | "who" }): ReactNode {
  const shared = useShared();
  const world = worldOf(shared);
  const number = from === "ticket" ? shared.ticket : whoTicket(shared);
  const t = number === null ? undefined : world.tickets.get(number);
  const root = useRef<HTMLDivElement>(null);
  useFocusFromView(root);

  if (t === undefined) {
    return (
      <div className="view fl-trace">
        <Text {...ts.quiet}>
          {number === null ? "Nothing on the pipe yet." : `No lanes for #${number} in this tryout.`}
        </Text>
      </div>
    );
  }

  return <Lanes key={`${from}-${t.number}`} t={t} now={world.now} />;
}

const facts = (rows: readonly Row[]): number => rows.reduce((n, r) => n + 1 + facts(r.rows ?? []), 0);

/** A lane's own time line: one section per lane, oldest first, only the newest open. */
function Lanes({ t, now }: { readonly t: Ticket; readonly now: number }) {
  const newest = t.lanes.at(-1)?.n ?? 0;
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () =>
      new Set([
        `lane:${newest}`,
        // The newest lane's group still going, or whose result is not known, opens too.
        ...(t.lanes.at(-1)?.rows ?? [])
          .filter((r) => r.rows !== undefined && (r.to === null || r.mark === "unknown"))
          .map((r) => `${newest}:${r.id}`),
      ]),
  );
  const total = t.lanes.reduce((n, l) => n + facts(l.rows), 0);
  const [at, setAt] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useFocusFromView(root);
  const toggle = (id: string) =>
    setOpen((o) => {
      const next = new Set(o);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  const visible = t.lanes.flatMap((l) => [
    `lane:${l.n}`,
    ...(open.has(`lane:${l.n}`)
      ? l.rows.flatMap((r) => [
          `${l.n}:${r.id}`,
          ...(open.has(`${l.n}:${r.id}`) ? (r.rows ?? []).map((c) => `${l.n}:${r.id}/${c.id}`) : []),
        ])
      : []),
  ]);
  const onKey = (e: KeyboardEvent) => {
    const i = at === null ? -1 : visible.indexOf(at);
    const to = moveOf(e.key, i, visible.length - 1);

    if (to !== null) {
      e.preventDefault();
      setAt(visible[to] ?? null);
      return;
    }

    if ((e.key === "Enter" || e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === " ") && at !== null) {
      e.preventDefault();
      toggle(at);
    }
  };
  const head = t.head;
  const nowLine =
    head.tag === "ask"
      ? { tag: "turn" as const, words: `Waits on you: ${head.ask.shows.what}`, when: forHow(head.since, now) }
      : head.tag === "running"
        ? { tag: "running" as const, words: `${head.what}: ${head.heard}`, when: forHow(head.since, now) }
        : head.tag === "unknown"
          ? { tag: "unknown" as const, words: `Not known: ${head.what}`, when: `since ${clock(head.since, now)}` }
          : { tag: "idle" as const, words: `No lane running`, when: `since ${clock(head.since, now)}` };

  return (
    <div className="view fl-trace" ref={root} tabIndex={-1}>
      <header className="fl-tr-head">
        <Text {...ts.label} as="p">
          <span className="fl-code">#{t.number}</span> · {t.lanes.length} lane{t.lanes.length === 1 ? "" : "s"} ·{" "}
          {total} facts
        </Text>
        <Heading level={1} {...ts.heading} className="fl-tk-title">
          <Words text={t.title} />
        </Heading>
        <p className="fl-now">
          <Mark tag={nowLine.tag} />
          <Text {...ts.body} as="span">
            {nowLine.words}
            <Text {...ts.label} as="span">
              {" "}
              · {nowLine.when}
            </Text>
          </Text>
        </p>
      </header>
      <div
        role="treegrid"
        aria-label={`#${t.number}'s lanes`}
        className="fl-tree"
        tabIndex={0}
        aria-activedescendant={at === null ? undefined : `fl-r-${at.replace(/[:/]/g, "-")}`}
        onKeyDown={onKey}
      >
        {t.lanes.map((l) => (
          <LaneRows key={l.n} lane={l} now={now} open={open} at={at} onToggle={toggle} />
        ))}
      </div>
      <Text {...ts.label} as="p" className="fl-stepper">
        Fact {total} of {total} · Live
        <span className="fl-keys" aria-hidden="true">
          <Kbd size="sm">‹</Kbd> <Kbd size="sm">›</Kbd> step · <Kbd size="sm">L</Kbd> live
        </span>
      </Text>
    </div>
  );
}

/** A quiet stretch longer than this is cut out of a lane's time line and drawn as a break. */
const BREAK = 30 * 60_000;
/** The width a break takes on the line, in percent. */
const BREAK_W = 7;

/** One stretch of a lane with work in it, and where it sits on the line, in percent. */
interface Stretch {
  readonly from: number;
  readonly to: number;
  readonly left: number;
  readonly width: number;
}

/**
 * A lane's time line. Work is laid on it by time, but a quiet stretch over half an hour, such as
 * the night between a fix round and a merge, is cut and drawn as a break that says how long it
 * was: one plain axis would squeeze a day's checks into a sliver. As Jaeger and Chrome's
 * performance panel do with idle gaps.
 */
interface Axis {
  readonly from: number;
  readonly to: number;
  readonly stretches: readonly Stretch[];
  readonly at: (t: number) => number;
}

const axisOf = (rows: readonly Row[], now: number): Axis => {
  const spans = rows
    .flatMap((r) => [r, ...(r.rows ?? [])])
    .map((r) => [r.from, Math.max(r.to ?? now, r.from)] as const)
    .sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];

  for (const [f, t] of spans) {
    const last = merged.at(-1);

    if (last !== undefined && f - last[1] <= BREAK) {
      last[1] = Math.max(last[1], t);
    } else {
      merged.push([f, t]);
    }
  }

  const lens = merged.map(([f, t]) => Math.max(t - f, 60_000));
  const total = lens.reduce((n, l) => n + l, 0);
  const usable = 100 - BREAK_W * (merged.length - 1);
  let left = 0;
  const stretches = merged.map(([f], i) => {
    const width = (usable * (lens[i] ?? 0)) / total;
    const s = { from: f, to: f + (lens[i] ?? 0), left, width };
    left += width + BREAK_W;
    return s;
  });
  const at = (t: number) => {
    const s = stretches.find((x) => t <= x.to) ?? stretches.at(-1);
    return s === undefined ? 0 : s.left + (Math.max(0, Math.min(t, s.to) - s.from) / (s.to - s.from)) * s.width;
  };
  return { from: merged[0]?.[0] ?? now, to: merged.at(-1)?.[1] ?? now, stretches, at };
};

/** "16:04 → 16:53" on one day, "Dec 2, 05:44 → Dec 3, 02:45" across two. */
const rangeOf = (from: number, to: number, now: number, open: boolean): string => {
  const sameDay = new Date(from).toISOString().slice(0, 10) === new Date(to).toISOString().slice(0, 10);
  const day = (t: number) => clock(t, t + 86_400_000).replace(/^(\w+ \d+), .*$/, "$1");
  const hm = new Date(to).toISOString().slice(11, 16);
  const end = open ? "now" : sameDay ? hm : `${day(to)}, ${hm}`;
  return `${clock(from, now)} → ${end}`;
};

function LaneRows(props: {
  readonly lane: Lane;
  readonly now: number;
  readonly open: ReadonlySet<string>;
  readonly at: string | null;
  readonly onToggle: (id: string) => void;
}) {
  const { lane, now, open, at } = props;
  const id = `lane:${lane.n}`;
  const isOpen = open.has(id);
  const axis = axisOf(lane.rows, now);
  const running = lane.rows.some((r) => r.to === null);
  const last = lane.rows.at(-1);
  const steps = lane.rows.length;
  return (
    <div role="rowgroup" className="fl-lane" data-open={isOpen || undefined}>
      <div
        role="row"
        id={`fl-r-lane-${lane.n}`}
        aria-level={1}
        aria-expanded={isOpen}
        aria-selected={at === id}
        className="fl-lane-head"
        onClick={() => props.onToggle(id)}
      >
        <span role="gridcell" className="fl-lane-name">
          <span className="fl-chev" aria-hidden="true">
            {isOpen ? "▾" : "▸"}
          </span>
          <Text {...ts.strong} as="span">
            Lane {lane.n}
          </Text>
          <Text {...ts.label} as="span">
            {rangeOf(axis.from, axis.to, now, running)} · {lasted(axis.from, axis.to)} · {steps} steps
          </Text>
          {!isOpen && last !== undefined && (
            <Text {...ts.label} as="span" className="fl-lane-end">
              <Mark tag={last.mark} />
              {last.step}: {last.text}
            </Text>
          )}
        </span>
      </div>
      {isOpen && <Ruler axis={axis} />}
      {isOpen &&
        lane.rows.map((r) => <SpanRow key={r.id} r={r} id={`${lane.n}:${r.id}`} level={2} axis={axis} {...props} />)}
    </div>
  );
}

/** Ticks at round minutes under the lane's head, a few per stretch, and each break's length. */
function Ruler({ axis }: { readonly axis: Axis }) {
  const steps = [60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000];
  const ticks = axis.stretches.flatMap((s) => {
    const most = Math.max(1, Math.floor(s.width / 16));
    const step = steps.find((x) => (s.to - s.from) / x <= most) ?? 3_600_000;
    const out: number[] = [];

    for (let t = Math.ceil(s.from / step) * step; t <= s.to; t += step) {
      out.push(t);
    }

    return out.length === 0 ? [s.from] : out;
  });
  const breaks = axis.stretches.slice(1).map((s, i) => ({
    left: s.left - BREAK_W,
    quiet: lasted(axis.stretches[i]?.to ?? s.from, s.from),
  }));

  return (
    <div className="fl-ruler" aria-hidden="true">
      <span />
      <span className="fl-track">
        {ticks.map((t) => (
          <Text {...ts.label} as="span" key={t} className="fl-tick" style={{ insetInlineStart: `${axis.at(t)}%` }}>
            {new Date(t).toISOString().slice(11, 16)}
          </Text>
        ))}
        {breaks.map((b) => (
          <span
            key={b.left}
            className="fl-break"
            style={{ insetInlineStart: `${b.left}%`, inlineSize: `${BREAK_W}%` }}
          />
        ))}
      </span>
      <Text {...ts.label} as="span" className="fl-took">
        {breaks.length === 0 ? "" : `${breaks.map((b) => b.quiet).join(", ")} quiet`}
      </Text>
    </div>
  );
}

function SpanRow(props: {
  readonly r: Row;
  readonly id: string;
  readonly level: number;
  readonly axis: Axis;
  readonly now: number;
  readonly open: ReadonlySet<string>;
  readonly at: string | null;
  readonly onToggle: (id: string) => void;
}) {
  const { r, id, level, axis, now, open, at } = props;
  const isOpen = open.has(id);
  const end = r.to ?? now;
  const left = axis.at(r.from);
  const size = Math.max(axis.at(end) - left, 0.6);
  const took = r.to === null ? `${markOf(r.mark).word}, ${lasted(r.from, now)}` : lasted(r.from, end);
  return (
    <>
      <div
        role="row"
        id={`fl-r-${id.replace(/[:/]/g, "-")}`}
        aria-level={level}
        aria-expanded={r.rows === undefined ? undefined : isOpen}
        aria-selected={at === id}
        className="fl-span"
        data-state={r.mark}
        data-level={level}
        onClick={r.rows === undefined ? undefined : () => props.onToggle(id)}
      >
        <span role="gridcell" className="fl-span-name">
          <span className="fl-chev" aria-hidden="true">
            {r.rows === undefined ? "" : isOpen ? "▾" : "▸"}
          </span>
          <Mark tag={r.mark} />
          <Text {...(r.mark === "turn" ? ts.strong : ts.body)} as="span" className="fl-step">
            {r.step}
          </Text>
          <Who id={r.by} small />
          <span className="fl-sr">{SIGNERS[r.by].handle}, </span>
          <Text {...ts.label} as="span" className="fl-span-text" truncate>
            {r.text}
          </Text>
        </span>
        <span role="gridcell" className="fl-track">
          <span
            className="fl-bar"
            data-state={r.mark}
            data-open-end={r.to === null || undefined}
            style={{ insetInlineStart: `${left}%`, inlineSize: `${size}%` }}
          />
        </span>
        <Text {...ts.label} as="span" role="gridcell" className="fl-took">
          {took}
        </Text>
      </div>
      {isOpen &&
        (r.rows ?? []).map((c) => <SpanRow key={c.id} {...props} r={c} id={`${id}/${c.id}`} level={level + 1} />)}
    </>
  );
}
