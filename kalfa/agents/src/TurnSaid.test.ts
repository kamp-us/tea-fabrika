import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";

import { NoSession, type TurnId } from "./index.ts";
import { memory, zero } from "./Ledger.test-support.ts";
import { reasons, type Wire } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import type { TurnOperation } from "./program.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { copy, older, quiet, rest, world } from "./ProgramTurnStart.test-support.ts";

const words = Schema.String;
const call = Schema.Literals(["one", "two", "three"]);
/** A harness may say which message a piece belongs to, or leave it out. */
const message = Schema.NullOr(Schema.Literals(["m1", "m2"]));
/** What a harness can say in a turn. A lost move is one that no row can hold. */
const Move = Schema.TaggedUnion({
  text: { words, message },
  silence: { message },
  thought: { words },
  picture: {},
  link: {},
  file: {},
  usage: {},
  call: { call },
  progress: { call },
  ask: { call },
  lost: { what: Schema.Literals(["words", "call"]) },
});
type Move = typeof Move.Type;
const moves = Schema.Array(Move).check(Schema.isMaxLength(12));
const reason = Schema.Literals(["end_turn", ...reasons.filter((r) => r !== "end_turn")]);

const marker = "private-words";
const unsaved = {
  words: `"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"${marker}"}`,
  call: `"sessionUpdate":"tool_call","toolCallId":"${marker}","title":"${marker}"`,
};
const play = (wire: Wire, remote: string, list: readonly Move[]) => {
  for (const [i, move] of list.entries())
    Move.match(move, {
      text: ({ words: text, message: messageId }) =>
        wire.notify({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: marker + text },
          ...(messageId === null ? {} : { messageId }),
        }),
      silence: ({ message: messageId }) =>
        wire.notify({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "" },
          messageId,
        }),
      usage: () => wire.notify({ sessionUpdate: "usage_update", used: i, size: i }),
      thought: ({ words: text }) =>
        wire.notify({
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: marker + text },
        }),
      picture: () =>
        wire.notify({
          sessionUpdate: "agent_message_chunk",
          content: { type: "image", data: "AA==", mimeType: "image/png" },
        }),
      link: () =>
        wire.notify({
          sessionUpdate: "agent_message_chunk",
          content: { type: "resource_link", name: "a", uri: "file:///a" },
        }),
      file: () =>
        wire.notify({
          sessionUpdate: "agent_message_chunk",
          content: { type: "resource", resource: { uri: "file:///a", text: marker } },
        }),
      call: ({ call: toolCallId }) =>
        wire.notify({ sessionUpdate: "tool_call", toolCallId, title: toolCallId }),
      progress: ({ call: toolCallId }) =>
        wire.notify({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" }),
      ask: ({ call: toolCallId }) =>
        wire.request("ask-" + i, {
          toolCall: { toolCallId },
          options: [{ kind: "allow_once", name: "yes", optionId: "yes" }],
        }),
      lost: ({ what }) =>
        wire.raw(
          () =>
            `{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"${remote}","update":{${unsaved[what]},"_meta":{"n":1e999}}}}`,
        ),
    });
};
/** An embedded file has words of its own, and this read leaves them out. Only one after the last
 * tool call is part of the last message.
 * A call starts at the first word about it. Later words about the same call start nothing. */
const expected = (list: readonly Move[]) => {
  const named = (move: Move) => ("call" in move ? move.call : undefined);
  const start = list.findLastIndex(
    (move, i) => named(move) !== undefined && list.findIndex((m) => named(m) === named(move)) === i,
  );
  const last = list.slice(start + 1);
  /** Whether this piece is known to start another message than the pieces before it. */
  const starts = (move: Move & { _tag: "text" }, i: number) => {
    const before = last.slice(0, i);
    const piece = before.findLastIndex((m) => m._tag === "text");
    if (piece < 0) return false;
    const named = before.findLast((m) => m._tag === "text" && m.message !== null);
    if (move.message !== null && named?._tag === "text") return named.message !== move.message;
    return before.slice(piece).some((m) => m._tag === "thought");
  };
  return {
    text: last
      .map((move, i) =>
        move._tag === "text" ? (starts(move, i) ? "\n\n" : "") + marker + move.words : "",
      )
      .join(""),
    whole: !list.some((move) => move._tag === "lost") && !last.some((move) => move._tag === "file"),
  };
};
const wait = { _tag: "wait", after: { pauses: zero, turns: zero, budgets: zero } } as const;

for (const begin of ["call", "ask", "progress"] as const)
  it.effect.prop(
    "C5 the last message is the text after the last tool call, and says when a piece is missing: a call first named by its " +
      begin,
    { ...inputs, moves, late: call, words, message, next: moves, reason, restart: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        let wake: (() => void) | undefined;
        w.paid.parts.changed = () =>
          Effect.callback<void>((resume) => {
            wake = () => resume(Effect.void);
          });
        w.paid.parts.decide = () => Effect.succeed(wait);
        const one = yield* w.life({ exited: () => false });
        const first = yield* w.send();
        yield* reach("a wait for news", () => wake !== undefined);
        expect(yield* one.host.said(first)).toBeUndefined();
        w.paid.parts.decide = () => Effect.succeed({ _tag: "yes" });
        wake?.();
        const wire = yield* w.next;
        // Every turn ends with a word about a call that was made before the last text.
        const list: readonly Move[] = [
          ...draw.moves,
          { _tag: "text", words: draw.words, message: draw.message },
          { _tag: begin, call: draw.late },
          { _tag: "text", words: draw.words, message: draw.message },
          { _tag: "progress", call: draw.late },
        ];
        play(wire, w.p.remote, list);
        yield* rest;
        expect(yield* one.host.said(first)).toBeUndefined();
        yield* w.answer(wire, { stopReason: draw.reason });
        yield* w.hears(first);
        const told = { how: "ended", reason: draw.reason, ...expected(list) };
        expect(yield* one.host.said(first)).toStrictEqual(told);
        const second = yield* w.send();
        const later = yield* w.next;
        play(later, w.p.remote, draw.next);
        yield* w.answer(later);
        yield* w.hears(second);
        let { host } = one;
        if (draw.restart) {
          yield* one.crash;
          ({ host } = yield* w.life());
        }
        expect(yield* host.said(first)).toStrictEqual(told);
        expect(yield* host.said(second)).toStrictEqual({
          how: "ended",
          reason: "end_turn",
          ...expected(draw.next),
        });
        // Only this read has the words, and nothing about a lost piece is in the book.
        expect(inspect([w.errors, w.replies, w.paid.reports], { depth: 20 })).not.toContain(marker);
        const marks = (yield* all(w.local)).filter((row) => row.type === "whole");
        expect(marks.map((row) => row.body)).toEqual(
          [list, draw.next].filter((l) => l.every((m) => m._tag !== "lost")).map(() => ({})),
        );
      }).pipe(Effect.provide(services)),
    runs,
  );

for (const piece of ["file", "link", "picture"] as const)
  it.effect.prop(
    "C5 a file inside the last message is words left out, and a link or a picture is not: " + piece,
    { ...inputs, words, before: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const { host } = yield* w.life();
        const reference = yield* w.send();
        const wire = yield* w.next;
        const text: Move = { _tag: "text", words: draw.words, message: null };
        const call: Move = { _tag: "call", call: "one" };
        play(
          wire,
          w.p.remote,
          draw.before ? [{ _tag: piece }, call, text] : [call, { _tag: piece }, text],
        );
        yield* w.answer(wire);
        yield* w.hears(reference);
        expect(yield* host.said(reference)).toMatchObject({
          text: marker + draw.words,
          whole: piece !== "file" || draw.before,
        });
      }).pipe(Effect.provide(services)),
    runs,
  );

/** How the last piece follows those before it, and whether that says it starts a new message. The
 * thought comes right before the last piece. */
const pairs = {
  "two ids": { ids: ["m1", "m2"], thought: false, apart: true },
  "two ids and a thought": { ids: ["m1", "m2"], thought: true, apart: true },
  "one id": { ids: ["m1", "m1"], thought: false, apart: false },
  "one id and a thought": { ids: ["m1", "m1"], thought: true, apart: false },
  "no id": { ids: [null, null], thought: false, apart: false },
  "no id and a thought": { ids: [null, null], thought: true, apart: true },
  "an id on the first alone": { ids: ["m1", null], thought: false, apart: false },
  "an id on the second alone": { ids: [null, "m1"], thought: false, apart: false },
  "two ids around a piece with none": { ids: ["m1", null, "m2"], thought: false, apart: true },
  "one id around a piece with none": { ids: ["m1", null, "m1"], thought: false, apart: false },
} as const;
for (const [how, { ids, thought, apart }] of Object.entries(pairs))
  it.effect.prop(
    "C5 two messages stand apart, and the pieces of one join byte for byte: " + how,
    {
      ...inputs,
      first: words,
      second: words,
      between: Schema.Array(Schema.Literals(["usage", "progress", "silence", "picture", "link"])),
    },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const { host } = yield* w.life();
        const reference = yield* w.send();
        const wire = yield* w.next;
        const between = draw.between.map((kind): Move => {
          if (kind === "progress") return { _tag: kind, call: "one" };
          return kind === "silence" ? { _tag: kind, message: ids[0] } : { _tag: kind };
        });
        const pause: Move = { _tag: "thought", words: "" };
        play(wire, w.p.remote, [
          { _tag: "text", words: "", message: "m2" },
          { _tag: "call", call: "one" },
          pause,
          ...ids.slice(0, -1).map((id): Move => ({ _tag: "text", words: draw.first, message: id })),
          ...between,
          ...(thought ? [pause] : []),
          { _tag: "text", words: draw.second, message: ids.at(-1) ?? null },
          pause,
          { _tag: "silence", message: null },
        ]);
        yield* w.answer(wire);
        yield* w.hears(reference);
        const before = (marker + draw.first).repeat(ids.length - 1);
        expect(yield* host.said(reference)).toMatchObject({
          text: before + (apart ? "\n\n" : "") + marker + draw.second,
          whole: true,
        });
      }).pipe(Effect.provide(services)),
    runs,
  );

it.effect.prop(
  "C5 a crash right after the ending is saved loses nothing of what is said about it",
  { ...inputs, moves, reason },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const one = yield* w.life({ at: "after ended" });
      const reference = yield* w.send();
      const wire = yield* w.next;
      play(wire, w.p.remote, draw.moves);
      yield* w.answer(wire, { stopReason: draw.reason });
      yield* one.reached;
      yield* one.crash;
      const two = yield* w.life();
      expect(yield* two.host.said(reference)).toBeUndefined();
      yield* two.again;
      yield* w.hears(reference);
      expect(yield* two.host.said(reference)).toStrictEqual({
        how: "ended",
        reason: draw.reason,
        ...expected(draw.moves),
      });
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "C5 a book from before this read shows its words and never calls them whole",
  { ...inputs, moves, reason },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      yield* w.life();
      const reference = yield* w.send();
      const wire = yield* w.next;
      play(wire, w.p.remote, draw.moves);
      yield* w.answer(wire, { stopReason: draw.reason });
      yield* w.hears(reference);
      const old = yield* memory();
      yield* copy(old, older(yield* all(w.local), ["whole"]));
      const { host } = yield* w.life({ book: old });
      expect(yield* host.said(reference)).toStrictEqual({
        how: "ended",
        reason: draw.reason,
        text: expected(draw.moves).text,
        whole: false,
      });
    }).pipe(Effect.provide(services)),
  runs,
);

for (const how of ["malformed", "stuck", "refused", "stuck after a crash"] as const)
  it.effect.prop(
    "C5 an end with no answer carries no words, and is told without access: " + how,
    { ...inputs, moves, restart: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const one = yield* w.life();
        if (how === "refused") w.paid.parts.decide = () => Effect.succeed({ _tag: "no" });
        const reference = yield* w.send();
        let { host } = one;
        if (how !== "refused") {
          const wire = yield* w.next;
          play(wire, w.p.remote, draw.moves);
          yield* rest;
          if (how === "stuck after a crash") {
            yield* one.crash;
            const two = yield* w.life({ exited: () => true });
            ({ host } = two);
            expect(yield* host.said(reference)).toBeUndefined();
            yield* two.again;
          } else yield* w.answer(wire, how === "stuck" ? "reject" : {});
        }
        yield* w.hears(reference);
        yield* quiet;
        const told = { how: how === "stuck after a crash" ? "stuck" : how };
        expect(yield* host.said(reference)).toStrictEqual(told);
        w.grants.access = false;
        expect(yield* host.said(reference)).toStrictEqual(told);
      }).pipe(Effect.provide(services)),
    runs,
  );

const closes = ["access", "delivery", "caller", "a stop", "a stop before a restart"] as const;
for (const lost of closes)
  it.effect.prop(
    "C5 the words need the access their turn had: " + lost,
    { ...inputs, moves },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const one = yield* w.life();
        let { host } = one;
        const reference = yield* w.send();
        const wire = yield* w.next;
        play(wire, w.p.remote, draw.moves);
        yield* w.answer(wire);
        yield* w.hears(reference);
        expect(yield* host.said(reference)).toMatchObject({ how: "ended" });
        if (lost === "access") w.grants.access = false;
        else if (lost === "caller") w.access.caller = "somebody else";
        else if (lost === "delivery") {
          const { delivery } = w.calls.find((c) => c.reference !== reference) ?? w.calls[0]!;
          w.access.delivery = (delivery + "-other") as typeof delivery;
        } else {
          yield* host.provider.retire(w.origin.start, "stop");
          if (lost === "a stop before a restart") {
            yield* one.crash;
            ({ host } = yield* w.life());
          }
        }
        expect(yield* Effect.flip(host.said(reference))).toMatchObject({ _tag: "NoSession" });
        expect(inspect(w.errors, { depth: 20 })).not.toContain(marker);
      }).pipe(Effect.provide(services)),
    runs,
  );

for (const when of ["waits", "runs"] as const)
  it.effect.prop(
    "C5 a stopped agent leaves nobody waiting for its words: a turn that " + when,
    { ...inputs, restart: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const one = yield* w.life();
        let { host } = one;
        if (when === "waits") w.paid.parts.decide = () => Effect.succeed(wait);
        const reference = yield* w.send();
        if (when === "runs") yield* w.next;
        else yield* reach("the ask", () => w.paid.asks.length > 0);
        yield* rest;
        expect(yield* host.said(reference)).toBeUndefined();
        yield* host.provider.retire(w.origin.start, "stop");
        if (draw.restart) {
          yield* one.crash;
          ({ host } = yield* w.life());
        }
        expect(yield* Effect.flip(host.said(reference))).toMatchObject({ _tag: "NoSession" });
      }).pipe(Effect.provide(services)),
    runs,
  );

it.effect.prop(
  "C5 only a prompt that was asked here has a last message",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { host } = yield* w.life();
      const others = [
        yield* w.send({ _tag: "config", model: "any" }),
        yield* w.send({ _tag: "cancel", turn: "turn" as TurnId }),
        crypto.randomUUID(),
        draw.text,
      ];
      yield* quiet;
      for (const reference of others)
        expect(yield* Effect.flip(host.said(reference))).toMatchObject({ _tag: "NoSession" });
    }).pipe(Effect.provide(services)),
  runs,
);

for (const other of ["nothing", "text", "job", "caller"] as const)
  it.effect.prop(
    "C5 a damaged row that names another session gives none of its words: another " + other,
    { ...inputs, words },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        yield* w.life();
        const reference = yield* w.send();
        const wire = yield* w.next;
        play(wire, w.p.remote, [{ _tag: "text", words: draw.words, message: null }]);
        yield* w.answer(wire);
        yield* w.hears(reference);
        const rows = yield* all(w.local);
        const from = rows.find((row) => row.stream.startsWith("session/"))!.stream;
        const session = crypto.randomUUID();
        /** The same turn in another session. One thing about it is not this turn's. */
        const others = rows
          .filter((row) => row.stream === from)
          .map((row) => {
            const body = structuredClone(Object(row.body));
            if (body.session?.id) body.session.id = session;
            if (other !== "nothing" && other in body) body[other] += "-other";
            return { ...row, stream: "session/" + session, body };
          });
        const damaged = yield* memory();
        yield* copy(damaged, [
          ...rows.map((row) =>
            row.stream === "agents/sessions"
              ? { ...row, body: { ...Object(row.body), session } }
              : row,
          ),
          ...others,
        ]);
        const { host } = yield* w.life({ book: damaged });
        const said = yield* Effect.exit(host.said(reference));
        // Without a difference the row reads well, so the difference alone keeps the words back.
        if (other === "nothing")
          expect(said).toMatchObject({ value: { text: marker + draw.words } });
        else expect(said).toEqual(Exit.fail(new NoSession()));
      }).pipe(Effect.provide(services)),
    runs,
  );

/** A worker whose host knows which step got the request, whoever may start a turn right now. */
const handing = Effect.fnUntraced(function* (draw: Parameters<typeof world>[0]) {
  const w = yield* world(draw);
  const is: {
    may: boolean;
    delivery?: TurnOperation["delivery"];
    start?: typeof w.origin.start;
  } = { may: false };
  const { host } = yield* w.life({
    changes: {
      lookup: (input) =>
        Effect.suspend(() =>
          is.delivery === undefined
            ? new NoSession()
            : Effect.map(w.callbacks.lookup(input), (known) => ({
                ...known,
                delivery: is.delivery!,
                start: is.start ?? known.start,
              })),
        ),
      authorize: (origin) => (is.may ? Effect.succeed(origin.work) : new NoSession()),
    },
  });
  const reference = yield* w.send();
  yield* reach("the hand-over", () => w.calls.length > 0);
  yield* quiet;
  const call = w.calls[0]!;
  if (call._tag !== "prompt") throw new Error("not a prompt");
  return { ...w, is, host, reference, call };
});

it.effect.prop(
  "A24 only the delivery that was issued can have its prompt refused",
  { ...inputs, forge: Schema.Literals(["delivery", "agent", "reference", "start"]) },
  (draw) =>
    Effect.gen(function* () {
      const w = yield* handing(draw);
      const before = yield* all(w.local);
      w.is.delivery = w.call.delivery;
      const forged = {
        delivery: { delivery: (w.call.delivery + "-other") as typeof w.call.delivery },
        agent: { agent: (w.call.agent + "-other") as typeof w.call.agent },
        reference: { reference: crypto.randomUUID() },
        start: {},
      }[draw.forge];
      // The host knows this one from another start of the agent.
      if (draw.forge === "start") w.is.start = (w.origin.start + "-other") as typeof w.origin.start;
      expect(yield* w.host.provider.call({ ...w.call, ...forged })).toBe(false);
      yield* quiet;
      expect(yield* all(w.local)).toEqual(before);
      expect(yield* w.host.said(w.reference)).toBeUndefined();
      delete w.is.start;
      w.is.may = true;
      expect(yield* w.host.provider.call(w.call)).toBe(true);
      yield* w.answer(yield* w.next);
      yield* w.hears(w.reference);
      expect(yield* w.host.said(w.reference)).toMatchObject({ how: "ended" });
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A24 a prompt refused at its hand-over stays refused though access is back before anyone hears",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let may = true;
      const { host } = yield* w.life({
        changes: {
          authorize: (origin, action, as) =>
            may ? w.callbacks.authorize(origin, action, as) : new NoSession(),
        },
      });
      const first = yield* w.send();
      const wire = yield* w.next;
      yield* rest;
      may = false;
      const second = yield* w.send(undefined, { ...w.work, job: "second" });
      yield* reach("the second hand-over", () => w.calls.some((c) => c.reference === second));
      yield* rest;
      may = true;
      yield* w.answer(wire);
      yield* w.hears(first);
      yield* quiet;
      expect(w.told(second)).toEqual(["refused"]);
      expect(yield* host.said(second)).toEqual({ how: "refused" });
      expect(w.prompts()).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A24 a new worker's first hand-over is refused for good though access is back at once",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let refused = 0;
      const { host } = yield* w.life({
        changes: {
          authorize: (origin, action, as) =>
            Effect.suspend(() =>
              refused++ === 0 ? new NoSession() : w.callbacks.authorize(origin, action, as),
            ),
        },
      });
      const reference = yield* w.send();
      yield* w.hears(reference);
      yield* quiet;
      expect(w.told(reference)).toEqual(["refused"]);
      expect(yield* host.said(reference)).toEqual({ how: "refused" });
      expect(w.prompts()).toEqual([]);
      expect(w.paid.asks).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);
