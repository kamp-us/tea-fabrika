// P18 slice 1, fabrika/: L3, L6 and L11 on frames, cuts and close codes. The harness is WindowMachine.test-support.ts and its neighbors.
import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Function from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

import { linkTimer } from "../transport/Link.ts";
import {
  ADMITTED,
  answerMsg,
  type Cmd,
  ctx,
  EMPTY,
  handshakeIn,
  keyed,
  listEdit,
  machine,
  mounted,
  NOT_GRANTED,
  REASONS,
  recordIn,
  type Row,
  rpc,
  SEED,
  socketDial,
  step,
  Tag,
} from "./WindowMachine.test-support.ts";
import { type WindowModel, type WindowMsg } from "./WindowMachine.ts";

// --- P18 slice 1: frames, cuts and close codes -----------------------------------------------------
//
// What these laws hold `client/WindowMachine.ts` to, from P18's approved plan (the build may add more):
// - Two new Msgs carry what the socket saw, raw: `frame {dial, text, at, ms?}` and
//   `socket_closed {dial, code, at}`. `update` decodes every frame; the start decodes nothing.
// - A frame of a dial that is not the link's socket dial does nothing. Text `pong` is the link's
//   `pong`. A JSON-RPC answer with a number id goes to the flight with that id and dial and becomes
//   the `*_ok` or `*_err` Msg its call already had, with the frame's `ms`. A string id goes to the
//   handshake. `challenge`, `client.granted` and `gateway.waiting` go to the handshake, and
//   `view.whole` and `view.patch` become the `view` Msg. Anything else does nothing.
// - The model gains `handshake` (the `Handshake` of `transport/Handshake.ts`, whose live request id
//   is its `id`) and `fingerprint` (from `key_ok`, whose ok gains `fingerprint`). The handshake's
//   `hello` Cmd carries `{dial, id, nonce}`.
// - `socket_closed` is the link's `closed`, and a `connect` row of a closed or removed dial keeps
//   the close `code`.
//
// The walk starts at the real init and reaches the door's states only through frames: a challenge
// makes a hello, the door answers the handshake's live id, and the window goes online. Each step
// picks one move possible in the state it folded, stale ones on purpose.

/** Error reasons the door sends; the first four are the ones a client may try again after. */
const ERROR_REASONS = [
  "unreachable",
  "not_granted",
  "no_hello",
  "storage",
  "nope",
  "rate_limited",
] as const;

const AGAIN = new Set<string>(["unreachable", "not_granted", "no_hello", "storage"]);

/** Texts that are no frame the window reads. `ping` is the client's own word, never the door's. */
const JUNK = [
  "{ not json",
  "[1,2]",
  rpc({ id: true, result: 1 }),
  "ping",
  "",
  "PONG",
  rpc({ method: "nope" }),
];

/** A blind draw the fold reads in the state it reached: which move, which target, and its values. */
const Pick = Schema.Struct({
  move: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
  pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
  aux: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 })),
  ms: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20_000 })),
  word: Schema.Literals(["milk", "bread", "eggs", "n0nce1", "k7q2"]),
  // Close codes as a door or a network sends them: the common ones, the removal, and any private one.
  code: Schema.Union([
    Schema.Literals([1000, 1001, 1006, 1011, 4003]),
    Schema.Int.check(Schema.isBetween({ minimum: 3000, maximum: 4999 })),
  ]),
});

type Pick = typeof Pick.Type;

const Picks = Schema.Array(Pick).check(Schema.isMinLength(40), Schema.isMaxLength(200));

/** What the step's frame should do, known when the move was made. */
type Expect =
  | { readonly _tag: "owner"; readonly owner: WindowMsg } // the same as the Msg its owner already had
  | { readonly _tag: "nothing" } // changes nothing and asks for nothing
  | { readonly _tag: "handshake" } // a string id or a handshake notice: no flight moves
  | { readonly _tag: "settles"; readonly id: number; readonly dial: number } // only that flight leaves
  | { readonly _tag: "none" }; // not a frame

type Flight = WindowModel["flight"][number];

type FrameWorld = {
  s: WindowModel;
  waiting: Array<Cmd>;
  at: number;
  ids: Set<string>; // every handshake id the walk has seen
  old: Array<Flight>; // flights that left the model
  dials: Set<number>; // every socket dial the walk has seen
};

type FrameEvent = {
  readonly prev: WindowModel;
  readonly m: WindowMsg;
  readonly next: WindowModel;
  readonly cmds: ReadonlyArray<Cmd>;
  readonly expect: Expect;
};

// SAFETY: the frame case of Own is exactly `{type, dial, text, at, ms?}`, the fields this builds.
const frame = (w: FrameWorld, dial: number, text: string, ms?: number): WindowMsg =>
  ({
    ...Tag.cases.frame.make({}),
    dial,
    text,
    at: w.at,
    ...(ms === undefined ? {} : { ms }),
  }) as WindowMsg;

/**
 * A good answer for a flight's call, and the Msg the call's own handler takes for it. A renewed
 * knock's code is the Link's only while the handshake still waits on that dial; at any other time
 * the answer is stale, and only the knock's own handler takes it.
 */
const goodAnswer = (
  f: Flight,
  c: Pick,
  hs: ReturnType<typeof handshakeIn>,
): { readonly result: unknown; readonly owner: WindowMsg | null } => {
  const on = { id: f.id, dial: f.dial };

  if (f.call._tag === "read") {
    const name = Function.pipe(f.call.stream, Str.replace(/^processes\//, ""));
    const entries = [
      {
        _tag: "started",
        by: "brain",
        body: { process: `process_${name}_${c.word}`, name },
        rev: 1,
      },
    ];

    return {
      result: { entries },
      owner: { ...Tag.cases.read_ok.make({}), ...on, value: entries, ms: c.ms },
    };
  }

  if (f.call._tag === "open") {
    const value = { rev: c.aux % 5, view: listEdit(EMPTY, c.aux, c.word) };

    return { result: value, owner: { ...Tag.cases.open_ok.make({}), ...on, value, ms: c.ms } };
  }

  if (f.call._tag === "send") {
    const value =
      c.aux % 2 === 0
        ? { _tag: "accepted" as const, rev: c.ms, pos: c.aux }
        : { _tag: "refused" as const, reason: REASONS[c.ms % REASONS.length]! };

    return { result: value, owner: { ...Tag.cases.send_ok.make({}), ...on, value, ms: c.ms } };
  }

  // P18 slice 2: the door's answers to ledger.wait and process.monitor.
  if (f.call._tag === "wait") {
    const value = { rev: c.aux % 1000 };

    return {
      result: value,
      owner: answerMsg({ ...Tag.cases.wait_ok.make({}), ...on, value, ms: c.ms }),
    };
  }

  if (f.call._tag === "monitor") {
    return {
      result: null,
      owner: answerMsg({ ...Tag.cases.monitor_ok.make({}), ...on, value: null, ms: c.ms }),
    };
  }

  const result = { code: c.word, until: c.ms };

  return hs._tag === "waiting" && hs.dial === f.dial
    ? { result, owner: null }
    : { result, owner: { ...Tag.cases.knock_ok.make({}), ...on, value: null, ms: c.ms } };
};

/** Every move the world allows now, each with what its frame should do. */
const frameMoves = (w: FrameWorld, c: Pick): ReadonlyArray<() => readonly [WindowMsg, Expect]> => {
  const s = w.s;
  const out: Array<() => readonly [WindowMsg, Expect]> = [];
  const none: Expect = { _tag: "none" };
  const nothing: Expect = { _tag: "nothing" };
  const dial = socketDial(s);
  const past = Arr.filter([...w.dials], (d) => d !== dial);
  const timer = linkTimer(s.link);
  const hs = handshakeIn(s);

  // tea's answers to the Cmds handed out and not answered yet.
  if (w.waiting.length > 0) {
    const due = Arr.filter(w.waiting, (cmd) => ["key", "now"].includes(cmd._tag));
    const from = c.aux % 3 !== 0 && due.length > 0 ? due : w.waiting;
    const cmd = from[c.pick % from.length]!;

    const ok = (value: unknown) => (): readonly [WindowMsg, Expect] => [
      // SAFETY: `cmd` is a Cmd still waiting, and each Cmd type `t` has a `t_ok` Msg of `cmd` and `value`.
      { ...keyed(`${cmd._tag}_ok`), cmd, value } as WindowMsg,
      none,
    ];

    out.push(
      Match.value(cmd._tag).pipe(
        Match.when("key", () =>
          ok({
            found: cmd["rejected"] === null ? "created" : "replaced",
            fingerprint: `SHA256:${c.word}`,
          }),
        ),
        Match.when("now", () =>
          ok({ letter: `letter_${c.word}_${c.ms}`, sentAt: "2026-11-13T00:00:00.000Z" }),
        ),
        Match.when("persist", () => ok(c.aux % 2 === 0)),
        Match.orElse(() => ok(null)),
      ),
    );
  }

  // A live link's timer is offered now and then, so dials live long enough to go online. A retrying
  // link waits on nothing but its retry, so the retry is always offered, and favored, like the
  // door's next move below: no walk sits in `retrying` for good.
  if (timer !== null && s.link._tag === "retrying") {
    const retry = (): readonly [WindowMsg, Expect] => [timer.msg, none];
    out.push(retry, retry, retry);
  } else if (
    timer !== null &&
    s.link._tag === "waiting_grant" &&
    !Arr.some(s.flight, (f) => f.call._tag === "knock")
  ) {
    // A grant wait renews before its grant now and then, so a renewed knock is out when the grant
    // comes and its answer can land after it.
    const renew = (): readonly [WindowMsg, Expect] => [timer.msg, none];
    out.push(renew, renew, renew, renew);
  } else if (timer !== null && c.aux % 4 === 0) {
    out.push(() => [timer.msg, none]);
  }

  if (s.link._tag === "removed") {
    out.push(() => [{ ...Tag.cases.ask_again.make({}), dial: Math.max(...w.dials, 0) + 1 }, none]);
  }

  const open = Arr.filter(s.tiles, (t) => t.reach._tag === "open");

  if (open.length > 0) {
    const t = open[c.pick % open.length]!;
    out.push(() => [
      { ...Tag.cases.press.make({}), tile: t.id, m: { ...Tag.cases.add.make({}), name: c.word } },
      none,
    ]);
  }

  if (dial !== null) {
    const d = dial;
    const nonce = `nonce_${c.word}_${c.ms}`;
    out.push(
      () => [frame(w, d, rpc({ method: "challenge", params: { nonce } })), { _tag: "handshake" }],
      () => [
        frame(w, d, rpc({ method: "client.granted", params: { nonce } })),
        { _tag: "handshake" },
      ],
      () => [
        frame(w, d, rpc({ method: "gateway.waiting", params: { code: c.word, until: c.ms } })),
        { _tag: "handshake" },
      ],
      () => [
        frame(w, d, "pong"),
        { _tag: "owner", owner: { ...Tag.cases.pong.make({}), dial: d } },
      ],
      () => [frame(w, d, JUNK[c.aux % JUNK.length]!), nothing],
    );

    // The live socket closes now and then, like its timer, so a dial lives long enough to go online.
    if (c.aux % 4 === 0) {
      // SAFETY: the socket_closed case of Own is exactly `{type, dial, code, at}`, the fields this builds.
      out.push(() => [
        { ...Tag.cases.socket_closed.make({}), dial: d, code: c.code, at: w.at } as WindowMsg,
        none,
      ]);
    }

    // Favor the door's next move for the handshake's own state, so walks go online: a challenge to
    // a dial not challenged yet, an admission of the live hello (or now and then `not_granted`, so
    // walks also wait for a grant), a code for the live knock, and a grant to a waiting dial.
    if (hs.dial === d) {
      const next = Match.value(hs).pipe(
        Match.tag("opened", () => rpc({ method: "challenge", params: { nonce } })),
        Match.tag("initializing", () =>
          rpc(
            c.aux % 3 === 0 ? { id: hs.id, error: NOT_GRANTED } : { id: hs.id, result: ADMITTED },
          ),
        ),
        Match.tag("knocking", () => rpc({ id: hs.id, result: { code: c.word, until: c.ms } })),
        Match.tag("waiting", () => rpc({ method: "client.granted", params: { nonce } })),
        Match.orElse(() => null),
      );

      if (next !== null) {
        const move = (): readonly [WindowMsg, Expect] => [frame(w, d, next), { _tag: "handshake" }];
        out.push(move, move, move);
      }
    }

    if (hs.id !== undefined && hs.dial === d) {
      const id = hs.id;

      const answers = [
        rpc({ id, result: ADMITTED }),
        rpc({ id, result: ADMITTED }),
        rpc({ id, result: ADMITTED }),
        rpc({ id, error: NOT_GRANTED }),
        rpc({ id, result: { code: c.word, until: c.ms } }),
      ];

      for (const text of answers) {
        out.push(() => [frame(w, d, text), { _tag: "handshake" }]);
      }
    }

    const stale = Arr.filter([...w.ids], (id) => id !== hs.id);

    if (stale.length > 0) {
      const id = stale[c.pick % stale.length]!;
      out.push(() => [frame(w, d, rpc({ id, result: ADMITTED })), nothing]);
    }

    // Answers to the flights the window has, on their own id and dial.
    if (s.flight.length > 0) {
      const f = s.flight[c.pick % s.flight.length]!;
      const good = goodAnswer(f, c, hs);
      const reason = ERROR_REASONS[c.aux % ERROR_REASONS.length]!;

      // SAFETY: every flight's call kind (read, open, send, knock, wait, monitor) has a `<kind>_err` case of its
      // write's id and dial and a CallError, and `unreachable` and `unknown` are CallError tags.
      const error: WindowMsg = {
        ...keyed(`${f.call._tag}_err`),
        id: f.id,
        dial: f.dial,
        error: { _tag: AGAIN.has(reason) ? "unreachable" : "unknown" },
      } as WindowMsg;

      out.push(
        () => [
          frame(w, f.dial, rpc({ id: f.id, result: good.result }), c.ms),
          good.owner === null
            ? { _tag: "settles", id: f.id, dial: f.dial }
            : { _tag: "owner", owner: good.owner },
        ],
        () => [
          frame(w, f.dial, rpc({ id: f.id, result: good.result }), c.ms),
          good.owner === null
            ? { _tag: "settles", id: f.id, dial: f.dial }
            : { _tag: "owner", owner: good.owner },
        ],
        () => [
          frame(
            w,
            f.dial,
            rpc({ id: f.id, error: { code: -32000, message: "no", data: { reason } } }),
            c.ms,
          ),
          { _tag: "owner", owner: error },
        ],
        () => [
          frame(w, f.dial, rpc({ id: f.id, result: { rev: "bad", entries: 7, _tag: 1 } }), c.ms),
          nothing,
        ],
        // The flight's id as a string is the handshake's kind of id: it never settles the flight.
        () => [
          frame(w, f.dial, rpc({ id: String(f.id), result: good.result }), c.ms),
          { _tag: "handshake" },
        ],
      );
    }

    // A renewed knock still out once the handshake has moved past waiting, as after a grant: its
    // late answer is favored, so walks reach it.
    const late = Option.getOrUndefined(
      Arr.findFirst(
        s.flight,
        (f) => f.call._tag === "knock" && !(hs._tag === "waiting" && hs.dial === f.dial),
      ),
    );

    if (late !== undefined) {
      const good = goodAnswer(late, c, hs);

      const move = (): readonly [WindowMsg, Expect] => [
        frame(w, late.dial, rpc({ id: late.id, result: good.result }), c.ms),
        good.owner === null
          ? { _tag: "settles", id: late.id, dial: late.dial }
          : { _tag: "owner", owner: good.owner },
      ];

      out.push(move, move, move, move);
    }

    out.push(() => [
      frame(
        w,
        d,
        rpc({
          id: Math.max(0, ...Arr.map(s.flight, (f) => f.id), s.serial) + 1 + c.aux,
          result: {},
        }),
        c.ms,
      ),
      nothing,
    ]);

    const pids = Arr.flatMap(s.tiles, (t) => ("pid" in t.reach ? [t.reach.pid] : []));

    if (pids.length > 0) {
      const pid = pids[c.pick % pids.length]!;
      const params = { pid, type: "whole", rev: c.aux % 7, view: listEdit(EMPTY, c.aux, c.word) };
      out.push(
        () => [
          frame(w, d, rpc({ method: "view.whole", params })),
          { _tag: "owner", owner: { ...Tag.cases.view.make({}), pid, note: params } },
        ],
        () => [
          frame(w, d, rpc({ method: "view.whole", params: { ...params, pid: undefined } })),
          nothing,
        ],
      );
    }
  }

  // A frame, a close or a late answer of a dial that is not the socket's any more.
  if (past.length > 0) {
    const d = past[c.pick % past.length]!;
    const late = Arr.filter(w.old, (f) => f.dial === d);
    out.push(
      () => [frame(w, d, "pong"), nothing],
      () => [
        frame(w, d, rpc({ method: "challenge", params: { nonce: `old_${c.word}` } })),
        nothing,
      ],
      // SAFETY: the socket_closed case of Own is exactly `{type, dial, code, at}`, the fields this builds.
      () => [
        { ...Tag.cases.socket_closed.make({}), dial: d, code: c.code, at: w.at } as WindowMsg,
        none,
      ],
    );

    if (late.length > 0) {
      const f = late[c.aux % late.length]!;
      out.push(() => [
        frame(w, f.dial, rpc({ id: f.id, result: goodAnswer(f, c, hs).result }), c.ms),
        nothing,
      ]);
    }

    // A live flight's own id and a good answer, on a past dial: the id alone never settles it.
    if (s.flight.length > 0) {
      const f = s.flight[c.aux % s.flight.length]!;
      out.push(() => [
        frame(w, d, rpc({ id: f.id, result: goodAnswer(f, c, hs).result }), c.ms),
        nothing,
      ]);
    }
  }

  return out;
};

/** Folds a frame walk from the real init, handing each step to `each`, and returns every step. */
const foldFrames = (
  list: ReadonlyArray<Pick>,
  each: (e: FrameEvent) => void = () => {},
): Array<FrameEvent> => {
  const [s0, cmds0] = machine.init(null, ctx);
  const w: FrameWorld = {
    s: s0,
    waiting: [...cmds0],
    at: 0,
    ids: new Set(),
    old: [],
    dials: new Set([1]),
  };
  const events: Array<FrameEvent> = [];

  for (const c of list) {
    const options = frameMoves(w, c);
    const [m, expect] = options[c.move % options.length]!();
    const prev = w.s;
    const [next, cmds] = step(prev, m);
    w.waiting = [
      ...Arr.filter(w.waiting, (cmd) => !("cmd" in m) || m.cmd !== cmd),
      ...Arr.filter(cmds, (c) => c._tag !== "record"),
    ];
    w.old.push(
      ...Arr.filter(
        prev.flight,
        (f) => !Arr.some(next.flight, (n) => n.id === f.id && n.dial === f.dial),
      ),
    );
    const id = handshakeIn(next).id;

    if (id !== undefined) {
      w.ids.add(id);
    }

    const open = socketDial(next);

    if (open !== null) {
      w.dials.add(open);
    }

    w.at += c.ms % 700;
    w.s = next;
    const event = { prev, m, next, cmds, expect };
    events.push(event);
    each(event);
  }

  return events;
};

const frameRuns = { arbitrary: { seed: SEED, runs: 300, size: 200 } };

/** The id of a JSON-RPC answer, read as the door wrote it. */
const answerId = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ id: Schema.Union([Schema.String, Schema.Finite]) })),
);

/** What a frame on `prev` did, beside what its owner says it must do, with a label for a failure. */
const verdict = (
  prev: WindowModel,
  m: Extract<WindowMsg, { readonly _tag: "frame" }>,
  after: readonly [WindowModel, ReadonlyArray<Cmd>],
  e: Expect,
): readonly [string, unknown, unknown] => {
  const unmoved = [prev, []];

  if (m.dial !== socketDial(prev)) {
    return [`a frame of old dial ${m.dial} moved the window`, after, unmoved];
  }

  if (e._tag === "owner") {
    return [`${m.text} did not reach its owner ${e.owner._tag}`, after, step(prev, e.owner)];
  }

  if (e._tag === "settles") {
    return [
      "an answer settled another flight",
      after[0].flight,
      Arr.filter(prev.flight, (x) => x.id !== e.id || x.dial !== e.dial),
    ];
  }

  const named = Option.getOrUndefined(answerId(m.text))?.id;

  if (e._tag === "handshake" && !(Predicate.isString(named) && named !== handshakeIn(prev).id)) {
    return [
      `${m.text}: a handshake frame settled a flight`,
      Arr.filter(after[0].flight, (x) => prev.flight.includes(x)),
      prev.flight,
    ];
  }

  // Malformed text, an unknown id, or a string id that is not the handshake's own.
  return [`${m.text} moved the window`, after, unmoved];
};

describe("P18 L3: each frame reaches exactly one owner", () => {
  it.prop(
    "a number id settles only its own flight on its dial, a string id only the handshake, pong only the link, a view notice its pid, and an old dial's frame or a malformed text nothing",
    { list: Arbitrary.schema(Picks) },
    ({ list }) => {
      const seen = { online: 0 };
      foldFrames(list, ({ prev, m, next, cmds, expect: e }) => {
        seen.online += prev.link._tag !== "online" && next.link._tag === "online" ? 1 : 0;

        if (m._tag !== "frame") {
          return;
        }

        const [label, got, wanted] = verdict(prev, m, [next, cmds], e);
        expect(got, label).toEqual(wanted);
      });
      expect(seen.online, "walks went online through frames alone").toBeGreaterThan(0);

      return true;
    },
    frameRuns,
  );

  it.prop(
    "over all walks every route is taken",
    { list: Arbitrary.array(Arbitrary.schema(Picks), { minLength: 40, maxLength: 40 }) },
    ({ list }) => {
      // A knock's answer settles only once a grant wait renews, which few walks reach: not counted.
      // `stolen` is a live flight's id on a past dial, the frame only the dial check stops. `late`
      // is a renewed knock's answer that lands after the handshake left waiting, as after a grant.
      const seen: Record<Expect["_tag"] | "old" | "online" | "stolen" | "late", number> = {
        owner: 0,
        nothing: 0,
        handshake: 0,
        settles: 0,
        none: 0,
        online: 0,
        old: 0,
        stolen: 0,
        late: 0,
      };

      for (const walk of list) {
        foldFrames(walk, ({ prev, m, next, expect: e }) => {
          if (m._tag === "frame") {
            const dial = m.dial;
            const route = dial === socketDial(prev) ? e._tag : "old";
            seen[route] += 1;
            const named = Option.getOrUndefined(answerId(m.text))?.id;
            seen.stolen += route === "old" && Arr.some(prev.flight, (f) => f.id === named) ? 1 : 0;
            const hs = handshakeIn(prev);
            seen.late +=
              route !== "old" &&
              hs._tag !== "waiting" &&
              Arr.some(
                prev.flight,
                (f) => f.id === named && f.dial === dial && f.call._tag === "knock",
              )
                ? 1
                : 0;
          }

          seen.online += prev.link._tag !== "online" && next.link._tag === "online" ? 1 : 0;
        });
      }

      expect(
        Arr.every(
          ["owner", "nothing", "handshake", "online", "old", "stolen", "late"] as const,
          (k) => seen[k] > 0,
        ),
        JSON.stringify(seen),
      ).toBe(true);

      return true;
    },
    { arbitrary: { seed: SEED, runs: 3, size: 200 } },
  );

  it.prop(
    "P18 slice 2: over all walks, an answer to a wait and an answer to a monitor each reach their call's own handler",
    { list: Arbitrary.array(Arbitrary.schema(Picks), { minLength: 40, maxLength: 40 }) },
    ({ list }) => {
      const seen: Record<string, number> = { wait: 0, monitor: 0 };

      for (const walk of list) {
        foldFrames(walk, ({ prev, m, next, cmds, expect: e }) => {
          const named =
            m._tag === "frame" ? Option.getOrUndefined(answerId(m.text))?.id : undefined;

          const call = Option.getOrUndefined(
            Arr.findFirst(
              prev.flight,
              (f) => m._tag === "frame" && f.id === named && f.dial === m.dial,
            ),
          )?.call._tag;

          const owned =
            m._tag === "frame" && e._tag === "owner" && (call === "wait" || call === "monitor")
              ? { call, owner: e.owner, text: m.text }
              : null;

          seen[owned?.call ?? "other"] = (seen[owned?.call ?? "other"] ?? 0) + 1;
          // Every other step is judged by the slice 1 law above; here only the two new calls' answers.
          expect(
            owned === null ? null : [next, cmds],
            `${owned?.text} did not reach its ${owned?.call} handler`,
          ).toEqual(owned === null ? null : step(prev, owned.owner));
        });
      }

      expect(seen.wait! > 0 && seen.monitor! > 0, JSON.stringify(seen)).toBe(true);

      return true;
    },
    { arbitrary: { seed: SEED, runs: 3, size: 200 } },
  );
});

describe("P18 L6: a cut Model continues as the uncut run", () => {
  it.prop(
    "a WindowModel saved at a reached state and loaded again takes the same Msgs to the same Models and Cmds, the handshake's live id included",
    { list: Arbitrary.schema(Picks), cut: Arbitrary.schema(Pick.fields.pick) },
    ({ list, cut }) => {
      const events = foldFrames(list);
      const live = Arr.flatMap(events, (e, i) => (handshakeIn(e.next).id === undefined ? [] : [i]));
      const pool = live.length > 0 && cut % 2 === 0 ? live : Arr.map(events, (_, i) => i);
      const k = pool[cut % pool.length]!;
      const saved = Schema.encodeSync(Schema.fromJsonString(machine.model))(events[k]!.next);
      const loaded = Schema.decodeSync(Schema.fromJsonString(machine.model))(saved);
      let [s] = machine.init(loaded, ctx);
      expect(s, "the saved Model did not load back as it was, with an empty region").toEqual(
        mounted(events[k]!.next),
      );
      // The loaded run's region lacks the burst said before the cut, until the uncut run's burst ends.
      let before = events[k]!.next.said.messages.length;

      for (const e of events.slice(k + 1)) {
        const [next, cmds] = step(s, e.m);
        before = e.next.said.messages.length === 0 ? 0 : before;
        const want = {
          ...e.next,
          said: { id: e.next.said.id, messages: e.next.said.messages.slice(before) },
        };
        expect([next, cmds], `${e.m._tag} after the cut`).toEqual([want, e.cmds]);
        s = next;
      }

      return true;
    },
    { arbitrary: { seed: SEED, runs: 100, size: 200 } },
  );

  it.prop(
    "some walks reach a state whose handshake has a live id, so a cut can fall there",
    { list: Arbitrary.array(Arbitrary.schema(Picks), { minLength: 20, maxLength: 20 }) },
    ({ list }) => {
      expect(
        Arr.some(list, (walk) =>
          Arr.some(foldFrames(walk), (e) => handshakeIn(e.next).id !== undefined),
        ),
      ).toBe(true);

      return true;
    },
    { arbitrary: { seed: SEED, runs: 3, size: 200 } },
  );
});

describe("P18 L11: the connect row of a closed dial keeps its close code", () => {
  it.prop(
    "a socket_closed on the link's dial writes one closed or removed connect row with the code it saw, removed only for 4003, and no other connect row carries a code",
    { list: Arbitrary.schema(Picks) },
    ({ list }) => {
      foldFrames(list, ({ prev, m, next, cmds }) => {
        const rows = Arr.filter(Arr.map(cmds, recordIn), (r): r is Row => r?._tag === "connect");
        const closed = m._tag === "socket_closed" && m.dial === socketDial(prev) ? m : null;

        const label =
          closed === null
            ? `connect rows after ${m._tag}`
            : `a close ${closed.code} on dial ${closed.dial}`;

        expect(
          Arr.map(rows, (r) => [r["result"], r["code"]]),
          label,
        ).toEqual(
          closed === null
            ? Arr.map(rows, (r) => [r["result"], undefined])
            : [[closed.code === 4003 ? "removed" : "closed", closed.code]],
        );
        expect(
          closed === null || (next.link._tag === "removed") === (closed.code === 4003),
          "only 4003 removes",
        ).toBe(true);
      });

      return true;
    },
    { arbitrary: { seed: SEED, runs: 100, size: 200 } },
  );
});
