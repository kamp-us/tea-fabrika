import { expect, it } from "@effect/vitest";
import { EntryId, type LedgerMiddleware, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Cause, Context, Deferred, Effect, Fiber, Layer, Result, type Schema } from "effect";
import { WebCrypto } from "effect/crypto";

import { failureOf, inboxOf, traceSlot } from "../InboxLedger.test-support.ts";
import { Process, Program } from "../index.ts";
import { deliveryOf } from "../internal/ledgerInbox.ts";
import { server } from "../mcp/index.ts";
import { answer, connect, draws, refused, review, taken } from "../mcp/Server.test-support.ts";
import { byteDraws, knownCrypto, uuidFrom } from "../Step.test-support.ts";
import { admissions } from "../view.ts";
import { inbox } from "./index.ts";

const declaration = review("review");
const implementation = Program.implement(declaration, {
  inputs: { note: () => Effect.void },
  outputs: () => Effect.succeed({ count: 1 }),
});
const id = () => Process.Id.make(crypto.randomUUID());
const setup = Effect.fnUntraced(function* (
  name: string,
  line: number,
  crypto: Crypto = globalThis.crypto,
  prior: { mcp?: Schema.Json } = {},
) {
  const program = yield* Effect.fromResult(Program.bind({ declaration, implementation }));
  const policy = { allow: true };
  const checks = admissions([program], {
    writer: (e) => (e.type === "addressed" && !policy.allow ? Result.fail("denied") : Result.void),
  });
  const ledger = Context.get(
    yield* Layer.build(
      MemoryLedger.layer(undefined, checks.list).pipe(Layer.provide(checks.layer)),
    ),
    RemoteLedger,
  );
  const to = {
    name: Process.Name.make(name),
    computer: Process.Place.make("local-" + name),
    room: "room-" + name,
    id: id(),
  };
  const issuer = id();
  const sender = [{ agent: name }, { person: name + "-owner" }];
  const identity = { _tag: "stamped", senders: sender };
  const metadata = { identity, trace: traceSlot(line), other: { line } };
  const stamp = (from: typeof sender) =>
    Effect.sync((): LedgerMiddleware.Stamp => {
      expect(from).toBe(sender);
      return (entry) => ({
        ...entry,
        metadata: { ...metadata, ...prior, identity: { ...identity, senders: from } },
      });
    });
  const destination = { ledger, to, issuer, stamp };
  const send = inbox(declaration, destination);
  const client = yield* connect(
    yield* server(declaration, {
      send: (...args) => send(...args).pipe(Effect.provideService(WebCrypto.WebCrypto, crypto)),
      sender,
      check: (from) => Effect.succeed(from === sender),
      read: () => Effect.succeed({ count: line }),
    }),
  );
  let n = 0;
  const fact = (_tag: string, more: Record<string, Schema.Json>) =>
    ledger.append("processes/" + name, EntryId.make("fact-" + n++), {
      type: _tag,
      body: { _tag, ...more },
    });
  const pid = "pid-" + name;
  const start = Effect.fnUntraced(function* (target: typeof to.id) {
    const fields = {
      process: name,
      id: target,
      place: to.computer,
      program: "review",
      journal: name + "#" + target,
    };
    yield* fact("starting", {
      ...fields,
      request: JSON.stringify(["app", target]),
      room: to.room,
      shutdown: 0,
    });
    yield* fact("started", { ...fields, pid });
  });
  yield* start(to.id);
  const message = { _tag: "note", data: { line } } as const;
  const args = { data: { line: String(line) } };
  const call = (_meta: Record<string, Schema.Json>) =>
    client.callTool({ name: "note", arguments: args, _meta });
  return {
    to,
    issuer,
    policy,
    sender,
    destination,
    metadata,
    client,
    send,
    message,
    call,
    fact,
    start,
    pid,
    entries: inboxOf(ledger, name),
  };
});

it.effect.prop(
  "S5 admission commits one stamped addressed input before success",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      for (const name of [draw.name, draw.name + "b"]) {
        const w = yield* setup(name, draw.line);
        const { to, sender, message, issuer, metadata, destination } = w;
        const { ledger } = destination;
        answer(yield* w.client.callTool({ name: "read", arguments: {} }), {
          ...taken,
          output: { count: String(draw.line) },
        });
        w.policy.allow = false;
        answer(yield* w.call({}), refused("not_allowed"));
        w.policy.allow = true;
        for (const slots of [
          {},
          { identity: { _tag: "stamped", senders: [] } },
          { identity: { _tag: "direct", senders: sender } },
        ]) {
          const stamp = () =>
            Effect.succeed<LedgerMiddleware.Stamp>((entry) => ({ ...entry, metadata: slots }));
          expect(
            yield* Effect.flip(inbox(declaration, { ...destination, stamp })(sender, message, {})),
          ).toBe("not_allowed");
        }
        const broke = failureOf("StorageFailed");
        const failed = inbox(declaration, {
          ...destination,
          ledger: { ...ledger, append: () => Effect.fail(broke) },
        });
        expect(
          yield* Effect.flip(Effect.sandbox(failed(sender, message, {}))).pipe(
            Effect.map(Cause.findDefect),
          ),
        ).toMatchObject({ success: { _tag: "ProgramUnavailable", reason: broke } });
        const gate = yield* Deferred.make<void>();
        const entered = yield* Deferred.make<void>();
        const blocked = inbox(declaration, {
          ...destination,
          ledger: {
            ...ledger,
            append: (...args) =>
              Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(gate)),
                Effect.andThen(ledger.append(...args)),
              ),
          },
        });
        const fiber = yield* Effect.forkChild(blocked(sender, message, {}));
        yield* Deferred.await(entered);
        expect(fiber.pollUnsafe()).toBeUndefined();
        expect(yield* w.entries).toEqual([]);
        yield* Deferred.succeed(gate, undefined);
        yield* Fiber.join(fiber);
        const [entry] = yield* w.entries;
        const encoded = { _tag: "note", data: { line: String(draw.line) } };
        expect(entry!.type).toBe("addressed");
        expect(entry!.body).toEqual({
          to,
          send: { issuer, local: entry!.id },
          senders: sender,
          message: encoded,
        });
        expect(entry!.metadata).toEqual(metadata);
        expect(deliveryOf(entry!)).toMatchObject({ id: entry!.id, json: encoded, metadata });
        yield* w.fact("released", { process: name, id: to.id });
        yield* w.start(id());
        answer(yield* w.call({ sender: "other", to: name }), refused("no_process"));
        expect(yield* w.entries).toHaveLength(1);
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 5 } },
);

it.effect.prop(
  "S5 pending restart keeps its id, owed restart accepts and a final end refuses",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      for (const decision of ["owed", "ended"]) {
        const w = yield* setup(draw.name, draw.line);
        const { pid, destination } = w;
        yield* w.fact("exited", { pid, reason: { _tag: "defect", class: "Fault" }, down: true });
        const waiting = yield* Deferred.make<void>();
        const ids: string[] = [];
        const ledger = RemoteLedger.of({
          ...destination.ledger,
          append: (s, key, e, o) => {
            ids.push(key);
            return destination.ledger.append(s, key, e, o);
          },
          wait: (...args) =>
            Deferred.succeed(waiting, undefined).pipe(
              Effect.andThen(destination.ledger.wait(...args)),
            ),
        });
        const send = inbox(declaration, { ...destination, ledger });
        const running = yield* Effect.forkChild(Effect.result(send(w.sender, w.message, {})));
        yield* Deferred.await(waiting);
        expect(yield* w.entries).toEqual([]);
        yield* w.fact(decision, { pid });
        const result = yield* Fiber.join(running);
        expect(new Set(ids).size).toBe(1);
        if (decision === "ended") {
          expect(result).toMatchObject({ _tag: "Failure", failure: { _tag: "NoProcess" } });
          expect(yield* w.entries).toEqual([]);
        } else {
          expect(result._tag).toBe("Success");
          answer(yield* w.call({}), taken);
          expect(yield* w.entries).toHaveLength(2);
        }
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 5 } },
);

it.effect.prop(
  "S6 each repeat draws a fresh id and saves only recognized string metadata",
  { draw: draws, chunks: byteDraws },
  ({ draw, chunks }) =>
    Effect.gen(function* () {
      const key = "claudecode/toolUseId";
      const a = { callId: draw.text },
        b = { [key]: draw.text };
      const distinct = { callId: draw.text, [key]: draw.text + "-tool" };
      const cases: Array<[Record<string, Schema.Json>, Record<string, string> | undefined]> = [
        [{}, undefined],
        [a, a],
        [a, a],
        [b, b],
        [distinct, distinct],
        [
          { ...a, ...b },
          { ...a, ...b },
        ],
        [
          { callId: "", [key]: "" },
          { callId: "", [key]: "" },
        ],
        [{ callId: false, [key]: null }, undefined],
        [{ ...a, [key]: 1 }, a],
        [{ callId: [], ...b }, b],
        [{ sender: "bad", to: "bad", extra: draw.text }, undefined],
      ];
      const draws = cases.map((_, i) => [i, ...chunks[i % chunks.length]!.slice(1)]);
      for (const prior of [{}, { mcp: { callId: draw.tag, [key]: draw.name, old: true } }]) {
        const w = yield* setup(draw.name, draw.line, knownCrypto(draws), prior);
        for (const [meta] of cases) answer(yield* w.call(meta), taken);
        const entries = yield* w.entries;
        expect(entries.map((e) => e.id)).toEqual(draws.map(uuidFrom));
        for (const [i, e] of entries.entries()) {
          const slot = cases[i]![1];
          expect(e.metadata).toEqual(
            slot === undefined ? w.metadata : { ...w.metadata, mcp: slot },
          );
          expect(e.body).toEqual({
            to: w.to,
            send: { issuer: w.issuer, local: e.id },
            senders: w.sender,
            message: { _tag: "note", data: { line: String(draw.line) } },
          });
        }
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 5 } },
);
