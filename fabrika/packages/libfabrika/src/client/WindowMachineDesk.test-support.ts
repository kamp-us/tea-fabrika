// The desk worlds of WindowMachine.desk.laws.test.ts: Desk S2a's tezgah walk, S3's focus walk and S4's fold readers.
import { applyCell } from "@demlik/tea";
import * as Arr from "effect/Array";
import * as Function from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as SchemaAST from "effect/SchemaAST";
import * as Str from "effect/String";
import * as fc from "fast-check";

import type { Binding } from "../runtime/Program.ts";
import * as Layout from "../tezgah/Layout.ts";
import { type TezgahView, type Tile, type TileId, Workspace } from "../tezgah/Workspace.ts";
import { linkTimer } from "../transport/Link.ts";
import * as Keys from "./Keys.ts";
import { optimisticState } from "./Tezgah.ts";
import {
  type Cmd,
  EMPTY,
  isWrite,
  keyed,
  ListView,
  loose,
  rpc,
  TAB,
  Tag,
  tileFor,
  type Write,
} from "./WindowMachine.test-support.ts";
import { type WindowModel, type WindowMsg, windowMachineFor } from "./WindowMachine.ts";
import { EXITS } from "./WindowMachineFollow.test-support.ts";

// Desk S2a, fabrika/ (the desk program fabrika/tezgah, ticket named by its title): law L10 of the
// approved plan. Written before the window has a desk. The shape it holds `WindowMachine.ts` to,
// from the plan (the build may add more):
// - The ctx may carry `tezgah: {workspace}` (never `desk`). A window started with it shows no tile of
//   `ctx.tiles`: once its hello is admitted, it reads `processes/tezgah:<person>`, the person from
//   the door's admission (`Handshake`'s `admitted` keeps it), opens that pid's view and decodes it
//   as `TezgahView` itself, never through `checks.decode`. Its tiles are then the tiles of its
//   workspace in tezgah's latest view, each named by the process it shows (`shows`): a view change
//   adds and removes tiles, and a tile that is new while online has its `processes/<shows>` read
//   written in that same step, and its pid opened once the read answers.
// - With no desk, the given tiles stay, and the window never reads a tezgah stream.
// The walk goes online through the real hello exchange, then each step reads the folded model and
// the walk's brain and picks one move possible there: an answer to a written call really in flight,
// an answer to a Cmd really waiting, or an edit of tezgah's workspaces, sent as a view notice once
// the window has opened tezgah's view. The brain's views are real `TezgahView` wire values: tile
// and workspace ids are canonical TypeIDs, and every layout's parts sum to 100.
const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

const typeId = (prefix: string, n: number): string => {
  let uuid = (BigInt(n) << 80n) | (7n << 76n) | (2n << 62n);
  let suffix = "";

  for (let i = 0; i < 26; i++) {
    suffix = ID_ALPHABET[Number(uuid & 31n)] + suffix;
    uuid >>= 5n;
  }

  return `${prefix}_${suffix}`;
};

/** The tiles a start is given, named by processes tezgah never shows, so a read of one of their
 *  streams can only come from the given list, never from tezgah's view. */
export const GIVEN = Arr.map(["given:1", "given:2", "given:3"], (name, i) => ({
  id: `given_${i + 1}`,
  name,
}));

export const DESK_PERSON = typeId("person", 41);

export const TEZGAH_PID = "process_of_tezgah";

const DESK_ADMITTED = {
  version: 1,
  ping: 5_000,
  identity: { key: "SHA256:k", person: DESK_PERSON, as: "window" },
};

export const deskWindow = windowMachineFor({
  decode: () => Schema.decodeUnknownSync(ListView),
  tile: tileFor,
});

/** tezgah's workspaces as the brain holds them: each workspace's tiles in reading order, by number. */
type Desk = {
  rev: number;
  spaces: Map<number, Array<string>>;
  shows: Map<string, string>;
  next: number;
};

/** The brain's view as the wire carries it: each workspace one row, its percents summing to 100. */
const deskView = (d: Desk) => ({
  workspaces: Arr.map([...d.spaces], ([n, tiles]) => {
    const base = Math.floor(100 / tiles.length);

    return {
      id: typeId("workspace", n),
      n,
      layout:
        tiles.length === 1
          ? tiles[0]
          : {
              dir: "row",
              parts: Arr.map(tiles, (inner, i) => ({
                percent: i === 0 ? 100 - base * (tiles.length - 1) : base,
                inner,
              })),
            },
      focus: tiles[0],
      recent: [tiles[0]],
    };
  }),
  tiles: Arr.map([...d.spaces.values()].flat(), (id, i) => ({
    id,
    n: i + 1,
    shows: d.shows.get(id),
    program: "fabrika/checklist",
    child: i > 0,
    keep: "failed",
    cursor: null,
  })),
});

const DeskPickTag = Schema.TaggedStruct("pick", {});

export const DeskPick = fc
  .record({
    move: fc.nat(),
    pick: fc.nat(),
    ms: fc.integer({ min: 0, max: 5_000 }),
  })
  .map((fields) => ({ ...DeskPickTag.make({}), ...fields }));

export type DeskPick = typeof DeskPick extends fc.Arbitrary<infer A> ? A : never;

type DeskWorld = {
  s: WindowModel;
  waiting: Array<Cmd>;
  desk: Desk;
  /** The workspace-1 tiles of the last view the window was sent, or null before any. */
  shown: ReadonlyArray<{ readonly id: string; readonly name: string }> | null;
  subscribed: boolean;
  /** Whether the brain has started this person's tezgah: the boot starts only the founder's, so for
   *  any other person a read of `processes/tezgah:<person>` finds no process until something starts it
   *  (plan amendment 11, point 2). */
  up: boolean;
};

export type DeskEvent = {
  readonly prev: WindowModel;
  readonly m: WindowMsg;
  readonly next: WindowModel;
  readonly cmds: ReadonlyArray<Cmd>;
  readonly w: DeskWorld;
};

export const deskTiles = (d: Desk) =>
  Arr.map(d.spaces.get(1) ?? [], (id) => ({ id, name: d.shows.get(id) ?? "" }));

/** Steps the desk window and keeps every Cmd it hands out until it is answered. */
export const deskStep = (
  w: DeskWorld,
  m: WindowMsg,
  machine: typeof deskWindow,
  each: (e: DeskEvent) => void,
) => {
  const prev = w.s;
  // SAFETY: `machine` is a desk window, whose model is WindowModel and whose Cmds each have a `type`.
  const [next, cmds] = applyCell(machine, prev, m) as readonly [WindowModel, ReadonlyArray<Cmd>];
  w.waiting = [...Arr.filter(w.waiting, (cmd) => !("cmd" in m) || m.cmd !== cmd), ...cmds];
  w.s = next;
  each({ prev, m, next, cmds, w });
};

/** The hello exchange on dial 1, as the door runs it: a challenge, a hello, the admission. */
export const goOnline = (
  w: DeskWorld,
  machine: typeof deskWindow,
  each: (e: DeskEvent) => void,
  dial = 1,
) => {
  const key = Option.getOrUndefined(Arr.findFirst(w.waiting, (c) => c._tag === "key"));

  if (key !== undefined) {
    deskStep(
      w,
      // SAFETY: `key` is the key Cmd the boot handed out, and `{found, fingerprint}` is the key Cmd's ok value.
      {
        ...Tag.cases.key_ok.make({}),
        cmd: key,
        value: { found: "created", fingerprint: "SHA256:k" },
      } as WindowMsg,
      machine,
      each,
    );
  }

  // SAFETY: the socket_opened case of Own is exactly `{type, dial, at}`, the fields this builds.
  deskStep(w, { ...Tag.cases.socket_opened.make({}), dial, at: 0 } as WindowMsg, machine, each);
  deskStep(
    w,
    // SAFETY: the frame case of Own is `{type, dial, text, at, ms?}`, and this builds it without `ms`.
    {
      ...Tag.cases.frame.make({}),
      dial,
      text: rpc({ method: "challenge", params: { nonce: `n0nce${dial}` } }),
      at: 1,
    } as WindowMsg,
    machine,
    each,
  );
  const hello = Option.getOrUndefined(
    Arr.findFirst(w.waiting, (c) => c._tag === "hello" && c["dial"] === dial),
  );

  if (hello !== undefined) {
    // SAFETY: `hello` is the hello Cmd the window handed out, whose ok value is null.
    deskStep(
      w,
      { ...Tag.cases.hello_ok.make({}), cmd: hello, value: null } as WindowMsg,
      machine,
      each,
    );
    deskStep(
      w,
      // SAFETY: the frame case of Own is `{type, dial, text, at, ms?}`, and this builds it without `ms`.
      {
        ...Tag.cases.frame.make({}),
        dial,
        text: rpc({ id: hello["id"], result: DESK_ADMITTED }),
        at: 2,
      } as WindowMsg,
      machine,
      each,
    );
  }
};

/** Every move the desk world allows now. */
const deskMoves = (w: DeskWorld, c: DeskPick): ReadonlyArray<() => WindowMsg | null> => {
  const s = w.s;
  const out: Array<() => WindowMsg | null> = [];
  const d = w.desk;

  const notice = (): WindowMsg | null => {
    d.rev++;

    if (!w.subscribed) {
      return null;
    }

    w.shown = deskTiles(d);

    // SAFETY: the view case of Own is `{type, pid, note}` with any note, and this note is tezgah's whole view.
    return {
      ...Tag.cases.view.make({}),
      pid: TEZGAH_PID,
      note: { pid: TEZGAH_PID, type: "whole", rev: d.rev, view: deskView(d) },
    } as WindowMsg;
  };

  for (const f of s.flight) {
    const on = { id: f.id, dial: f.dial };
    out.push(() => {
      if (f.call._tag === "read") {
        const name = Function.pipe(f.call.stream, Str.replace(/^processes\//, ""));
        const process = Function.pipe(name, Str.startsWith("tezgah:"))
          ? TEZGAH_PID
          : `process_of_${name}`;
        // A stream no process was ever started on reads as the brain sends it: no entries.
        const none = Function.pipe(name, Str.startsWith("tezgah:")) && !w.up;

        // SAFETY: this flight is a read, and read_ok is its write's id and dial, an array of entries and ms.
        return {
          ...Tag.cases.read_ok.make({}),
          ...on,
          value: none ? [] : [{ _tag: "started", by: "brain", body: { process, name }, rev: 1 }],
          ms: c.ms,
        } as WindowMsg;
      }

      if (f.call._tag === "open") {
        if (f.call.pid === TEZGAH_PID) {
          w.subscribed = true;
          w.shown = deskTiles(d);

          // SAFETY: this flight is an open of tezgah's pid, and open_ok's value is `{rev, view}` with a JSON view.
          return {
            ...Tag.cases.open_ok.make({}),
            ...on,
            value: { rev: d.rev, view: deskView(d) },
            ms: c.ms,
          } as WindowMsg;
        }

        // SAFETY: this flight is an open, and open_ok's value is `{rev, view}` with a JSON view.
        return {
          ...Tag.cases.open_ok.make({}),
          ...on,
          value: { rev: 0, view: EMPTY },
          ms: c.ms,
        } as WindowMsg;
      }

      if (f.call._tag === "send") {
        // SAFETY: this flight is a send, and an accepted Sent is `{_tag, rev, pos}`.
        return {
          ...Tag.cases.send_ok.make({}),
          ...on,
          value: { _tag: "accepted", rev: c.ms, pos: c.pick },
          ms: c.ms,
        } as WindowMsg;
      }

      // SAFETY: knock_ok is its write's id and dial, a null value and ms, the fields this builds.
      return { ...Tag.cases.knock_ok.make({}), ...on, value: null, ms: c.ms } as WindowMsg;
    });
  }

  for (const cmd of Arr.filter(w.waiting, (x) =>
    ["now", "record", "persist", "write", "ping"].includes(x._tag),
  )) {
    out.push(
      // SAFETY: `cmd` is a waiting now, record, persist, write or ping Cmd, and each has a `<type>_ok` Msg of
      // `cmd` and `value`: `{letter, sentAt}` for now, a boolean for persist, null for the rest.
      () =>
        ({
          ...keyed(`${cmd._tag}_ok`),
          cmd,
          value: Match.value(cmd._tag).pipe(
            Match.when("now", () => ({
              letter: `letter_${c.pick}`,
              sentAt: "2026-11-14T00:00:00.000Z",
            })),
            Match.when("persist", () => true),
            Match.orElse(() => null),
          ),
        }) as WindowMsg,
    );
  }

  // The socket drops while online: the brain sends nothing more to it, and the Link retries.
  if (s.link._tag === "online") {
    const dial = s.link.dial;
    out.push(() => {
      w.subscribed = false;

      // SAFETY: the socket_closed case of Own is exactly `{_tag, dial, code, at}`, the fields this builds.
      return { ...Tag.cases.socket_closed.make({}), dial, code: 1006, at: 3 } as WindowMsg;
    });
  }

  const timer = linkTimer(s.link);

  if (timer !== null && s.link._tag === "retrying") {
    out.push(
      () => timer.msg,
      () => timer.msg,
      () => timer.msg,
    );
  }

  // The brain starts this person's tezgah, which tells the window nothing on its own.
  if (!w.up) {
    out.push(() => {
      w.up = true;

      return null;
    });
  }

  // tezgah's edits: a tile joins or leaves workspace 1, or workspace 2, which this window never shows.
  for (const n of [1, 1, 2]) {
    out.push(() => {
      const tiles = d.spaces.get(n) ?? [];
      const id = typeId("tile", 100 + d.next++);
      d.spaces.set(n, [
        ...tiles.slice(0, (c.pick % (tiles.length + 1)) | 0),
        id,
        ...tiles.slice(c.pick % (tiles.length + 1)),
      ]);
      d.shows.set(id, `checklist:t${d.next}`);

      return notice();
    });
    out.push(() => {
      const tiles = d.spaces.get(n) ?? [];

      if (tiles.length < 2) {
        return null;
      }

      d.spaces.set(
        n,
        Arr.filter(tiles, (_, i) => i !== c.pick % tiles.length),
      );

      return notice();
    });
  }

  return out;
};

export const deskFold = (
  picks: ReadonlyArray<DeskPick>,
  machine: typeof deskWindow,
  withDesk: boolean,
  each: (e: DeskEvent) => void,
  up = true,
) => {
  const desk: Desk = {
    rev: 1,
    spaces: new Map([[1, [typeId("tile", 1)]]]),
    shows: new Map([[typeId("tile", 1), "checklist:1"]]),
    next: 2,
  };

  const ctx = withDesk
    ? { tiles: GIVEN, tab: TAB, tezgah: { workspace: 1 } }
    : { tiles: GIVEN, tab: TAB };
  // SAFETY: both shapes are the window's WindowCtx (its tiles, its tab, and with a
  // desk tezgah's workspace), a type WindowMachine.ts does not export.
  const [s0, cmds0] = machine.init(null, ctx as never);
  const w: DeskWorld = { s: s0, waiting: [...cmds0], desk, shown: null, subscribed: false, up };
  // SAFETY: the seen case of Own is exactly `{type, rev}`, the fields this builds.
  each({
    prev: s0,
    m: { ...Tag.cases.seen.make({}), rev: 0 } as WindowMsg,
    next: s0,
    cmds: cmds0,
    w,
  });
  goOnline(w, machine, each);
  const dialed = new Set([1]);

  for (const c of picks) {
    if (w.s.link._tag === "dialing" && !dialed.has(w.s.link.dial)) {
      dialed.add(w.s.link.dial);
      goOnline(w, machine, each, w.s.link.dial);
      continue;
    }

    const options = deskMoves(w, c);
    const m = options[c.move % options.length]!();

    if (m !== null) {
      deskStep(w, m, machine, each);
    }
  }

  return w;
};

export const reads = (cmds: ReadonlyArray<Cmd>) =>
  Arr.flatMap(Arr.filter(cmds, isWrite), (c: Write) =>
    c.call._tag === "read" ? [String(c.call["stream"])] : [],
  );

// Desk S3, fabrika/: the window's focus moves walked through the link's life, L26's window half and the
// lean's offline rule. Written before a window moves focus; `client/Tezgah.laws.test.ts` holds L23 to
// L25 and L29 on two windows. The shape it holds `WindowMachine.ts` to, from the plan's "The lead's
// lean" (the build may add more):
// - A focus key is resolved on the window's own drawn state (`optimisticState` of its tezgah child),
//   never on tezgah's: `focus_next` and `focus_previous` follow reading order and wrap, `focus_last`
//   goes to the drawn `recent[1]`, and a direction goes to `Layout.neighbor` of the drawn layout. A
//   key that finds no other tile changes nothing. The move is drawn on the step that reads the key,
//   online or not, and the page's `{_tag: "focus", tile, cursor}` on another tile is a move too.
// - An offline window keeps its pending mutations, and each move's letter reaches tezgah once the
//   link is back, as every letter on the press path does (the lean, 70%).
// The walk goes online through the real hello exchange, and each step picks one move possible in the
// state it folded: a focus key or a click, an answer to a call in flight or a Cmd waiting, a socket
// drop while online, the link's timer, or a view tezgah sent. The fake tezgah takes a letter when its
// send is answered, focuses its `to` and sends its whole view to the window while it is subscribed.
const FOCUS_ROWS: ReadonlyArray<Binding> = [
  {
    does: "tezgah.focus_next",
    keys: ["<prefix>o", "f6"],
    word: "focus next",
    label: "Focus next tile",
  },
  {
    does: "tezgah.focus_previous",
    keys: ["shift+f6"],
    word: "focus previous",
    label: "Focus previous tile",
  },
  { does: "tezgah.focus_last", keys: ["<prefix>;"], word: "focus last", label: "Focus last tile" },
  {
    does: "tezgah.focus_left",
    keys: ["<prefix>h", "<prefix>arrowleft"],
    word: "focus left",
    label: "Focus left",
  },
  {
    does: "tezgah.focus_right",
    keys: ["<prefix>l", "<prefix>arrowright"],
    word: "focus right",
    label: "Focus right",
  },
  {
    does: "tezgah.focus_up",
    keys: ["<prefix>k", "<prefix>arrowup"],
    word: "focus up",
    label: "Focus up",
  },
  {
    does: "tezgah.focus_down",
    keys: ["<prefix>j", "<prefix>arrowdown"],
    word: "focus down",
    label: "Focus down",
  },
];

const FOCUS_BACKEND = Keys.backend("electron", "linux");

const focusTable = Keys.load(Keys.ship(FOCUS_ROWS, FOCUS_BACKEND), FOCUS_BACKEND);

export const focusWindow = windowMachineFor({
  decode: () => Schema.decodeUnknownSync(ListView),
  tile: tileFor,
  keys: Result.getOrThrow(focusTable),
});

type FocusTo = "next" | "previous" | "last" | "left" | "right" | "up" | "down";

const FOCUS_PRESSES: ReadonlyArray<{ readonly keys: ReadonlyArray<string>; readonly to: FocusTo }> =
  [
    { keys: ["ctrl+b", "o"], to: "next" },
    { keys: ["f6"], to: "next" },
    { keys: ["shift+f6"], to: "previous" },
    { keys: ["ctrl+b", ";"], to: "last" },
    { keys: ["ctrl+b", "h"], to: "left" },
    { keys: ["ctrl+b", "arrowright"], to: "right" },
    { keys: ["ctrl+b", "k"], to: "up" },
    { keys: ["ctrl+b", "arrowdown"], to: "down" },
  ];

/** The workspace the window draws. */
export const drawnHere = (s: WindowModel) => {
  const client = s.tezgah?.client;
  const view = client === undefined ? null : optimisticState(client);

  return Option.getOrNull(
    Option.flatMap(Option.fromNullishOr(view), (v) =>
      Arr.findFirst(v.workspaces, (w) => w.n === client?.workspace),
    ),
  );
};

/** Where a focus key goes on the drawn workspace, by the lean's words; null when nowhere new. */
const resolved = (s: WindowModel, to: FocusTo): string | null => {
  const space = drawnHere(s);

  if (space === null) {
    return null;
  }

  const tiles = Layout.order(space.layout);
  const i = tiles.indexOf(space.focus);

  const found = Match.value(to).pipe(
    Match.when("next", () => tiles[(i + 1) % tiles.length]),
    Match.when("previous", () => tiles[(i - 1 + tiles.length) % tiles.length]),
    Match.when("last", () => space.recent[1]),
    Match.orElse((side) => Layout.neighbor(space.layout, space.focus, side) ?? undefined),
  );

  return found === undefined || found === space.focus ? null : found;
};

export type FocusWorld = DeskWorld & {
  view: TezgahView;
  pos: number;
  notices: Array<{ readonly rev: number; readonly view: TezgahView }>;
  moves: Array<{ readonly to: string; letter: string | null }>;
  /** Letters tezgah took, in the order it took them. */
  took: Array<string>;
  letters: number;
};

/** A workspace split by `cuts`, focus on the tile `focus` picks. */
export const focusDesk = (
  cuts: ReadonlyArray<{ readonly at: number; readonly down: boolean }>,
  focus: number,
): TezgahView => {
  // SAFETY: `typeId` spells a canonical TypeID with the `tile` prefix, which is what TileId decodes.
  const first = typeId("tile", 1) as TileId;

  let w: Workspace = Schema.decodeSync(Workspace)({
    id: typeId("workspace", 1),
    n: 1,
    layout: first,
    focus: first,
    recent: [first],
  });

  const tiles: Array<Tile> = [];

  // SAFETY: the id is a canonical tile TypeID from `typeId`, each show is a process name,
  // and `failed` is a Keep, so each row holds the Tile schema's fields.
  const row = (id: string, n: number) =>
    ({
      id,
      n,
      shows: n === 1 ? "checklist:1" : `plain:${n}`,
      program: "fabrika/checklist",
      child: n > 1,
      keep: "failed",
      cursor: null,
    }) as Tile;

  tiles.push(row(first, 1));

  for (const [k, cut] of cuts.entries()) {
    const at = Layout.order(w.layout)[cut.at % Layout.order(w.layout).length]!;
    // SAFETY: `typeId` spells a canonical TypeID with the `tile` prefix, which is what TileId decodes.
    const id = typeId("tile", k + 2) as TileId;
    w = Layout.split(w, at, cut.down ? "column" : "row", id);
    tiles.push(row(id, k + 2));
  }

  const on = Layout.order(w.layout)[focus % Layout.order(w.layout).length]!;

  return {
    workspaces: [{ ...w, focus: on, recent: [on, ...Arr.filter(w.recent, (t) => t !== on)] }],
    tiles,
  };
};

/** Whether flight `f` is the window's own inbox wait, the one call the door parks in the focus world
 *  that the window means to leave parked: its id is the one the inbox waits under. */
export const inboxParked = (s: WindowModel, f: WindowModel["flight"][number]): boolean =>
  f.call._tag === "wait" && s.inbox._tag === "waiting" && f.id === s.inbox.id;

/** Every move the focus world allows now. With `ends`, a read of a tile's name finds, by the pick,
 *  either a live process or one that started and then ended with one of the exit reasons. */
export const focusMoves = (
  w: FocusWorld,
  c: DeskPick,
  each: (e: DeskEvent) => void,
  ends = false,
): ReadonlyArray<() => void> => {
  const s = w.s;
  const out: Array<() => void> = [];
  const send = (m: WindowMsg) => deskStep(w, m, focusWindow, each);

  // A `ledger.wait` stays parked at the door: nothing in this world writes past its cursor, the
  // window's inbox or a tile's name, so the door never answers it (P18 slice 2's inbox wait).
  for (const f of Arr.filter(s.flight, (x) => x.call._tag !== "wait")) {
    const on = { id: f.id, dial: f.dial };
    out.push(() => {
      if (f.call._tag === "read") {
        const name = Function.pipe(f.call.stream, Str.replace(/^processes\//, ""));
        const process = Function.pipe(name, Str.startsWith("tezgah:"))
          ? TEZGAH_PID
          : `process_of_${name}`;
        const started = { _tag: "started", by: "brain", body: { process, name }, rev: 1 };
        const ended = ends && !Function.pipe(name, Str.startsWith("tezgah:")) && c.pick % 2 === 1;
        const reason = EXITS[c.pick % EXITS.length]!;
        // SAFETY: this flight is a read, and read_ok is its write's id and dial, an array of entries and ms.
        send({
          ...Tag.cases.read_ok.make({}),
          ...on,
          value: ended
            ? [started, { _tag: "exited", by: "brain", body: { process, reason }, rev: 2 }]
            : [started],
          ms: c.ms,
        } as WindowMsg);
      } else if (f.call._tag === "open" && f.call.pid === TEZGAH_PID) {
        w.subscribed = true;
        // SAFETY: this flight is an open of tezgah's pid, and open_ok's value is `{rev, view}` with a JSON view.
        send({
          ...Tag.cases.open_ok.make({}),
          ...on,
          value: { rev: w.pos, view: w.view },
          ms: c.ms,
        } as WindowMsg);
      } else if (f.call._tag === "open") {
        // SAFETY: this flight is an open, and open_ok's value is `{rev, view}` with a JSON view.
        send({
          ...Tag.cases.open_ok.make({}),
          ...on,
          value: { rev: 0, view: EMPTY },
          ms: c.ms,
        } as WindowMsg);
      } else if (f.call._tag === "send") {
        const pos = w.took.indexOf(f.call.letter) + 2;
        // SAFETY: this flight is a send, and an accepted Sent is `{_tag, rev, pos}`.
        send({
          ...Tag.cases.send_ok.make({}),
          ...on,
          value: { _tag: "accepted", rev: pos + 1_000, pos },
          ms: c.ms,
        } as WindowMsg);
      } else if (f.call._tag === "monitor") {
        // P18 slice 2: the door's process.monitor answers null.
        // SAFETY: this flight is a monitor, and monitor_ok is its write's id and dial, a null value and ms.
        send({ ...Tag.cases.monitor_ok.make({}), ...on, value: null, ms: c.ms } as WindowMsg);
      } else {
        // SAFETY: waits are left out above, so this flight is a knock, and
        // knock_ok is its id, dial, a null value and ms.
        send({ ...Tag.cases.knock_ok.make({}), ...on, value: null, ms: c.ms } as WindowMsg);
      }
    });
  }

  for (const cmd of Arr.filter(w.waiting, (x) =>
    ["now", "record", "persist", "write", "ping"].includes(x._tag),
  )) {
    out.push(() =>
      // SAFETY: `cmd` is a waiting now, record, persist, write or ping Cmd, and each has a `<type>_ok` Msg of
      // `cmd` and `value`: `{letter, sentAt}` for now, a boolean for persist, null for the rest.
      send({
        ...keyed(`${cmd._tag}_ok`),
        cmd,
        value: Match.value(cmd._tag).pipe(
          Match.when("now", () => ({
            letter: `letter_${++w.letters}`,
            sentAt: "2026-11-14T00:00:00.000Z",
          })),
          Match.when("persist", () => true),
          Match.orElse(() => null),
        ),
      } as WindowMsg),
    );
  }

  if (s.link._tag === "online") {
    const dial = s.link.dial;
    out.push(() => {
      w.subscribed = false;
      w.notices = [];
      // SAFETY: the socket_closed case of Own is exactly `{type, dial, code, at}`, the fields this builds.
      send({ ...Tag.cases.socket_closed.make({}), dial, code: 1006, at: 3 } as WindowMsg);
    });
  }

  const timer = linkTimer(s.link);

  if (timer !== null && s.link._tag === "retrying") {
    out.push(() => send(timer.msg));
  }

  const n = w.notices.shift();

  if (n !== undefined) {
    w.notices.unshift(n);
    out.push(() => {
      w.notices.shift();
      // SAFETY: the view case of Own is `{type, pid, note}` with any note, and this note is tezgah's whole view.
      send({
        ...Tag.cases.view.make({}),
        pid: TEZGAH_PID,
        note: { pid: TEZGAH_PID, type: "whole", rev: n.rev, view: n.view },
      } as WindowMsg);
    });
  }

  // A person's moves, three times as likely as any one answer.
  for (let k = 0; k < 3; k++) {
    out.push(() => {
      const press = FOCUS_PRESSES[(c.pick + k) % FOCUS_PRESSES.length]!;

      for (const [i, key] of press.keys.entries()) {
        if (i === press.keys.length - 1) {
          const to = resolved(w.s, press.to);

          if (to !== null) {
            w.moves.push({ to, letter: null });
          }
        }

        // SAFETY: the key case of Own is exactly `{type, key, at}`, the fields this builds.
        send({ ...Tag.cases.key.make({}), key, at: 10 } as WindowMsg);
      }
    });
  }

  out.push(() => {
    const space = drawnHere(w.s);

    if (space === null) {
      return;
    }

    const tile = Layout.order(space.layout)[c.pick % Layout.order(space.layout).length]!;

    if (tile !== space.focus) {
      w.moves.push({ to: tile, letter: null });
    }

    // SAFETY: the focus case of Own is `{type, tile, cursor}`, and "item:milk" is within CursorKey's 256 chars.
    send({
      ...Tag.cases.focus.make({}),
      tile,
      cursor: c.pick % 2 === 0 ? "item:milk" : null,
    } as WindowMsg);
  });

  return out;
};

// Desk S4, fabrika/: a smaller window folds what does not fit. The `fold` client row of the plan's "What
// it records" and law L32, walked on the S3 focus world. Written before a window folds. The shape
// these hold `WindowMachine.ts` and `transport/ClientRows.ts` to, from the plan (the build may add
// more):
// - Size belongs to the viewer (0277). A window's strips are `fold` of its drawn workspace (the
//   `optimisticState` of its tezgah child) at its last `size`: every tile but the drawn focus that the
//   frame draws under 220x120 there (`Layout.rects` with `GAP`, plan amendment 7). Before the page
//   says a size, nothing folds. The rule is written here from the plan's words, never read from the
//   product's `fold`; `tezgah/Fold.laws.test.ts` holds `fold` to the same rule.
// - "What it records": `fold {strips, width, height}` on change. On each step whose strips differ from
//   the step before (a new size, a view, a focus move), the window hands out one `record` Cmd of
//   `{_tag: "fold", strips, width, height}`: `strips` how many tiles it draws as strips now, and
//   `width` and `height` the size it folded at. A step that changes no strip writes no fold row. The
//   tiles folded are not written: the layout, the focus and the size rebuild them.
// - L32: a fold is never sent to tezgah and never stored. No key of the window's model, its tezgah
//   link, its tezgah child or tezgah's wire shapes names a fold or a strip; a `size` Msg changes the
//   model in its `size` alone and writes nothing to the brain; and every letter the window sends
//   tezgah carries only the keys of tezgah's `did`.
// A step where a drawn tile sits within half a pixel of the floor is left out of the fold row's
// check, so float rounding cannot decide it.
const FOLD_SMALLEST = { width: 220, height: 120 } as const;

const FOLD_ACROSS = { row: 22, column: 20 } as const;

const foldTiles = (node: Workspace["layout"]): ReadonlyArray<string> =>
  Predicate.isString(node) ? [node] : Arr.flatMap(node.parts, (p) => foldTiles(p.inner));

type Extent = { readonly width: number; readonly height: number };

/** Each open tile's drawn size by plan amendment 13, written here from its words: a strip takes 22px
 *  along a row or 20px along a column, a container whose tiles all fold one strip's size, the open
 *  parts share what is left by percent, and the part on the focused path is held at
 *  `min(220 or 120, what the container has)`. */
const foldDrawn = (
  w: Workspace,
  size: Extent,
  strips: ReadonlySet<string>,
): ReadonlyMap<string, Extent> => {
  const out = new Map<string, Extent>();

  const walk = (node: Workspace["layout"], box: Extent): void => {
    if (Predicate.isString(node)) {
      out.set(node, box);

      return;
    }

    const row = node.dir === "row";
    const left = (row ? box.width : box.height) - (node.parts.length - 1) * Layout.GAP;
    const fixed = Arr.map(node.parts, (p) => Arr.every(foldTiles(p.inner), (t) => strips.has(t)));
    const has = left - Arr.filter(fixed, (f) => f).length * FOLD_ACROSS[node.dir];
    const total = Arr.reduce(node.parts, 0, (sum, p, i) =>
      fixed[i] === true ? sum : sum + p.percent,
    );
    const lead = Arr.findFirstIndex(node.parts, (p) => foldTiles(p.inner).includes(w.focus));
    let shares = Arr.map(node.parts, (p, i) =>
      fixed[i] === true ? FOLD_ACROSS[node.dir] : (has * p.percent) / total,
    );
    const least = Math.min(row ? FOLD_SMALLEST.width : FOLD_SMALLEST.height, has);

    if (Option.isSome(lead) && shares[lead.value]! < least) {
      const at = lead.value;
      const rest = total - node.parts[at]!.percent;
      shares = Arr.map(node.parts, (p, i) =>
        i === at
          ? least
          : fixed[i] === true
            ? FOLD_ACROSS[node.dir]
            : rest > 0
              ? ((has - least) * p.percent) / rest
              : 0,
      );
    }

    for (const [i, p] of node.parts.entries()) {
      if (fixed[i] !== true || Predicate.isString(p.inner)) {
        walk(
          p.inner,
          row
            ? { width: shares[i]!, height: box.height }
            : { width: box.width, height: shares[i]! },
        );
      }
    }
  };

  walk(w.layout, size);

  return out;
};

/** The tiles a window draws as strips now, the fixpoint of plan amendment 13 on its drawn workspace
 *  at its size, in reading order; null when a round draws a tile within half a pixel of the floor. */
export const stripsNow = (s: WindowModel): ReadonlyArray<string> | null => {
  const space = drawnHere(s);

  if (s.size === null || space === null) {
    return [];
  }

  let strips = new Set<string>();

  for (;;) {
    const open = Arr.filter(
      [...foldDrawn(space, s.size, strips)],
      ([t]) => !strips.has(t) && t !== space.focus,
    );

    if (
      Arr.some(
        open,
        ([, r]) =>
          Math.abs(r.width - FOLD_SMALLEST.width) <= 0.5 ||
          Math.abs(r.height - FOLD_SMALLEST.height) <= 0.5,
      )
    ) {
      return null;
    }

    const due = Arr.filter(
      open,
      ([, r]) => r.width < FOLD_SMALLEST.width || r.height < FOLD_SMALLEST.height,
    );

    if (due.length === 0) {
      return Arr.filter(Layout.order(space.layout), (t) => strips.has(t));
    }

    strips = new Set([...strips, ...Arr.map(due, ([t]) => t)]);
  }
};

/** The record and Msg fields a law reads by their schema: every object case of a union. */
const objectsIn = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Objects> =>
  Match.value(ast).pipe(
    Match.tag("Union", (ast) => Arr.flatMap(ast.types, objectsIn)),
    Match.tag("Objects", (ast) => [ast]),
    Match.orElse(() => []),
  );

export const fieldIn = (o: SchemaAST.Objects | undefined, name: string) =>
  Option.getOrUndefined(
    Option.flatMap(Option.fromNullishOr(o), (on) =>
      Arr.findFirst(on.propertySignatures, (p) => p.name === name),
    ),
  )?.type;

/** The window Msg whose `_tag` is `t`, as the machine's own Msg schema says it. */
export const msgCase = (t: string) =>
  Option.getOrUndefined(
    Arr.findFirst(objectsIn(focusWindow.msg.ast), (o) => {
      const ty = fieldIn(o, "_tag");

      return ty?._tag === "Literal" && ty.literal === t;
    }),
  );

/** Every key in a value, at any depth. */
export const keysIn = (v: unknown): ReadonlyArray<string> =>
  Arr.isArray(v)
    ? Arr.flatMap(v, keysIn)
    : Predicate.isObject(v)
      ? Arr.flatMap(Rec.toEntries(v), ([k, x]) => [k, ...keysIn(x)])
      : [];

/** A key that would hold a fold: the one thing L32 forbids the model and the wire. */
export type Folded = `${string}${"fold" | "Fold" | "strip" | "Strip"}${string}`;

export const FOLDED = /fold|strip/i;

/** The keys of tezgah's `did`, the plan's "The shape": what a letter from a window may carry. */
export const DID_KEYS = new Set(["_tag", "does", "from", "via", "tile", "to", "cursor"]);

/** One walk of the focus world, with sizes the page says among its moves. */
export const foldWalk = (
  cuts: ReadonlyArray<{ readonly at: number; readonly down: boolean }>,
  focus: number,
  picks: ReadonlyArray<DeskPick>,
  check: (e: DeskEvent) => void,
) => {
  const view = focusDesk(cuts, focus);
  // SAFETY: this is the window's WindowCtx (no tiles, its tab, tezgah's
  // workspace 1), a type WindowMachine.ts does not export.
  const [s0, cmds0] = focusWindow.init(null, {
    tiles: [],
    tab: TAB,
    tezgah: { workspace: 1 },
  } as never);

  const w: FocusWorld = {
    s: s0,
    waiting: [...cmds0],
    desk: { rev: 1, spaces: new Map(), shows: new Map(), next: 1 },
    shown: null,
    subscribed: false,
    up: true,
    view,
    pos: 1,
    notices: [],
    moves: [],
    took: [],
    letters: 0,
  };

  /** tezgah takes a move as the socket hands it over and sends its view while the window listens. */
  const each = (e: DeskEvent) => {
    for (const c of Arr.filter(e.cmds, isWrite)) {
      const to = loose(c.call["m"]).to;
      const space = w.view.workspaces[0]!;
      const letter = String(c.call["letter"]);

      if (
        c.call._tag === "send" &&
        c.call["pid"] === TEZGAH_PID &&
        Predicate.isString(to) &&
        !w.took.includes(letter) &&
        // SAFETY: `includes` only looks the value up: a string that is not a tile of the layout is not found.
        Layout.order(space.layout).includes(to as TileId)
      ) {
        w.took.push(letter);
        w.pos++;
        // SAFETY: the check above found `to` in the layout's tile order, so it is one of its TileIds.
        w.view = { ...w.view, workspaces: [Layout.focus(space, to as TileId)] };

        if (w.subscribed) {
          w.notices.push({ rev: w.pos, view: w.view });
        }
      }
    }

    check(e);
  };

  goOnline(w, focusWindow, each);
  const dialed = new Set([1]);

  for (const c of picks) {
    if (w.s.link._tag === "dialing" && !dialed.has(w.s.link.dial)) {
      dialed.add(w.s.link.dial);
      goOnline(w, focusWindow, each, w.s.link.dial);
      continue;
    }

    // The page says a size: often a small one, where tiles fold, sometimes the same one again.
    const small = c.pick % 2 === 0;

    const size = {
      width: small ? 320 + ((c.ms * 13) % 700) : 320 + ((c.ms * 13) % 2_241),
      height: small ? 240 + ((c.pick * 7) % 400) : 240 + ((c.pick * 7) % 1_361),
    };

    const options = [
      ...focusMoves(w, c, each),
      // SAFETY: the size case of Own is `{type, width, height}`, and both are finite and at least 240 here.
      () => deskStep(w, { ...Tag.cases.size.make({}), ...size } as WindowMsg, focusWindow, each),
      // SAFETY: the size case of Own is `{type, width, height}`, and both are finite and at least 240 here.
      () => deskStep(w, { ...Tag.cases.size.make({}), ...size } as WindowMsg, focusWindow, each),
      // SAFETY: the size case of Own is `{type, width, height}`: the model's last size, else one at least 240.
      () =>
        deskStep(
          w,
          { ...Tag.cases.size.make({}), ...(w.s.size ?? size) } as WindowMsg,
          focusWindow,
          each,
        ),
    ];

    options[c.move % options.length]!();
  }

  return w;
};

export const FoldCuts = fc.array(fc.record({ at: fc.nat(), down: fc.boolean() }), {
  minLength: 1,
  maxLength: 6,
});
