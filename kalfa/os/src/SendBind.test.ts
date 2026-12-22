import { expect, it } from "@effect/vitest";
import { type Entry, Ledger, StorageFailed } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Redacted, Schema } from "effect";

import { delivery } from "./node.test-support.ts";
import { id, lab, read, wrap } from "./Send.test-support.ts";
import { Decision } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Draw = { id: number; word: number; order: boolean };
type Lab = Effect.Success<ReturnType<typeof lab>>;

/** One accepted send to a job, the messages that differ from it, and a way to bind as any caller. */
const accepted = Effect.fnUntraced(function* (draw: Draw) {
  const f = yield* lab(draw);
  const version = "version" + draw.word;
  const { to } = yield* f.start("public", "text", version);
  const args = { a: draw.id, b: draw.word };
  const list = [draw.id, draw.id + 1];
  const stored = { _tag: "work", args, list };
  const senders = draw.order ? ([f.guest, f.host] as const) : ([f.guest] as const);
  const sender = yield* f.install(senders);
  const answer = yield* sender.run(sender.p.submit(to, f.local, stored));
  if (!Decision.guards.accepted(answer)) return yield* Effect.die(new Error("not accepted"));
  const right = { recipient: to.id, program: "text", version };
  const bind = (
    { p }: Pick<Lab, "p">,
    input: Schema.Json,
    caller: {
      recipient: typeof Process.Id.Type | undefined;
      program: string;
      version: string;
    } = right,
  ) =>
    p
      .bind(caller.program, caller.version, delivery(answer.entry), input)
      .pipe(Effect.provideService(ProcessLedger.Recipient, caller.recipient));
  const different: Readonly<Record<string, Schema.Json>> = {
    "an extra key": { ...stored, more: draw.id },
    "an extra nested key": { ...stored, args: { ...args, more: null } },
    "a missing key": { _tag: stored._tag, args },
    "a missing nested key": { ...stored, args: { a: args.a } },
    "a changed value": { ...stored, args: { ...args, a: args.a + 1 } },
    "a reversed list": { ...stored, list: list.toReversed() },
    "a string": JSON.stringify(stored),
    null: null,
  };
  return { ...f, senders, stored, different, right, bind };
});

it.effect.prop(
  "SB1 bind takes only the stored message, and says invalid for any other and denied for any other caller",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { install, neighbor, senders, stored, different, right, bind } = yield* accepted(draw);
      const host = yield* install([yield* neighbor]);
      const { _tag, args, list } = stored;
      const reordered = { list, args: { b: args.b, a: args.a }, _tag };
      for (const [name, input] of Object.entries({ stored, reordered }))
        expect((yield* bind(host, input)).senders, name).toEqual(senders);
      for (const [name, input] of Object.entries(different))
        expect((yield* Effect.flip(bind(host, input))).reason, name).toBe("invalid");
      const strangers = {
        "another recipient": { ...right, recipient: id() },
        "no recipient": { ...right, recipient: undefined },
        "another program": { ...right, program: "other" },
        "another version": { ...right, version: right.version + "x" },
      };
      for (const [who, caller] of Object.entries(strangers))
        for (const [name, input] of Object.entries({ stored, ...different }))
          expect(
            (yield* Effect.flip(bind(host, input, caller))).reason,
            who + " with " + name,
          ).toBe("denied");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB2 bind says unavailable when the Ledger is down or the stored message no longer matches its receipt",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* accepted(draw);
      const { ledger, install, guest, computer, project, inbox, stored, different, bind } = f;
      const outages = {
        fails: Effect.fail(new StorageFailed({ cause: Redacted.make(new Error("down")) })),
        dies: Effect.die(new Error("down")),
      };
      for (const [how, outage] of Object.entries(outages))
        for (const nth of [1, 2, 3]) {
          let calls = 0;
          const down = Ledger.of({
            ...ledger,
            transaction: (step) =>
              Effect.suspend(() => (++calls === nth ? outage : ledger.transaction(step))),
          });
          const host = yield* install([guest], down, computer, project, true);
          // The message is compared after the second transaction, so only the right one reaches the third.
          for (const [name, input] of Object.entries(
            nth < 3 ? { stored, ...different } : { stored },
          )) {
            const at = `the Ledger ${how} at ${nth}, given ${name}`;
            calls = 0;
            expect((yield* Effect.flip(bind(host, input))).reason, at).toBe("unavailable");
            expect(calls, at).toBe(nth);
          }
        }
      for (const [name, message] of Object.entries(different)) {
        const alter = (entry: Entry): Entry => ({
          ...entry,
          body: { ...Schema.decodeUnknownSync(Schema.JsonObject)(entry.body), message },
        });
        const altered = wrap(ledger, (tx) => ({
          ...tx,
          get: (stream, key) =>
            stream === inbox ? Option.map(tx.get(stream, key), alter) : tx.get(stream, key),
        }));
        const host = yield* install([guest], altered, computer, project, true);
        for (const [given, input] of Object.entries({ original: stored, altered: message }))
          expect(
            (yield* Effect.flip(bind(host, input))).reason,
            `stored as ${name}, given the ${given}`,
          ).toBe("unavailable");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB3 bind says invalid when the entry carries another sender's stamp, and unauthenticated once its sender lost access",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* accepted(draw);
      const { ledger, install, computer, project, inbox, senders, stored, bind, revoke } = f;
      const neighbor = yield* f.neighbor;
      // The neighbor is the guest's other key, so the same reader. The host is another person.
      const stamps = { "another sender": [f.host], "one sender more": [...senders, f.host] };
      for (const [name, chain] of Object.entries(stamps)) {
        const stamped = wrap(ledger, (tx) => ({
          ...tx,
          get: (stream, key) =>
            stream === inbox
              ? Option.map(tx.get(stream, key), (entry) => ({
                  ...entry,
                  metadata: { ...entry.metadata, identity: { _tag: "stamped", senders: chain } },
                }))
              : tx.get(stream, key),
        }));
        const host = yield* install([neighbor], stamped, computer, project, true);
        expect((yield* Effect.flip(bind(host, stored))).reason, name).toBe("invalid");
      }
      const host = yield* install([neighbor]);
      expect((yield* bind(host, stored)).senders).toEqual(senders);
      yield* revoke;
      expect((yield* Effect.flip(bind(host, stored))).reason).toBe("unauthenticated");
    }).pipe(Effect.scoped),
  depth,
);

/** One accepted send by the guest to a job in a room of its own, which the guest may use until `lose`. */
const teamed = Effect.fnUntraced(function* (draw: Draw) {
  const f = yield* lab(draw);
  const room = "team" + draw.word;
  yield* f.add("public", room, room, "own");
  yield* f.setup(room);
  yield* f.grant(room, "reader");
  yield* f.grant(room, "user");
  const { to } = yield* f.start(room, "text", "version");
  const stored = { _tag: "work", id: draw.id };
  const sender = yield* f.install([f.guest]);
  const answer = yield* sender.run(sender.p.submit(to, f.local, stored));
  if (!Decision.guards.accepted(answer)) return yield* Effect.die(new Error("not accepted"));
  const { p } = yield* f.install([yield* f.neighbor]);
  const bind = p
    .bind("text", "version", delivery(answer.entry), stored)
    .pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
  const lose = f.grant(room, "user", f.them, "Delete");
  return { ...f, bind, lose, regain: f.grant(room, "user") };
});

it.effect.prop(
  "SB4 bind says denied when its sender's key still works but its use of a private room is gone, and binds again once it is back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { guest, bind, lose, regain } = yield* teamed(draw);
      expect((yield* bind).senders).toEqual([guest]);
      yield* lose;
      expect((yield* Effect.flip(bind)).reason).toBe("denied");
      yield* regain;
      expect((yield* bind).senders).toEqual([guest]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "SB5 an answer whose sender lost use of the room after bind fails denied and saves nothing, so it can be sent again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { ledger, bind, lose } = yield* teamed(draw);
      const { answer } = yield* bind;
      const before = yield* read(ledger);
      yield* lose;
      for (const _again of [1, 2])
        expect((yield* Effect.flip(answer("token" + draw.word, null))).reason).toBe("denied");
      expect(yield* read(ledger)).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);
