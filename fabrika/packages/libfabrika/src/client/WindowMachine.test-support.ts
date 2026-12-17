// P18 slice 1, fabrika/ (ticket 290): the window parent, moved from Tuval into the library with its
// laws. P14 slice 2's laws (ticket 828: L8 connection, L9 records) keep every assertion (P18 L1); P18
// adds L3 (each frame reaches one owner), L6 (a cut Model continues the same), L10 (the wire's
// frame families) and L11 (a closed dial's connect row keeps its code), at the end of this file.
//
// The shape the P14 laws hold `client/WindowMachine.ts` to, from P14's plan (the build may add more):
// - `windowMachineFor({ decode, tile })`: one tea machine factory, whose ctx is `{ tiles: [{id, name}] }`.
//   `decode(pid)` is that pid's own view decoder (it returns the checked view or throws), passed to
//   libfabrika's client machine, which captures it. `tile(name)` is the tile machine of the window
//   registered for that tile, or undefined when it has none: a tea machine whose one Cmd is
//   `press {m}`, which the parent never runs but sends on as a letter. Init is the link's `dialing` on
//   dial 1, every tile `unresolved` with `own` its tile machine's init Model (`{}` without one) and
//   `refusal` null, and one `key {rejected: null}` Cmd.
// - Model `WindowModel`: {tiles: [{id, name, reach, own, refusal}], link, dials, client, serial,
//   flight: [{id, dial, call}], sent, attempts, patches, persist: not_due | due | asked, rejected,
//   trouble}. `reach` is unresolved{} | resolving{id} | opening{pid, id} | open{pid} | missing{}.
//   `refusal` is null or {m, reason}: the tile's last refused letter, until its next press.
// - A brain call is `write {call, id, dial}`, settling when its frame is handed over (A13). `call` is
//   read{stream, after} (ledger.read of `processes/<name>`), open{pid} (view.open), send{pid, letter,
//   n, m, sentAt, seen, traceId?} (process.send) or knock{}. The link's knock may also go out as the
//   link's own `knock` Cmd.
// - Msgs by `_tag`: the link's own (admitted, not_granted, granted, closed, retry, beat, pong,
//   stalled, renew, blocked, ask_again), each passed to the link machine; press{tile, m, via?}; a tile's
//   own Msg tile{id, msg}, stepped through that tile's machine, whose `press` Cmd becomes a press; a view
//   notice view{pid, note}; seen{rev}; resend{dial}; the socket's answers to writes, each naming its
//   write's {id, dial}: read_ok{value: entries, ms}, read_err{error}, open_ok{value: {rev, view}, ms},
//   open_err{error}, send_ok{value: accepted{rev, pos} | refused{reason}, ms}, send_err{error}; and
//   tea's answers to its Cmds, `<cmd>_ok {cmd, value}` and `<cmd>_err {cmd, error}`, for key (value
//   {found: created | reused | replaced}), now (value {letter, sentAt, traceId?}), write, persist
//   (value boolean), record and ping.
// - Cmds: write, now{n}, record{record}, persist{}, key{rejected}, ping, knock. A `record` carries
//   one libfabrika `ClientRecord`; its handler adds the row's id, tab, build and `sentAt` (L10). A
//   refused `reply` row carries `reason`: the answer's reason when it is a word (/^[a-z_]{1,40}$/),
//   else `other`. No input text reaches a row.
//
// The walk starts at the real init and folds the real update. Each step reads the folded model and the
// walk's ledger of what is really waiting (the writes in flight, the Cmds not answered yet, the old
// dials' flights) and picks one move possible there: a socket event legal for the link's state, an
// answer to a current flight, a stale answer to an old one, a timer, a press, a tile's own Msg legal for
// its Model, a view notice built from a list program's real edits and the real `diff`, or a Cmd's
// answer. The tiles are the checklist's tile shape (a draft and a submit that presses `add`), a second
// generated tile machine, and a tile with none. Tuval may not import a program, so the checklist's own
// tile is stepped through its registration in the checklist's laws (L22, L24).
import { applyCell } from "@demlik/tea";
import { Cmd as TeaCmd, Machine } from "@demlik/tea/effect";
import * as Arr from "effect/Array";
import * as Function from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as fc from "fast-check";

import { diff } from "../runtime/Patch.ts";
import { linkTimer } from "../transport/Link.ts";
import { type WindowModel, type WindowMsg, windowMachineFor } from "./WindowMachine.ts";

/** The key of each Msg, Cmd and answer these laws write or expect, made by a schema.
 *  A law hands over only the fields it reads, so a case holds the key alone. */
export const Tag = Schema.TaggedUnion({
  add: {},
  admitted: {},
  ask_again: {},
  bump: {},
  check: {},
  closed: {},
  focus: {},
  frame: {},
  go: {},
  granted: {},
  hello_ok: {},
  key: {},
  key_ok: {},
  knock_ok: {},
  monitor_err: {},
  monitor_ok: {},
  not_granted: {},
  now: {},
  now_ok: {},
  open_err: {},
  open_ok: {},
  other: {},
  pick: {},
  pong: {},
  press: {},
  read_err: {},
  read_ok: {},
  record: {},
  resend: {},
  seen: {},
  send_err: {},
  send_ok: {},
  size: {},
  socket_closed: {},
  socket_opened: {},
  submit: {},
  tile: {},
  typed: {},
  view: {},
  wait_err: {},
  wait_ok: {},
});

const keys = new Map<string, { readonly _tag: string }>();

/** The key of an answer named from its Cmd, such as `${cmd._tag}_ok`. Built once per name: every caller spreads
 *  it into a new object. */
export const keyed = (name: string): { readonly _tag: string } =>
  keys.get(name) ?? keys.set(name, Schema.TaggedStruct(name, {}).make({})).get(name)!;

export const SEED = 119120;

export const opts = { seed: SEED, numRuns: 300 };

export const NAMES = ["checklist:1", "tally:1", "plain:1"] as const;

export const TILES = Arr.map(NAMES, (name, i) => ({ id: `tile_${i + 1}`, name }));

/** A list view, the checklist's own shape cut to what a parent law reads. */
export const ListView = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({ name: Schema.String, state: Schema.Literals(["open", "checked"]) }),
  ),
  left: Schema.Int,
});

export type ListView = typeof ListView.Type;

export const EMPTY: ListView = { items: [], left: 0 };

const press = TeaCmd.make("press", {
  input: Schema.Struct({ m: Schema.Json }),
  ok: Schema.Null,
  err: [],
});

/** The checklist tile's shape: a draft, and a submit that presses `add` with it. */
const draftTile = Machine.make({
  model: Schema.Struct({ draft: Schema.String }),
  msg: Schema.TaggedUnion({ typed: { text: Schema.String }, submit: {} }),
  cmds: [press],
  init: () => [{ draft: "" }, []],
  update: {
    typed: (_s, m) => [{ draft: m.text }, []],
    submit: (s) =>
      s.draft === ""
        ? [s, []]
        : [{ draft: "" }, [press({ m: { ...Tag.cases.add.make({}), name: s.draft } })]],
    press_ok: (s) => [s, []],
    press_err: (s) => [s, []],
  },
});

/** A second tile machine: it counts bumps and presses `check` on the item it counted to. */
const tallyTile = Machine.make({
  model: Schema.Struct({ n: Schema.Int }),
  msg: Schema.TaggedUnion({ bump: {}, go: {} }),
  cmds: [press],
  init: () => [{ n: 0 }, []],
  update: {
    bump: (s) => [{ n: s.n + 1 }, []],
    go: (s) => [{ n: 0 }, [press({ m: { ...Tag.cases.check.make({}), name: `item ${s.n}` } })]],
    press_ok: (s) => [s, []],
    press_err: (s) => [s, []],
  },
});

const TILE_MACHINES: Readonly<Record<string, typeof draftTile | typeof tallyTile>> = {
  "checklist:1": draftTile,
  "tally:1": tallyTile,
};

export const tileFor = (name: string) => TILE_MACHINES[name];

export const machine = windowMachineFor({
  decode: () => Schema.decodeUnknownSync(ListView),
  tile: tileFor,
});

/** The window's tab, as `WindowStart` makes one and passes it in the ctx (P18 slice 2). */
export const TAB = "tab_01m6v5270hf3c8x2q7w9z4k5mn";

export const ctx = { tiles: TILES, tab: TAB };

/** Refusal reasons: the program's words, other words, and free text a reply row must not copy. */
export const REASONS = [
  "taken",
  "missing",
  "bad_msg",
  "too_many",
  "Not A Word!",
  "has space",
  Function.pipe("x", Str.repeat(41)),
] as const;

export const isWord = (reason: string) => /^[a-z_]{1,40}$/.test(reason);

/** What the walk's presses name: items, so a pressed letter's body is the program's Msg. */
const POOL = ["milk", "bread", "eggs"] as const;

/** A typed draft is marked, so a row or an unsent write that copies it shows. */
const DRAFT = "draft~";

export type Cmd = { readonly _tag: string; readonly [key: string]: unknown };

type Call = { readonly _tag: string; readonly [key: string]: unknown };

export type Write = {
  readonly _tag: "write";
  readonly call: Call;
  readonly id: number;
  readonly dial: number;
};

export type Row = { readonly _tag: string; readonly [key: string]: unknown };

export const step = (s: WindowModel, m: WindowMsg): readonly [WindowModel, ReadonlyArray<Cmd>] =>
  applyCell(machine, s, m);

export const isWrite = (c: Cmd): c is Write => c._tag === "write";

/** A saved Model as it mounts: the polite region's burst is empty, and its id is kept (0504). */
export const mounted = (s: WindowModel): WindowModel => ({
  ...s,
  said: { id: s.said.id, messages: [] },
});

// SAFETY: a `record` Cmd's input is `{ record: ClientRecord }`
// (WindowMachine.ts), a tagged union, so its `record` is a Row.
export const recordIn = (c: Cmd): Row | null => (c._tag === "record" ? (c["record"] as Row) : null);

/** The fields of a loose value these laws read: a ledger entry, its body, a letter or a sub's deps. */
const Loose = Schema.Struct({
  _tag: Schema.optionalKey(Schema.Unknown),
  by: Schema.optionalKey(Schema.Unknown),
  id: Schema.optionalKey(Schema.Unknown),
  rev: Schema.optionalKey(Schema.Unknown),
  body: Schema.optionalKey(Schema.Unknown),
  process: Schema.optionalKey(Schema.Unknown),
  name: Schema.optionalKey(Schema.Unknown),
  reason: Schema.optionalKey(Schema.Unknown),
  m: Schema.optionalKey(Schema.Unknown),
  to: Schema.optionalKey(Schema.Unknown),
  msg: Schema.optionalKey(Schema.Unknown),
  type: Schema.optionalKey(Schema.Unknown),
  dial: Schema.optionalKey(Schema.Unknown),
});

/** A loose value decoded once, each field as loose as it came: a value that is not an object, or lacks
 *  a field, reads that field as undefined. */
export const loose = (value: unknown): typeof Loose.Type =>
  Option.getOrElse(Schema.decodeUnknownOption(Loose)(value), () => ({}));

export const socketDial = (s: WindowModel): number | null =>
  s.link._tag === "dialing" || s.link._tag === "waiting_grant" || s.link._tag === "online"
    ? s.link.dial
    : null;

export const linkDial = (s: WindowModel): number | null => ("dial" in s.link ? s.link.dial : null);

/** A list program per pid, so a notice is a real edit's whole or patch, array ops included. */
type Brain = { rev: number; views: Array<ListView> };

export const listEdit = (v: ListView, aux: number, word: string): ListView => {
  const i = v.items.length === 0 ? 0 : aux % v.items.length;

  const items =
    v.items.length === 0 || aux % 3 === 0
      ? [...v.items, { name: word, state: "open" as const }]
      : aux % 3 === 1
        ? Arr.filter(v.items, (_, j) => j !== i)
        : Arr.map(v.items, (it, j) => (j === i ? { ...it, state: "checked" as const } : it));

  return { items, left: Arr.filter(items, (it) => it.state === "open").length };
};

export const choice = fc.record({
  move: fc.nat(),
  pick: fc.nat(),
  aux: fc.nat(),
  ms: fc.integer({ min: 0, max: 20_000 }),
  word: fc.stringMatching(/^[a-z0-9]{6}$/),
});

type Choice = typeof choice extends fc.Arbitrary<infer C> ? C : never;

export const walks = fc.array(choice, { minLength: 1, maxLength: 240, size: "max" });

/** What the walk knows beside the model: what is really waiting, and what it already delivered. */
export type World = {
  s: WindowModel;
  waiting: Array<Cmd>; // tea Cmds handed out and not answered yet
  flights: Array<Write>; // writes the brain has, by id and dial, not answered yet
  old: Array<Write>; // writes of ended dials or already answered: their answers are stale
  brains: Map<string, Brain>; // by pid
  pids: Map<string, string>; // by tile name: the live process the brain has for it
  dials: number;
  from: Map<number, string>; // by Client slot: the tile whose press made that letter
  typed: Set<string>; // every draft text typed into a tile
  submitted: Set<string>; // the drafts a submit pressed as a letter
};

export type Event = {
  readonly prev: WindowModel;
  readonly m: WindowMsg;
  readonly next: WindowModel;
  readonly cmds: ReadonlyArray<Cmd>;
  readonly world: World;
};

const brainFor = (w: World, pid: string): Brain => {
  const b = w.brains.get(pid) ?? { rev: 0, views: [EMPTY] };
  w.brains.set(pid, b);

  return b;
};

const OUTCOMES = ["accepted", "refused"] as const;

/**
 * A Msg of slice 2's, as the door's answer frames become them: `wait_ok {value: {rev}, ms}`,
 * `wait_err {error}`, `monitor_ok {value: null, ms}` and `monitor_err {error}`, each on its write's
 * `{id, dial}`. Built by the walk from what is waiting, then handed to the real update.
 */
// SAFETY: the walk passes only the slice-2 answer cases this doc names, each with its
// write's id and dial, the fields Own declares for that case (WindowMachine.ts).
export const answerMsg = (m: {
  readonly _tag: string;
  readonly [key: string]: unknown;
}): WindowMsg => m as WindowMsg;

/** A walk's own answers to a flight, in place of the slice 1 brain's; none leaves them to it. */
export type Answer = (
  f: Write,
  on: { readonly id: number; readonly dial: number },
  c: Choice,
) => ReadonlyArray<() => WindowMsg> | undefined;

/** Every move the world allows now, made only when picked. */
export const moves = (w: World, c: Choice, reply?: Answer): ReadonlyArray<() => WindowMsg> => {
  const s = w.s;
  const out: Array<() => WindowMsg> = [];
  const dial = socketDial(s);
  const timer = linkTimer(s.link);
  const fingerprint = `SHA256:${c.word}`;

  if (timer !== null) {
    out.push(() => timer.msg);
  }

  if (s.link._tag === "dialing") {
    const d = s.link.dial;
    out.push(
      () => ({ ...Tag.cases.admitted.make({}), dial: d, ping: 30_000, ms: c.ms }),
      () => ({
        ...Tag.cases.not_granted.make({}),
        dial: d,
        fingerprint,
        code: Function.pipe(c.word, Str.slice(0, 4)),
        until: c.ms,
        ms: c.ms,
      }),
    );

    // Favor admission enough to finish several letters before a generated drop.
    for (let n = 0; n < 8; n++) {
      out.push(() => ({ ...Tag.cases.admitted.make({}), dial: d, ping: 30_000, ms: c.ms }));
    }
  }

  if (s.link._tag === "waiting_grant") {
    const d = s.link.dial;
    out.push(() => ({ ...Tag.cases.granted.make({}), dial: d }));
  }

  if (s.link._tag === "online") {
    const d = s.link.dial;
    out.push(() => ({ ...Tag.cases.pong.make({}), dial: d }));
  }

  if (dial !== null) {
    out.push(() => ({
      ...Tag.cases.closed.make({}),
      dial,
      code: c.aux % 3 === 0 ? 4003 : 1006,
      fingerprint,
      ms: c.ms,
    }));
  }

  if (s.link._tag === "removed") {
    out.push(() => ({ ...Tag.cases.ask_again.make({}), dial: w.dials + 1 }));
  }

  // A press on a tile, open or not: only an open tile's press may become a letter.
  const tile = s.tiles[c.pick % s.tiles.length]!;
  out.push(() => ({
    ...Tag.cases.press.make({}),
    tile: tile.id,
    m: { ...keyed(["check", "uncheck", "remove"][c.aux % 3]!), name: POOL[c.ms % POOL.length]! },
  }));
  const openedTiles = Arr.filter(s.tiles, (t) => t.reach._tag === "open");

  if (openedTiles.length > 0) {
    const opened = openedTiles[c.pick % openedTiles.length]!;
    out.push(() => ({
      ...Tag.cases.press.make({}),
      tile: opened.id,
      m: { ...Tag.cases.add.make({}), name: c.word },
    }));
  }

  const refusedTiles = Arr.filter(openedTiles, (t) => t.refusal !== null);

  if (refusedTiles.length > 0) {
    const refused = refusedTiles[c.pick % refusedTiles.length]!;
    out.push(() => ({
      ...Tag.cases.press.make({}),
      tile: refused.id,
      m: { ...Tag.cases.add.make({}), name: c.word },
    }));
  }

  // A tile's own Msg, legal for its machine's Model now.
  const own = Arr.filter(s.tiles, (t) => tileFor(t.name) !== undefined);

  if (own.length > 0) {
    const t = own[c.aux % own.length]!;

    if (t.name === "checklist:1") {
      const draft = c.ms % 5 === 0 ? "" : `${DRAFT}${c.word}`;
      out.push(
        () => {
          w.typed.add(draft);

          return {
            ...Tag.cases.tile.make({}),
            id: t.id,
            msg: { ...Tag.cases.typed.make({}), text: draft },
          };
        },
        () => ({ ...Tag.cases.tile.make({}), id: t.id, msg: Tag.cases.submit.make({}) }),
      );
    } else {
      out.push(
        () => ({ ...Tag.cases.tile.make({}), id: t.id, msg: Tag.cases.bump.make({}) }),
        () => ({ ...Tag.cases.tile.make({}), id: t.id, msg: Tag.cases.go.make({}) }),
      );
    }
  }

  out.push(() => ({ ...Tag.cases.seen.make({}), rev: c.ms % 50 }));

  if (dial !== null) {
    out.push(() => ({ ...Tag.cases.resend.make({}), dial }));
  }

  // A view notice for an open tile's pid: its program steps (a patch) or is shown whole; or an old one.
  const open = Arr.flatMap(s.tiles, (t) =>
    t.reach._tag === "open" || t.reach._tag === "opening" ? [t.reach.pid] : [],
  );

  if (open.length > 0) {
    const pid = open[c.pick % open.length]!;
    out.push(() => {
      const b = brainFor(w, pid);
      const before = b.views[b.rev]!;
      const after = listEdit(before, c.aux, POOL[c.ms % POOL.length]!);
      b.views.push(after);
      b.rev += 1;

      return {
        ...Tag.cases.view.make({}),
        pid,
        note: { type: "patch", base: b.rev - 1, rev: b.rev, patch: diff(before, after) },
      };
    });
    out.push(() => {
      const b = brainFor(w, pid);

      return {
        ...Tag.cases.view.make({}),
        pid,
        note: { type: "whole", rev: b.rev, view: b.views[b.rev] },
      };
    });
    out.push(() => ({
      ...Tag.cases.view.make({}),
      pid,
      note: { type: "whole", rev: 1, view: { items: "bad", left: 0 } },
    }));
  }

  // Answers to the writes the brain has, on their own id and dial.
  if (w.flights.length > 0) {
    const unsettled = Arr.filter(w.flights, (f) =>
      Arr.some(s.flight, (live) => live.id === f.id && live.dial === f.dial),
    );

    const letters = Arr.filter(unsettled, (f) => f.call._tag === "send");
    const available = c.aux % 4 !== 0 && letters.length > 0 ? letters : w.flights;
    const f = available[c.pick % available.length]!;
    const on = { id: f.id, dial: f.dial };
    const own = reply?.(f, on, c);

    if (own !== undefined) {
      out.push(...own);
    } else if (f.call._tag === "read") {
      const name = Function.pipe(String(f.call["stream"]), Str.replace(/^processes\//, ""));
      out.push(() => {
        const live = c.aux % 4 === 0 ? null : (w.pids.get(name) ?? `process_${name}_${c.word}`);

        const entries =
          live === null
            ? []
            : [
                {
                  _tag: "started",
                  by: "brain",
                  body: { process: live, name },
                  rev: 1,
                  arrivedAt: "t",
                },
              ];

        if (live !== null) {
          w.pids.set(name, live);
        }

        return { ...Tag.cases.read_ok.make({}), ...on, value: entries, ms: c.ms };
      });
      out.push(() => ({ ...Tag.cases.read_err.make({}), ...on, error: { _tag: "unreachable" } }));
    } else if (f.call._tag === "open") {
      const pid = String(f.call["pid"]);
      out.push(() => {
        const b = brainFor(w, pid);

        return {
          ...Tag.cases.open_ok.make({}),
          ...on,
          value: { rev: b.rev, view: b.views[b.rev]! },
          ms: c.ms,
        };
      });
      out.push(() => ({ ...Tag.cases.open_err.make({}), ...on, error: { _tag: "unknown" } }));
    } else if (f.call._tag === "send") {
      out.push(() => ({
        ...Tag.cases.send_ok.make({}),
        ...on,
        value:
          OUTCOMES[c.aux % 2] === "accepted"
            ? { _tag: "accepted", rev: c.ms, pos: c.aux }
            : { _tag: "refused", reason: REASONS[c.ms % REASONS.length]! },
        ms: c.ms,
      }));
      out.push(() => ({
        ...Tag.cases.send_err.make({}),
        ...on,
        error: { _tag: c.aux % 2 === 0 ? "unreachable" : "unknown" },
      }));
    } else if (f.call._tag === "wait") {
      // P18 slice 2: the door's ledger.wait answers the rev it woke at, or an error.
      out.push(() =>
        answerMsg({ ...Tag.cases.wait_ok.make({}), ...on, value: { rev: c.ms }, ms: c.ms }),
      );
      out.push(() =>
        answerMsg({
          ...Tag.cases.wait_err.make({}),
          ...on,
          error: { _tag: c.aux % 2 === 0 ? "unreachable" : "unknown" },
        }),
      );
    } else if (f.call._tag === "monitor") {
      // P18 slice 2: the door's process.monitor answers null, or refuses.
      out.push(() => answerMsg({ ...Tag.cases.monitor_ok.make({}), ...on, value: null, ms: c.ms }));
      out.push(() =>
        answerMsg({ ...Tag.cases.monitor_err.make({}), ...on, error: { _tag: "unknown" } }),
      );
    }
  }

  // A stale answer: to a write of an ended dial, or one already answered.
  if (w.old.length > 0) {
    const f = w.old[c.pick % w.old.length]!;
    const on = { id: f.id, dial: f.dial };
    out.push(() =>
      Match.value(f.call).pipe(
        Match.tag("open", (): WindowMsg => ({
          ...Tag.cases.open_ok.make({}),
          ...on,
          value: { rev: 0, view: EMPTY },
          ms: c.ms,
        })),
        Match.tag("send", (): WindowMsg => ({
          ...Tag.cases.send_ok.make({}),
          ...on,
          value: { _tag: "accepted", rev: 1, pos: 1 },
          ms: c.ms,
        })),
        Match.tag("wait", (): WindowMsg =>
          answerMsg({ ...Tag.cases.wait_ok.make({}), ...on, value: { rev: c.ms }, ms: c.ms }),
        ),
        Match.tag("monitor", (): WindowMsg =>
          answerMsg({ ...Tag.cases.monitor_ok.make({}), ...on, value: null, ms: c.ms }),
        ),
        Match.orElse((): WindowMsg => ({
          ...Tag.cases.read_ok.make({}),
          ...on,
          value: [],
          ms: c.ms,
        })),
      ),
    );
    const current = w.flights[c.aux % Math.max(1, w.flights.length)];
    const oldDial = Option.getOrUndefined(
      Arr.findFirst(w.old, (old) => old.dial !== current?.dial),
    )?.dial;

    if (current !== undefined && oldDial !== undefined) {
      // A current id on an ended dial must not match. Ids alone are insufficient.
      out.push(() =>
        Match.value(current.call).pipe(
          Match.tag("open", (): WindowMsg => ({
            ...Tag.cases.open_ok.make({}),
            id: current.id,
            dial: oldDial,
            value: { rev: 0, view: EMPTY },
            ms: c.ms,
          })),
          Match.tag("send", (): WindowMsg => ({
            ...Tag.cases.send_ok.make({}),
            id: current.id,
            dial: oldDial,
            value: { _tag: "accepted", rev: 1, pos: 1 },
            ms: c.ms,
          })),
          Match.orElse((): WindowMsg => ({
            ...Tag.cases.read_ok.make({}),
            id: current.id,
            dial: oldDial,
            value: [],
            ms: c.ms,
          })),
        ),
      );
    }
  }

  // tea's answers to the Cmds handed out and not answered yet.
  if (w.waiting.length > 0) {
    const due = Arr.filter(w.waiting, (cmd) => ["key", "now", "persist"].includes(cmd._tag));
    const available = c.aux % 4 !== 0 && due.length > 0 ? due : w.waiting;
    const cmd = available[c.pick % available.length]!;
    const ok = c.aux % 5 !== 0;

    // SAFETY: `cmd` is a Cmd the window handed out and tea has not answered; every Cmd type `t` the window
    // makes has a `t_ok` Msg with `cmd` and `value` and a `t_err` Msg with `cmd` and `error`.
    const answer = (value: unknown, error: unknown) => (): WindowMsg =>
      (ok
        ? { ...keyed(`${cmd._tag}_ok`), cmd, value }
        : { ...keyed(`${cmd._tag}_err`), cmd, error }) as WindowMsg;

    if (cmd._tag === "key") {
      out.push(
        answer(
          {
            found: cmd["rejected"] === null ? (c.aux % 2 === 0 ? "created" : "reused") : "replaced",
            fingerprint: `SHA256:${c.word}`,
          },
          { _tag: "ClientKeyError", op: "open", error: "QuotaExceededError" },
        ),
      );
    } else if (cmd._tag === "now") {
      out.push(
        answer(
          {
            letter: `letter_${c.word}_${c.ms}`,
            sentAt: `2026-11-11T00:00:00.${Function.pipe(String(c.ms % 1000), Str.padStart(3, "0"))}Z`,
          },
          { _tag: "clock" },
        ),
      );
    } else if (cmd._tag === "write") {
      out.push(answer(null, { _tag: "unreachable" }));
    } else if (cmd._tag === "persist") {
      out.push(answer(c.aux % 2 === 0, { _tag: "unsupported" }));
    } else {
      out.push(answer(null, { _tag: "failed" }));
    }
  }

  return out;
};

/** A fresh walk's world at the real init, and the init's Cmds. */
export const fresh = (): readonly [World, ReadonlyArray<Cmd>] => {
  const [s0, cmds0] = machine.init(null, ctx);

  return [
    {
      s: s0,
      waiting: [],
      flights: [],
      old: [],
      brains: new Map(),
      pids: new Map(),
      dials: 1,
      from: new Map(),
      typed: new Set(),
      submitted: new Set(),
    },
    cmds0,
  ];
};

/** Folds a walk, keeping the world beside the model, and hands each step to `each`. */
export const fold = (list: ReadonlyArray<Choice>, each: (e: Event) => void): World => {
  const [w, cmds0] = fresh();

  return walk(w, cmds0, list, { moves: (c) => moves(w, c) }, each);
};

/**
 * What a walk adds to slice 1's fold: its own moves, what its world does before each step, and
 * what it does after the model stepped.
 */
type Walker<C extends Choice> = {
  readonly moves: (c: C) => ReadonlyArray<() => WindowMsg>;
  readonly before?: (c: C) => void;
  readonly after?: (e: {
    readonly prev: WindowModel;
    readonly next: WindowModel;
    readonly c: C;
  }) => WindowModel;
};

export const walk = <W extends World, C extends Choice>(
  w: W,
  cmds0: ReadonlyArray<Cmd>,
  list: ReadonlyArray<C>,
  walker: Walker<C>,
  each: (e: Event & { readonly world: W }) => void,
): W => {
  const s0 = w.s;

  const handOut = (cmds: ReadonlyArray<Cmd>) => {
    for (const cmd of cmds) {
      if (["key", "now", "write", "persist", "record"].includes(cmd._tag)) {
        w.waiting.push(cmd);
      }

      if (isWrite(cmd)) {
        w.flights.push(cmd);
      }
    }
  };

  handOut(cmds0);
  each({ prev: s0, m: { ...Tag.cases.seen.make({}), rev: 0 }, next: s0, cmds: cmds0, world: w });

  for (const c of list) {
    walker.before?.(c);
    const options = walker.moves(c);
    const m = options[c.move % options.length]!();
    const prev = w.s;
    const [stepped, cmds] = step(prev, m);
    const next = walker.after?.({ prev, next: stepped, c }) ?? stepped;
    // The world after the step: an answered Cmd waits no more; a socket answer ends its flight.
    w.waiting = Arr.filter(w.waiting, (cmd) => !("cmd" in m) || m.cmd !== cmd);

    if (m._tag === "write_err") {
      // A frame that could not be handed over never reached the brain.
      const lost = Option.getOrUndefined(
        Arr.findFirst(w.flights, (f) => f.id === m.cmd.id && f.dial === m.cmd.dial),
      );
      w.flights = Arr.filter(w.flights, (f) => f !== lost);
      w.old.push(...(lost === undefined ? [] : [lost]));
    }

    if ("id" in m && Predicate.isNumber(m.id) && "dial" in m) {
      const answer = m;

      const answered = Option.getOrUndefined(
        Arr.findFirst(w.flights, (f) => f.id === answer.id && f.dial === answer.dial),
      );

      if (answered !== undefined) {
        w.flights = Arr.filter(w.flights, (f) => f !== answered);
        w.old.push(answered);
      }
    }

    // A dial whose socket ended takes its flights with it: their answers can only be stale now.
    const open = socketDial(next);
    w.old.push(...Arr.filter(w.flights, (f) => f.dial !== open));
    w.flights = Arr.filter(w.flights, (f) => f.dial === open);
    handOut(cmds);
    w.dials = Math.max(w.dials, linkDial(next) ?? 0, next.dials);

    // A new letter is from the tile that pressed it, by a button or through its own machine's press.
    for (const p of Arr.filter(next.client.pending, (p) => p.n >= prev.client.written)) {
      w.from.set(
        p.n,
        Match.value(m).pipe(
          Match.discriminator("_tag")("press", (press) => press.tile),
          Match.discriminator("_tag")("tile", (tile) => tile.id),
          Match.orElse(() => "?"),
        ),
      );

      if (m._tag === "tile") {
        const sent = loose(p.m).name;
        w.submitted.add(Predicate.isString(sent) ? sent : "");
      }
    }

    w.s = next;
    each({ prev, m, next, cmds, world: w });
  }

  return w;
};

export const writes = (cmds: ReadonlyArray<Cmd>, tag: string) =>
  Arr.filter(Arr.filter(cmds, isWrite), (c) => c.call._tag === tag);

/** The door's frame for one JSON-RPC answer or notice, as text. */
export const rpc = (body: object) => JSON.stringify({ jsonrpc: "2.0", ...body });

export const ADMITTED = {
  version: 1,
  ping: 5_000,
  identity: { key: "SHA256:k", person: "person_x", as: "window" },
};

export const NOT_GRANTED = { code: -32000, message: "no", data: { reason: "not_granted" } };

/** The model's handshake: its state, its dial and its live request id. */
export const handshakeIn = (
  s: WindowModel,
): { readonly _tag: string; readonly dial?: number; readonly id?: string } => s.handshake;
