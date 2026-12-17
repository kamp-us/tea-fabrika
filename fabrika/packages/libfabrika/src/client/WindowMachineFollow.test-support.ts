// The follow world of P18 slice 2's laws (WindowMachine.follow.laws.test.ts): the brain beside the window's fold, and
// the readers the follow and connection laws share.
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Function from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as fc from "fast-check";

import { ExitReason } from "../processes/ExitReason.ts";
import {
  clientInbox,
  Down,
  inSignalSpace,
  NoProc,
  Recipient,
  signalId,
} from "../processes/Process.ts";
import {
  type DownBody,
  type RestartedBody,
  restartReason,
} from "../processes/RestartReason.test-support.ts";
import { PAGE } from "../transport/Wire.ts";
import {
  type Answer,
  answerMsg,
  ctx,
  type Event,
  fresh,
  isWrite,
  loose,
  machine,
  mounted,
  moves,
  NAMES,
  socketDial,
  TAB,
  Tag,
  walk,
  type World,
  writes,
} from "./WindowMachine.test-support.ts";
import { type WindowModel, type WindowMsg } from "./WindowMachine.ts";

// --- P18 slice 2, fabrika/ (ticket 979): a tile monitors its process and follows the restart ----------
//
// The shape these laws hold `client/WindowMachine.ts` to, from the approved plan (the build may add more):
// - ctx is `{tiles, tab}`. The Model gains `tab` and `inbox`: idle{after} | waiting{after, id} |
//   reading{after, id}, the window's own `client:<tab>/inbox`, read past a cursor `after` with at
//   most one call in flight.
// - A tile's reach is unresolved | resolving{id, fold} | opening{pid, id, ref} | open{pid, ref} |
//   ended{pid, reason, id} | missing. `ref` is the watch the tile holds on `pid`; `ended` holds the
//   exit's reason and the id of its wait on `processes/<name>`.
// - Two new calls, `wait {stream, after}` (ledger.wait) and `monitor {ref, pid}` (process.monitor),
//   answered by `wait_ok {value: {rev}, ms}`, `wait_err {error}`, `monitor_ok {value: null, ms}` and
//   `monitor_err {error}` on the write's {id, dial}.
// - Two new records: `monitor {name, pid, result: watching | refused}` and `down {name, pid, reason,
//   rev}`, the reason being the DOWN reason's `_tag` and the rev the letter's.
//
// The walk is slice 1's fold with a brain beside it, which keeps what the ledger would: each name's
// `processes/<name>` stream (starts, restarts, exits, a supervisor's `down`, and entries by another
// writer), the window's inbox, the watches each session made, and which session each dial was. It
// answers a read with the stream's next page of at most 256 entries, a wait only once its stream
// has an entry past it, and a monitor by keeping the watch, or by writing its noproc DOWN when the
// pid is not live. An exit writes one DOWN per live watch. A socket's end ends its session's watches,
// except for a session whose connection object was evicted without its close. Before each step the
// brain may crash a name's process, restart it, churn hundreds of lives at once, add another
// writer's entry, or put a forged letter in the inbox: another writer's, under a plain id, for
// another tab, for an earlier dial's ref, or no DOWN at all. A restart's reason is the supervisor's:
// the crash's phase word, or `restart` when a person asked or the life before it did not crash.

export const OTHER_TAB = "tab_01m6v5270hf3c8x2q7w9z4k5mp";

export const INBOX = clientInbox(TAB);

/** The brain's own writer, as the window trusts it: `brain` or `brain:<project>`. */
export const BRAIN_BY = "brain:p18";

const PERSON_BY = "SHA256:person";

const trusted = (by: unknown) =>
  Predicate.isString(by) && (by === "brain" || Function.pipe(by, Str.startsWith("brain:")));

/** Real process ids, one per life the brain places, so a DOWN for one decodes as `Down`. */
export const processAt = (n: number) =>
  `process_0000000000e00800${Function.pipe(String(n), Str.padStart(10, "0"))}`;

export const EXITS: ReadonlyArray<ExitReason> = [
  ExitReason.cases.normal.make({}),
  ExitReason.cases.shutdown.make({}),
  ExitReason.cases.kill.make({}),
  ExitReason.cases.crashed.make({ phase: "step", error: "TypeError" }),
  ExitReason.cases.crashed.make({ phase: "saved_letter" }),
  ExitReason.cases.crashed.make({ phase: "interrupted" }),
];

/** One entry as `ledger.read` answers it. */
type Fact = {
  readonly _tag: string;
  readonly by: string;
  readonly id: string;
  readonly rev: number;
  readonly arrivedAt: number;
  readonly body: object;
};

type Follow = World & {
  rev: number;
  names: Map<string, Array<Fact>>;
  live: Map<string, string | null>;
  inbox: Array<Fact>;
  watches: Array<{
    readonly ref: string;
    readonly pid: string;
    readonly session: string;
    live: boolean;
  }>;
  sessions: Map<number, { readonly id: string; readonly evicted: boolean }>;
  monitors: Array<{ readonly ref: string; readonly pid: string; readonly session: string }>;
  next: number;
  cuts: number;
  /** Each ended brain life's exit, by pid. */
  exits: Map<string, ExitReason>;
};

const followChoice = fc.record({
  move: fc.nat(),
  pick: fc.nat(),
  aux: fc.nat(),
  ms: fc.integer({ min: 0, max: 20_000 }),
  word: fc.stringMatching(/^[a-z0-9]{6}$/),
  brain: fc.nat(),
  cut: fc.nat(),
});

type FollowChoice = typeof followChoice extends fc.Arbitrary<infer C> ? C : never;

export const follows = fc.array(followChoice, { minLength: 1, maxLength: 240, size: "max" });

type FollowEvent = Event & { readonly world: Follow };

/** A reach as the laws read it, whichever case it is. */
export type ReachView = {
  readonly _tag: string;
  readonly pid?: string;
  readonly ref?: string;
  readonly id?: number;
  readonly reason?: unknown;
};

type InboxView = { readonly _tag: string; readonly after: number; readonly id?: number };

export const reachIn = (s: WindowModel, tile: string): ReachView =>
  Option.getOrThrow(Arr.findFirst(s.tiles, (t) => t.id === tile)).reach;

export const inboxIn = (s: WindowModel): InboxView => s.inbox;

export const holds = (r: ReachView) => r._tag === "opening" || r._tag === "open";

/** A Msg's tag and the write it answers, read the same for the Msgs slice 2 adds. */
export const msgKey = (m: WindowMsg) => ({
  // SAFETY: every WindowMsg case's `_tag` is a string literal.
  tag: m._tag as string,
  id: Predicate.hasProperty(m, "id") ? m.id : undefined,
  dial: Predicate.hasProperty(m, "dial") ? m.dial : undefined,
});

export const answeredFlight = (s: WindowModel, m: WindowMsg) => {
  const on = msgKey(m);

  return Option.getOrUndefined(
    Arr.findFirst(s.flight, (f) => f.id === on.id && f.dial === on.dial),
  );
};

export const streamIn = (call: { readonly [key: string]: unknown }) => call["stream"];

const append = (w: Follow, into: Array<Fact>, fact: Omit<Fact, "rev" | "arrivedAt">) => {
  w.rev += 1;
  into.push({ ...fact, rev: w.rev, arrivedAt: w.rev });
};

const lifeFacts = (w: Follow, name: string): Array<Fact> => {
  const found = w.names.get(name) ?? [];
  w.names.set(name, found);

  return found;
};

export const clientTo = (session: string, client = TAB) =>
  Recipient.cases.client.make({ client, session });

/** The brain's DOWN for a watch, under the watch's own signal id, in the window's inbox. */
const signal = (
  w: Follow,
  ref: string,
  pid: string,
  reason: typeof Down.Type.reason,
  session: string,
) =>
  append(w, w.inbox, {
    _tag: "send",
    by: BRAIN_BY,
    id: signalId(clientTo(session), ref, 1),
    body: { m: Down.make({ ref, process: pid, reason, to: clientTo(session) }) },
  });

/** The name's newest trusted life: the same fact `filter(...).at(-1)` found, read from the end. */
const lastLife = (w: Follow, name: string): string | null => {
  const body = Option.getOrUndefined(
    Arr.findLast(
      lifeFacts(w, name),
      (f) => trusted(f.by) && (f._tag === "started" || f._tag === "restarted"),
    ),
  )?.body;

  return body === undefined ? null : String(loose(body).process);
};

const crash = (w: Follow, name: string, reason: ExitReason) => {
  const pid = w.live.get(name) ?? null;

  if (pid === null) {
    return;
  }

  append(w, lifeFacts(w, name), {
    _tag: "exited",
    by: BRAIN_BY,
    id: JSON.stringify(["exited", pid]),
    body: { process: pid, reason },
  });
  w.live.set(name, null);
  w.exits.set(pid, reason);

  for (const watch of Arr.filter(w.watches, (x) => x.live && x.pid === pid)) {
    signal(w, watch.ref, pid, reason, watch.session);
    watch.live = false;
  }
};

const place = (w: Follow, name: string, asked = false) => {
  const pid = processAt(w.next++);
  const after = lastLife(w, name);
  append(w, lifeFacts(w, name), {
    _tag: "started",
    by: BRAIN_BY,
    id: `start:${pid}`,
    body: { process: pid, name, program: "fabrika/checklist", hash: "h" },
  });

  if (after !== null) {
    // `place` runs only on a name that is not live, and only `crash` ends a life, so the exit is kept.
    const exit = Option.getOrThrow(Option.fromNullishOr(w.exits.get(after)));
    const reason = restartReason(exit, asked);
    append(w, lifeFacts(w, name), {
      _tag: "restarted",
      by: BRAIN_BY,
      id: JSON.stringify(["restarted", pid]),
      body: { process: pid, after, name, reason, build: "h" } satisfies RestartedBody,
    });
  }

  w.live.set(name, pid);
};

const recordDown = (w: Follow, name: string) => {
  const pid = lastLife(w, name);
  const exit = pid === null ? undefined : w.exits.get(pid);
  if (pid === null || exit === undefined) {
    return;
  }

  const facts = lifeFacts(w, name);
  const id = JSON.stringify(["down", pid]);
  if (
    !facts.some(
      (f) =>
        f.by === BRAIN_BY &&
        Match.value(f).pipe(
          Match.tag("restarted", () => loose(f.body).process === pid),
          Match.orElse(() => false),
        ),
    ) ||
    facts.some((f) => f.by === BRAIN_BY && f.id === id)
  ) {
    return;
  }

  ExitReason.matchOrElse(
    exit,
    {
      crashed: ({ phase }) =>
        append(w, facts, {
          _tag: "down",
          by: BRAIN_BY,
          id,
          body: { process: pid, reason: phase, crashes: 1, until: w.rev + 1 } satisfies DownBody,
        }),
    },
    () => {},
  );
};

/** One thing the brain or a forger does before the window's next step, or nothing. */
const brainStep = (w: Follow, c: FollowChoice) => {
  const name = NAMES[c.pick % NAMES.length]!;
  const live = w.live.get(name) ?? null;
  const k = c.brain % 16;

  if (k <= 1) {
    crash(w, name, EXITS[c.aux % EXITS.length]!);
  } else if (k <= 3 && live === null) {
    place(w, name, c.aux % 2 === 0); // half the time a person asked for it
  } else if (k === 4 && c.aux % 4 === 0) {
    // Many lives at once: a history past one page, ending live or ended.
    crash(w, name, EXITS[c.aux % EXITS.length]!);

    for (let n = 0; n < 1 + (c.ms % 233); n++) {
      place(w, name);
      crash(w, name, EXITS[n % EXITS.length]!);
    }

    if (c.aux % 8 === 0) {
      place(w, name);
    }
  } else if (k === 5 && c.aux % 3 === 2) {
    recordDown(w, name);
  } else if (k === 5) {
    const kind = c.aux % 3;
    const pid = live ?? lastLife(w, name) ?? processAt(0);
    append(
      w,
      lifeFacts(w, name),
      Match.value(kind).pipe(
        Match.when(0, () => ({
          _tag: "exited",
          by: PERSON_BY,
          id: `forged:${w.rev}`,
          body: { process: pid, reason: EXITS[0]! },
        })),
        Match.orElse(() => ({
          _tag: "started",
          by: PERSON_BY,
          id: `forged:${w.rev}`,
          body: { process: processAt(w.next++), name, program: "fabrika/checklist", hash: "h" },
        })),
      ),
    );
  } else if (k <= 7) {
    forge(w, c);
  }
};

/** A letter in the window's inbox that is no DOWN for the watch a tile holds. */
const forge = (w: Follow, c: FollowChoice) => {
  const held = Arr.flatMap(w.s.tiles, (t) => {
    const r: ReachView = t.reach;

    return holds(r) && Predicate.isString(r.ref) && r.pid !== undefined
      ? [{ ref: r.ref, pid: r.pid }]
      : [];
  });

  if (held.length === 0) {
    return;
  }

  const { ref, pid } = held[c.pick % held.length]!;
  const session = w.sessions.get(socketDial(w.s) ?? 0)?.id ?? processAt(1);
  const reason = EXITS[c.ms % EXITS.length]!;
  const m = Down.make({ ref, process: pid, reason, to: clientTo(session) });
  const kind = c.aux % 5;

  if (kind === 0) {
    append(w, w.inbox, {
      _tag: "send",
      by: PERSON_BY,
      id: signalId(clientTo(session), ref, 1),
      body: { m },
    });
  } else if (kind === 1) {
    append(w, w.inbox, { _tag: "send", by: BRAIN_BY, id: `letter_${c.word}`, body: { m } });
  } else if (kind === 2) {
    const to = clientTo(session, OTHER_TAB);
    append(w, w.inbox, {
      _tag: "send",
      by: BRAIN_BY,
      id: signalId(to, ref, 1),
      body: { m: Down.make({ ref, process: pid, reason, to }) },
    });
  } else if (kind === 3) {
    // An earlier dial's watch of this same pid, which an evicted session may still hold.
    const old = Arr.filter(w.monitors, (x) => x.ref !== ref);
    const was = old[c.ms % Math.max(1, old.length)] ?? { ref: "w0", session: processAt(1) };
    const to = clientTo(was.session);
    append(w, w.inbox, {
      _tag: "send",
      by: BRAIN_BY,
      id: signalId(to, was.ref, 1),
      body: { m: Down.make({ ref: was.ref, process: pid, reason, to }) },
    });
  } else {
    append(w, w.inbox, {
      _tag: "send",
      by: BRAIN_BY,
      id: signalId(clientTo(session), ref, 2),
      body: { m: { hello: 1 } },
    });
  }
};

/** The brain's answers: pages of what it holds, a wait once its stream moved, a monitor it keeps. */
const followAnswer =
  (w: Follow): Answer =>
  (f, on, c) => {
    const call = f.call;
    const stream = String(streamIn(call) ?? "");
    const after = Number(call["after"] ?? 0);

    const all =
      stream === INBOX
        ? w.inbox
        : Function.pipe(stream, Str.startsWith("processes/"))
          ? lifeFacts(w, Function.pipe(stream, Str.slice(10)))
          : [];

    if (call._tag === "read") {
      const page = Arr.filter(all, (e) => e.rev > after).slice(0, PAGE);
      const ok = (): WindowMsg => ({ ...Tag.cases.read_ok.make({}), ...on, value: page, ms: c.ms });

      return [
        ok,
        ok,
        ok,
        (): WindowMsg => ({
          ...Tag.cases.read_err.make({}),
          ...on,
          error: { _tag: "unreachable" },
        }),
      ];
    }

    if (call._tag === "wait") {
      const top = Math.max(0, ...Arr.map(all, (e) => e.rev));
      const ok = () =>
        answerMsg({ ...Tag.cases.wait_ok.make({}), ...on, value: { rev: top }, ms: c.ms });

      return [
        ...(top > after ? [ok, ok, ok] : []),
        ...(c.aux % 6 === 0
          ? [
              () =>
                answerMsg({
                  ...Tag.cases.wait_err.make({}),
                  ...on,
                  error: { _tag: "unreachable" },
                }),
            ]
          : []),
      ];
    }

    if (call._tag === "monitor") {
      const ok = () => {
        const ref = String(call["ref"]);
        const pid = String(call["pid"]);
        const session = w.sessions.get(f.dial)?.id ?? processAt(1);
        w.monitors.push({ ref, pid, session });

        if ([...w.live.values()].includes(pid)) {
          w.watches.push({ ref, pid, session, live: true });
        } else {
          signal(w, ref, pid, NoProc.make({}), session);
        }

        return answerMsg({ ...Tag.cases.monitor_ok.make({}), ...on, value: null, ms: c.ms });
      };

      return [
        ok,
        ok,
        ok,
        () => answerMsg({ ...Tag.cases.monitor_err.make({}), ...on, error: { _tag: "unknown" } }),
      ];
    }

    return undefined;
  };

/** Slice 1's moves with the brain's answers, plus a nudge for a wait that can wake and a monitor out. */
const followMoves = (w: Follow, c: FollowChoice): ReadonlyArray<() => WindowMsg> => {
  const reply = followAnswer(w);
  const due = Arr.filter(w.flights, (f) => f.call._tag === "monitor" || f.call._tag === "wait");
  const f = due[c.aux % Math.max(1, due.length)];
  const nudge = f === undefined ? [] : (reply(f, { id: f.id, dial: f.dial }, c) ?? []);

  return [...moves(w, c, reply), ...nudge, ...nudge];
};

/** Folds a slice 2 walk: slice 1's fold, with the brain beside it, and a saved cut now and then. */
export const follow = (
  list: ReadonlyArray<FollowChoice>,
  each: (e: FollowEvent) => void,
  cuts = false,
): Follow => {
  const [base, cmds0] = fresh();

  const w: Follow = Object.assign(base, {
    rev: 0,
    names: new Map<string, Array<Fact>>(),
    live: new Map<string, string | null>(),
    inbox: [],
    watches: [],
    sessions: new Map<number, { readonly id: string; readonly evicted: boolean }>(),
    monitors: [],
    next: 0,
    cuts: 0,
    exits: new Map<string, ExitReason>(),
  });

  // Two names start live; the third has never started.
  place(w, NAMES[0]);
  place(w, NAMES[1]);
  const save = Schema.fromJsonString(machine.model);

  return walk(
    w,
    cmds0,
    list,
    {
      before: (c) => brainStep(w, c),
      moves: (c) => followMoves(w, c),
      after: ({ prev, next, c }) => {
        if (prev.link._tag !== "online" && next.link._tag === "online") {
          w.sessions.set(next.link.dial, { id: processAt(w.next++), evicted: c.aux % 5 === 0 });
        }

        const was = socketDial(prev);

        if (was !== null && was !== socketDial(next)) {
          const session = w.sessions.get(was);

          for (const watch of Arr.filter(
            w.watches,
            (x) => session !== undefined && !session.evicted && x.session === session.id,
          )) {
            watch.live = false;
          }
        }

        if (!cuts || c.cut % 37 !== 0) {
          return next;
        }

        w.cuts++;
        const [loaded] = machine.init(Schema.decodeSync(save)(Schema.encodeSync(save)(next)), ctx);
        expect(loaded, "a saved Model did not load back as it was, with an empty region").toEqual(
          mounted(next),
        );

        return loaded;
      },
    },
    each,
  );
};

/** The test's own reading of a name's pages: the newest trusted start unless a later exit ended it, the
 *  newest trusted exit, and the last rev read. */
const readName = (entries: ReadonlyArray<unknown>, name: string) => {
  let live: string | null = null;
  let ended: { readonly pid: string; readonly reason: ExitReason } | null = null;
  let after = 0;

  for (const raw of entries) {
    const entry = loose(raw);
    const rev = entry.rev;
    after = Predicate.isNumber(rev) ? Math.max(after, rev) : after;
    const body = loose(entry.body);
    const process = body.process;

    if (!trusted(entry.by) || !Predicate.isString(process)) {
      continue;
    }

    const tag = entry._tag;

    if (tag === "started" || tag === "restarted") {
      const named = body.name;
      live = named === undefined || named === name ? process : live;
    } else if (tag === "exited") {
      const reason = body.reason;
      ended = Schema.is(ExitReason)(reason) ? { pid: process, reason } : ended;
      live = process === live ? null : live;
    }
  }

  return { after, live, ended };
};

/** A letter the window must take as a DOWN, read on `s`, the Model before its page was taken. */
export const takenOn = (s: WindowModel, letter: unknown) => {
  const entry = loose(letter);
  const id = entry.id;
  const m = loose(entry.body).m;

  if (!trusted(entry.by) || !Predicate.isString(id) || !inSignalSpace(id) || !Schema.is(Down)(m)) {
    return null;
  }

  const tile = Option.getOrUndefined(
    Arr.findFirst(s.tiles, (t) => {
      const r: ReachView = t.reach;

      return (
        holds(r) &&
        m.to._tag === "client" &&
        m.to.client === TAB &&
        r.ref === m.ref &&
        r.pid === m.process
      );
    }),
  );

  return tile === undefined ? null : { tile, down: m, rev: Number(entry.rev) };
};

/** Why the window leaves a letter alone, for the laws' counts. */
export const ignoredAs = (s: WindowModel, letter: unknown): string => {
  const entry = loose(letter);
  const id = entry.id;
  const m = loose(entry.body).m;

  return !trusted(entry.by)
    ? "writer"
    : !Predicate.isString(id) || !inSignalSpace(id)
      ? "plain"
      : !Schema.is(Down)(m)
        ? "shape"
        : m.to._tag !== "client" || m.to.client !== TAB
          ? "tab"
          : Arr.some(s.tiles, (t) => {
                const r: ReachView = t.reach;

                return holds(r) && r.pid === m.process;
              })
            ? "stale"
            : "gone";
};

/** The step reads the window's inbox page: its read was the inbox's own call in flight. */
export const inboxPage = (e: Event): ReadonlyArray<unknown> | null => {
  const was = inboxIn(e.prev);

  return e.m._tag === "read_ok" &&
    was._tag === "reading" &&
    was.id === e.m.id &&
    answeredFlight(e.prev, e.m) !== undefined
    ? e.m.value
    : null;
};

/** The step answers a tile's read of its name: the tile, and its page. */
export const tilePage = (e: Event) => {
  const m = e.m;

  const tile =
    m._tag === "read_ok" && answeredFlight(e.prev, m)?.call._tag === "read"
      ? Option.getOrUndefined(
          Arr.findFirst(e.prev.tiles, (t) => t.reach._tag === "resolving" && t.reach.id === m.id),
        )
      : undefined;

  return tile === undefined || m._tag !== "read_ok" ? null : { tile, page: m.value };
};

/** Per tile, every page of its name read since its last read from 0. */
export const pageBook = () => {
  const book = new Map<string, ReadonlyArray<unknown>>();

  return {
    /** The pages so far, this step's page included. */
    read: (tile: string, page: ReadonlyArray<unknown>) => [...(book.get(tile) ?? []), ...page],
    /** Keeps this step's pages and starts over for each tile this step reads from 0. */
    after: (
      e: Event,
      kept: { readonly tile: string; readonly pages: ReadonlyArray<unknown> } | null,
    ) => {
      if (kept !== null) {
        book.set(kept.tile, kept.pages);
      }

      for (const c of writes(e.cmds, "read")) {
        const tile = Option.getOrUndefined(
          Arr.findFirst(e.next.tiles, (t) => `processes/${t.name}` === streamIn(c.call)),
        );

        if (tile !== undefined && c.call["after"] === 0) {
          book.set(tile.id, []);
        }
      }
    },
  };
};

/** What a tile must do with a full page of its name: read the next page after that page's last rev,
 *  and nothing else for that tile, before it decides. */
export const readsOn = (
  e: Event,
  tile: WindowModel["tiles"][number],
  page: ReadonlyArray<unknown>,
) => {
  const last = loose(page.at(-1)).rev;
  const stream = `processes/${tile.name}`;

  const mine = Arr.filter(
    Arr.filter(e.cmds, isWrite),
    (c) => streamIn(c.call) === stream || c.call._tag === "monitor" || c.call._tag === "open",
  );

  expect(
    Arr.map(mine, (c) => [c.call._tag, streamIn(c.call), c.call["after"]]),
    `${tile.name}'s full page`,
  ).toEqual([["read", stream, last]]);
  expect(reachIn(e.next, tile.id)).toMatchObject({ _tag: "resolving", id: mine[0]!.id });
};

/**
 * What a tile must do with the last page of its name, checked against every page it read: monitor
 * and open the live pid, wait on its name after the last rev when it only ended, or be missing.
 */
export const decides = (
  e: Event,
  tile: WindowModel["tiles"][number],
  pages: ReadonlyArray<unknown>,
) => {
  const want = readName(pages, tile.name);
  const now = reachIn(e.next, tile.id);
  const stream = `processes/${tile.name}`;

  const mine = Arr.filter(
    Arr.filter(e.cmds, isWrite),
    (c) => streamIn(c.call) === stream || (want.live !== null && c.call["pid"] === want.live),
  );

  if (want.live !== null) {
    expect(
      Arr.map(mine, (c) => [c.call._tag, c.call["pid"], c.dial]),
      `${tile.name} resolved ${want.live}: monitor, then open, on this dial`,
    ).toEqual([
      ["monitor", want.live, socketDial(e.next)],
      ["open", want.live, socketDial(e.next)],
    ]);
    expect(now, `${tile.name}'s reach after its monitor and open`).toMatchObject({
      _tag: "opening",
      pid: want.live,
      ref: mine[0]!.call["ref"],
      id: mine[1]!.id,
    });

    return "live" as const;
  }

  if (want.ended !== null) {
    expect(
      Arr.map(mine, (c) => [c.call._tag, streamIn(c.call), c.call["after"]]),
      `${tile.name} ended: one wait on its name after the last rev read`,
    ).toEqual([["wait", stream, want.after]]);
    expect(now, `${tile.name}'s reach when it ended`).toMatchObject({
      _tag: "ended",
      pid: want.ended.pid,
      id: mine[0]!.id,
    });
    expect(now.reason, `${tile.name}'s ended reason is its exit's`).toEqual(want.ended.reason);

    return "ended" as const;
  }

  expect(mine, `${tile.name} has no life and wrote a call`).toEqual([]);
  expect(now._tag, `${tile.name} has no life`).toBe("missing");

  return "missing" as const;
};
