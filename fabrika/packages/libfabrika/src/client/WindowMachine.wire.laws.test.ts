// P18 slice 1, fabrika/: L10 on the wire's frame families. The harness is WindowMachine.test-support.ts and its neighbors.
import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";

import {
  ADMITTED,
  answerMsg,
  type Cmd,
  ctx,
  EMPTY,
  handshakeIn,
  ListView,
  machine,
  NOT_GRANTED,
  recordIn,
  rpc,
  SEED,
  step,
  Tag,
} from "./WindowMachine.test-support.ts";
import { type WindowModel, type WindowMsg } from "./WindowMachine.ts";

// --- L10: the wire's frame families ----------------------------------------------------------------

/** The door's wire vocabulary, as the door writes it (P12 as built): what the window must read. */
const Finite = Schema.Number.check(Schema.isFinite());

const Wire = {
  nonce: Schema.Struct({ nonce: Schema.String }),
  code: Schema.Struct({ code: Schema.String, until: Finite }),
  admitted: Schema.Struct({
    version: Schema.Int,
    ping: Finite.check(Schema.isGreaterThanOrEqualTo(0)),
    identity: Schema.Struct({
      key: Schema.String,
      person: Schema.String,
      as: Schema.Literals(["window"]),
    }),
  }),
  entries: Schema.Struct({
    entries: Schema.Array(
      Schema.TaggedStruct("started", {
        by: Schema.Literal("brain"),
        body: Schema.Struct({ process: Schema.String, name: Schema.Literal("checklist:1") }),
        rev: Schema.Int,
      }),
    ),
  }),
  opened: Schema.Struct({ rev: Schema.Int, view: ListView }),
  sent: Schema.Union([
    Schema.TaggedStruct("accepted", { rev: Schema.Int, pos: Schema.Int }),
    Schema.TaggedStruct("refused", { reason: Schema.String }),
  ]),
  whole: Schema.Struct({ rev: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), view: ListView }),
  patch: Schema.Struct({ base: Schema.Int, rev: Schema.Int }),
  woke: Schema.Struct({ rev: Schema.Int }),
  // An error answer's data: one of the door's words, or any text a door could send.
  refusal: Schema.Struct({
    reason: Schema.Union([Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/)), Schema.String]),
  }),
};

/** The window a few frames into a dial, each state reached through the door's frames alone. */
const door = {
  /** Booted, with its key: the link is dialing on dial 1. */
  boot: (): WindowModel => {
    const [s, cmds] = machine.init(null, ctx);
    const key = Option.getOrUndefined(Arr.findFirst(cmds, (c) => c._tag === "key"));

    // SAFETY: `key` is the key Cmd this boot handed out, and `{found, fingerprint}` is the key Cmd's ok value.
    return step(s, {
      ...Tag.cases.key_ok.make({}),
      cmd: key,
      value: { found: "created", fingerprint: "SHA256:fp" },
    } as WindowMsg)[0];
  },
  frame: (s: WindowModel, text: string, ms?: number) =>
    // SAFETY: the frame case of Own is exactly `{type, dial, text, at, ms?}`, the fields this builds.
    step(s, {
      ...Tag.cases.frame.make({}),
      dial: 1,
      text,
      at: 1_000,
      ...(ms === undefined ? {} : { ms }),
    } as WindowMsg),
  /** After a challenge: `initialize` is out with the handshake's live id. */
  initializing: (): WindowModel =>
    door.frame(door.boot(), rpc({ method: "challenge", params: { nonce: "n1" } }))[0],
  /** After `not_granted`: the handshake's knock is out. */
  knocking: (): WindowModel => {
    const s = door.initializing();

    return door.frame(s, rpc({ id: handshakeIn(s).id, error: NOT_GRANTED }))[0];
  },
  /** Showing a code: the link waits for a grant. */
  waiting: (): WindowModel => {
    const s = door.knocking();

    return door.frame(s, rpc({ id: handshakeIn(s).id, result: { code: "K7Q2", until: 9_000 } }))[0];
  },
  online: (): WindowModel => {
    const s = door.initializing();

    return door.frame(s, rpc({ id: handshakeIn(s).id, result: ADMITTED }))[0];
  },
  /** Online with its tile's view open in flight. */
  opening: (): WindowModel => {
    const s = door.online();
    const read = Option.getOrThrow(Arr.findFirst(s.flight, (f) => f.call._tag === "read"));
    const entries = [
      { _tag: "started", by: "brain", body: { process: PID_A, name: "checklist:1" }, rev: 1 },
    ];

    return door.frame(s, rpc({ id: read.id, result: { entries } }), 1)[0];
  },
  /** Online with one letter in flight. */
  sending: (): WindowModel => {
    const s = door.opening();
    const open = Option.getOrThrow(Arr.findFirst(s.flight, (f) => f.call._tag === "open"));
    const [shown] = door.frame(s, rpc({ id: open.id, result: { rev: 1, view: EMPTY } }), 1);

    const [pressed, cmds] = step(shown, {
      ...Tag.cases.press.make({}),
      tile: "tile_1",
      m: { ...Tag.cases.add.make({}), name: "milk" },
    });

    const now = Option.getOrUndefined(Arr.findFirst(cmds, (c) => c._tag === "now"));

    // SAFETY: `now` is the now Cmd the press handed out, and `{letter, sentAt}` is the now Cmd's ok value.
    return step(pressed, {
      ...Tag.cases.now_ok.make({}),
      cmd: now,
      value: { letter: "letter_a", sentAt: "2026-11-13T00:00:00.000Z" },
    } as WindowMsg)[0];
  },
};

const PID_A = "process_01m6v5270hf3c8x2q7w9z4k5mn";

type Family = {
  readonly schema: Schema.Top;
  readonly from: () => WindowModel;
  /** The frame for a result or params object, and the frame's `ms` for an answer to a flight. */
  readonly text: (s: WindowModel, sent: Record<string, unknown>) => readonly [string, number?];
  /** The object the frame carries for a generated value: the value itself, unless a notice adds its pid. */
  readonly sent?: (value: Record<string, unknown>) => Record<string, unknown>;
  readonly good: (
    prev: WindowModel,
    after: readonly [WindowModel, ReadonlyArray<Cmd>],
    value: any,
  ) => void;
  readonly drop: ReadonlyArray<string>;
  readonly wrong: Readonly<Record<string, unknown>>;
};

const flightFor = (s: WindowModel, tag: string) => {
  const found = Option.getOrUndefined(Arr.findFirst(s.flight, (f) => f.call._tag === tag));
  expect(found, `the window has no ${tag} call in flight`).toBeDefined();

  return found!;
};

const sameAs = (
  prev: WindowModel,
  after: readonly [WindowModel, ReadonlyArray<Cmd>],
  owner: WindowMsg,
) => expect(after, `not the same as ${owner._tag}`).toEqual(step(prev, owner));

const helloWith = (after: readonly [WindowModel, ReadonlyArray<Cmd>], nonce: string) =>
  expect(
    Arr.map(
      Arr.filter(after[1], (c) => c._tag === "hello"),
      (c) => c["nonce"],
    ),
    "the hello carries its nonce",
  ).toEqual([nonce]);

const FAMILIES: Readonly<Record<string, Family>> = {
  challenge: {
    schema: Wire.nonce,
    from: door.boot,
    text: (_s, params) => [rpc({ method: "challenge", params })],
    good: (_p, after, v) => helloWith(after, v.nonce),
    drop: ["nonce"],
    wrong: { nonce: 7 },
  },
  "client.granted": {
    schema: Wire.nonce,
    from: door.waiting,
    text: (_s, params) => [rpc({ method: "client.granted", params })],
    good: (_p, after, v) => helloWith(after, v.nonce),
    drop: ["nonce"],
    wrong: { nonce: 7 },
  },
  "gateway.waiting": {
    schema: Wire.code,
    from: door.knocking,
    text: (_s, params) => [rpc({ method: "gateway.waiting", params })],
    good: (_p, [next], v) =>
      expect(next.link).toMatchObject({ _tag: "waiting_grant", code: v.code, until: v.until }),
    drop: ["code", "until"],
    wrong: { code: 7, until: "soon" },
  },
  Admitted: {
    schema: Wire.admitted,
    from: door.initializing,
    text: (s, result) => [rpc({ id: handshakeIn(s).id, result })],
    good: (_p, [next], v) =>
      expect(next.link).toMatchObject({ _tag: "online", dial: 1, ping: v.ping }),
    drop: ["version", "ping", "identity"],
    wrong: { version: "one", ping: "5s", identity: "me" },
  },
  // The door's error answer to the live `initialize`: `not_granted` knocks, any other reason ends the
  // hello as refused, with one connect row that keeps the reason when it is a word. The Link keeps
  // its own stall and backoff path.
  refusal: {
    schema: Wire.refusal,
    from: door.initializing,
    text: (s, data) => [
      rpc({ id: handshakeIn(s).id, error: { code: -32000, message: "no", data } }),
    ],
    good: (p, [next, cmds], v) => {
      const word = /^[a-z_]{1,40}$/.test(v.reason) ? v.reason : "other";
      const knocks = v.reason === "not_granted";
      expect(handshakeIn(next), `the hello's outcome for ${v.reason}`).toMatchObject(
        knocks ? { _tag: "knocking", dial: 1 } : { _tag: "refused", dial: 1, reason: word },
      );
      expect(
        Arr.filter(Arr.map(cmds, recordIn), (r) => r?._tag === "connect"),
        `the connect rows for ${v.reason}`,
      ).toEqual(
        knocks ? [] : [{ _tag: "connect", dial: 1, result: "refused", reason: word, ms: 0 }],
      );
      expect(next.link, "the link keeps its own path").toEqual(p.link);
    },
    drop: ["reason"],
    wrong: { reason: 7 },
  },
  WaitingCode: {
    schema: Wire.code,
    from: door.knocking,
    text: (s, result) => [rpc({ id: handshakeIn(s).id, result })],
    good: (_p, [next], v) =>
      expect(next.link).toMatchObject({ _tag: "waiting_grant", code: v.code, until: v.until }),
    drop: ["code", "until"],
    wrong: { code: 7, until: "soon" },
  },
  Entries: {
    schema: Wire.entries,
    from: door.online,
    text: (s, result) => [rpc({ id: flightFor(s, "read").id, result }), 3],
    good: (p, after, v) =>
      sameAs(p, after, {
        ...Tag.cases.read_ok.make({}),
        id: flightFor(p, "read").id,
        dial: 1,
        value: v.entries,
        ms: 3,
      }),
    drop: ["entries"],
    wrong: { entries: "all" },
  },
  Opened: {
    schema: Wire.opened,
    from: door.opening,
    text: (s, result) => [rpc({ id: flightFor(s, "open").id, result }), 3],
    good: (p, after, v) =>
      sameAs(p, after, {
        ...Tag.cases.open_ok.make({}),
        id: flightFor(p, "open").id,
        dial: 1,
        value: v,
        ms: 3,
      }),
    drop: ["rev", "view"],
    wrong: { rev: "one" },
  },
  Sent: {
    schema: Wire.sent,
    from: door.sending,
    text: (s, result) => [rpc({ id: flightFor(s, "send").id, result }), 3],
    good: (p, after, v) =>
      sameAs(p, after, {
        ...Tag.cases.send_ok.make({}),
        id: flightFor(p, "send").id,
        dial: 1,
        value: v,
        ms: 3,
      }),
    drop: ["_tag"],
    wrong: { _tag: 7 },
  },
  "view.whole": {
    schema: Wire.whole,
    from: door.opening,
    sent: (v) => ({ pid: PID_A, type: "whole", ...v }),
    text: (_s, params) => [rpc({ method: "view.whole", params })],
    good: (p, after, v) =>
      sameAs(p, after, {
        ...Tag.cases.view.make({}),
        pid: PID_A,
        note: { pid: PID_A, type: "whole", ...v },
      }),
    drop: ["pid", "type"],
    wrong: { pid: 7, type: "other" },
  },
  // P18 slice 2: ledger.wait answers the rev it woke at; the window waits on its inbox once online.
  Woke: {
    schema: Wire.woke,
    from: door.online,
    text: (s, result) => [rpc({ id: flightFor(s, "wait").id, result }), 3],
    good: (p, after, v) =>
      sameAs(
        p,
        after,
        answerMsg({
          ...Tag.cases.wait_ok.make({}),
          id: flightFor(p, "wait").id,
          dial: 1,
          value: v,
          ms: 3,
        }),
      ),
    drop: ["rev"],
    wrong: { rev: "one" },
  },
  // P18 slice 2: process.monitor answers null; the window monitors before it opens.
  Monitored: {
    schema: Schema.Null,
    from: door.opening,
    text: (s, result) => [rpc({ id: flightFor(s, "monitor").id, result }), 3],
    good: (p, after) =>
      sameAs(
        p,
        after,
        answerMsg({
          ...Tag.cases.monitor_ok.make({}),
          id: flightFor(p, "monitor").id,
          dial: 1,
          value: null,
          ms: 3,
        }),
      ),
    drop: [],
    wrong: { watching: true },
  },
  "view.patch": {
    schema: Wire.patch,
    from: door.opening,
    sent: (v) => ({ pid: PID_A, type: "patch", patch: [], ...v }),
    text: (_s, params) => [rpc({ method: "view.patch", params })],
    good: (p, after, v) =>
      sameAs(p, after, {
        ...Tag.cases.view.make({}),
        pid: PID_A,
        note: { pid: PID_A, type: "patch", patch: [], ...v },
      }),
    drop: ["pid", "type"],
    wrong: { pid: 7, type: "other" },
  },
};

/** The params of a notice, or the result of an answer, with one field dropped or of the wrong type. */
const mutations = (family: Family, sent: Record<string, unknown>) => [
  ...Arr.map(family.drop, (k) =>
    Rec.fromEntries(Arr.filter(Rec.toEntries(sent), ([key]) => key !== k)),
  ),
  ...Arr.map(Rec.toEntries(family.wrong), ([k, v]) => ({ ...sent, [k]: v })),
];

/** JSON text, the only form a frame's value takes on the wire. */
const Json = Schema.fromJsonString(Schema.Unknown);

describe("P18 L10: every frame family the parent reads decodes or reaches its typed failure", () => {
  for (const [name, family] of Rec.toEntries(FAMILIES)) {
    it.prop(
      `format: ${name}, from its schema, reaches its handler, and with one field dropped or mistyped changes nothing`,
      { generated: Arbitrary.schema(family.schema) },
      ({ generated }) => {
        // The value as the window reads it after the wire: JSON cannot carry what a schema's
        // Arbitrary may make, such as `-0`, so the owner's Msg is built from the value JSON carries.
        const value = Schema.decodeSync(Json)(Schema.encodeSync(Json)(generated));
        const prev = family.from();
        // SAFETY: every family's schema but Monitored's decodes to an object; Monitored's
        // null has no `sent` and is only passed on as the frame's result.
        const sent = (family.sent ?? ((v) => v))(value as Record<string, unknown>);
        const [text, ms] = family.text(prev, sent);
        family.good(prev, door.frame(prev, text, ms), value);

        for (const bad of mutations(family, sent)) {
          const [badText, badMs] = family.text(prev, bad);
          expect(door.frame(prev, badText, badMs), `${name} took ${badText}`).toEqual([prev, []]);
        }

        return true;
      },
      { arbitrary: { seed: SEED, runs: 50 } },
    );
  }
});
