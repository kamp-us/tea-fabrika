import { expect, it } from "@effect/vitest";
import { AgentId } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger, StorageFailed } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Cause, Effect, Fiber, Option, Redacted, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";

import { TurnId } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { handshake, hold, peer } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { all, fixture, settle, until } from "./ProgramTurn.test-support.ts";

it.effect.prop(
  "T3 an uncertain claim blocks the queue and a durable end survives a lost receipt",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const held = hold();
      const p = peer(draw.n, [...handshake(draw.n), held.receive, normal]);
      const f = yield* fixture(draw, p);
      f.grants.answers = false;
      const one = yield* f.issue(f.prompt);
      const two = yield* f.issue({ ...f.prompt, text: "other" + draw.text });
      const id = Program.DeliveryId.make(draw.id.padEnd(255, "x"));
      const send = Program.deliver({ _tag: "prompt" as const, data: one.data }, { id });
      const outage = new StorageFailed({ cause: Redacted.make("private-failure-" + draw.n) });
      const broken = yield* f.connect(
        Ledger.of({
          ...f.local,
          transaction: () => Effect.fail(outage),
          read: () => Stream.fail(outage),
        }),
      );
      const interrupted = yield* Effect.forkChild(f.wake(broken.provider, send));
      yield* until(() => f.errors.length > 0);
      yield* settle;
      yield* Fiber.interrupt(interrupted);
      expect(f.errors.some((c) => Object(Cause.squash(c)).reason === outage)).toBe(true);
      expect(p.started).toHaveLength(0);
      const later = Program.deliver(
        { _tag: "prompt" as const, data: two.data },
        { id: Program.DeliveryId.make("next." + draw.n) },
      );
      yield* f.wake(undefined, later);
      const wire = yield* held.wire;
      const first = f.calls[0];
      if (first?._tag !== "prompt") return expect.fail("no handoff");
      expect(first.turn).toBe(child(EntryName.make("tool-1"), EntryId.make(id)));
      const fresh = yield* f.connect();
      yield* Effect.all(
        [f.host.provider.call(first), f.host.provider.call(first), fresh.provider.call(first)],
        { concurrency: "unbounded" },
      );
      yield* f.wake(fresh.provider);
      yield* until(
        () => f.errors.filter((c) => Object(Cause.squash(c))._tag === "UnknownTurn").length >= 3,
      );
      expect(f.replies).toHaveLength(0);
      expect(f.prompts()).toHaveLength(1);
      expect(p.started).toHaveLength(1);
      wire.respond(normal);
      yield* until(() => f.replies.length >= 2);
      const original = f.replies.slice();
      // The older worker saves the ending. The newer one tells the steps, and has no session of its own.
      expect(original).toMatchObject([
        { reference: one.data.reference, outcome: "ended" },
        { reference: two.data.reference, outcome: "refused" },
      ]);
      const { id: session } = yield* f.session;
      yield* f.close(session);
      const cold = yield* f.connect();
      yield* f.wake(cold.provider);
      yield* until(() => f.replies.length >= 4);
      expect(f.replies.slice(2)).toEqual(original);
      expect(f.prompts()).toHaveLength(1);
      expect(p.started).toHaveLength(1);
      expect((yield* all(f.local)).filter((r) => r.type === "claimed")).toHaveLength(1);
      expect(
        f.calls
          .filter((c) => c.reference === one.data.reference)
          .every((c) => JSON.stringify(c) === JSON.stringify(first)),
      ).toBe(true);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T4 only the original binding can deliver an answer to the original process",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const p = peer(draw.n, [...handshake(draw.n), normal]);
      const f = yield* fixture(draw, p);
      f.grants.answers = false;
      const ref = yield* f.send();
      yield* until(() => f.replies.length === 1);
      const original = f.replies[0]!;
      const token = { ...original.token, id: original.token.id };
      const other = yield* f.issue(f.prompt);
      const wrongAgent = AgentId.make(draw.id === "other" ? "next" : "other");
      const start = Process.Id.make(SecureRandom.uuidV4Unsafe());
      const delivery = Program.DeliveryId.make("wrong-" + draw.n);
      const turn = TurnId.make("wrong-" + draw.n);
      f.grants.answers = true;
      for (const changed of [
        { work: { ...f.work, job: "other" } },
        { work: { ...f.work, agent: wrongAgent } },
        { caller: "other" },
        { start },
        { delivery },
        { turn },
        { reference: other.data.reference },
        { outcome: "refused" as const },
        { token: { ...token, id: SecureRandom.uuidV4Unsafe() } },
        { extra: true },
      ]) {
        expect(yield* Effect.isSuccess(f.host.deliver({ ...original, ...changed }))).toBe(false);
      }
      f.access.caller = "other";
      yield* Effect.flip(f.host.deliver(original));
      delete f.access.caller;
      const first = f.calls[0]!;
      yield* f.host.provider.call({ ...first, delivery });
      yield* settle;
      expect(f.replies).toHaveLength(1);
      expect(f.calls.filter((c) => c._tag === "consume")).toHaveLength(0);
      yield* f.host.deliver(original);
      yield* f.host.deliver(original);
      yield* until(() => f.calls.some((c) => c._tag === "consume"));
      yield* settle;
      expect(f.calls.filter((c) => c._tag === "consume")).toMatchObject([{ reference: ref }]);
      expect(JSON.stringify(yield* f.history)).toContain("ended");
      yield* f.end("kill");
      yield* f.summon(wrongAgent);
      yield* Effect.flip(f.host.deliver(original));
      expect(f.prompts()).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T3 missing, corrupt or altered private requests never dispatch",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const p = peer(draw.n, [...handshake(draw.n), normal]);
      const f = yield* fixture(draw, p);
      const ref = yield* f.send();
      yield* until(() => f.replies.length === 1);
      const first = f.calls[0]!;
      const row = (yield* all(f.local)).find((r) => r.id === ref && r.type === "issued");
      if (!row) return expect.fail("no saved request");
      for (const body of [
        null,
        { ...Object(row.body), extra: true },
        { ...Object(row.body), request: { ...f.prompt, text: "changed-" + draw.text } },
      ]) {
        const corrupt = yield* f.connect(
          Ledger.of({
            ...f.local,
            transaction: (step) =>
              f.local.transaction((tx) =>
                step({
                  ...tx,
                  get: (stream, id) =>
                    Option.map(tx.get(stream, id), (old) =>
                      old.stream === row.stream && old.id === row.id ? { ...old, body } : old,
                    ),
                }),
              ),
          }),
        );
        yield* corrupt.provider.call(first);
      }
      yield* f.host.provider.call({ ...first, reference: SecureRandom.uuidV4Unsafe() });
      yield* settle;
      expect(f.errors.length).toBeGreaterThanOrEqual(4);
      expect(f.replies).toHaveLength(1);
      expect(f.prompts()).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T3 a saved end recovers a missing private receipt without a live session",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const p = peer(draw.n, [...handshake(draw.n), normal]);
      const f = yield* fixture(draw, p);
      f.grants.answers = false;
      const message = yield* f.issue(f.prompt);
      const outage = new StorageFailed({ cause: Redacted.make("private-receipt-" + draw.n) });
      const lost = yield* f.connect(
        Ledger.of({
          ...f.local,
          append: (name, id, row, options) =>
            row.type === "reply" ? Effect.fail(outage) : f.local.append(name, id, row, options),
        }),
      );
      const id = Program.DeliveryId.make("ordinary:" + draw.n);
      yield* f.wake(
        lost.provider,
        Program.deliver({ _tag: "prompt" as const, data: message.data }, { id }),
      );
      yield* until(() => f.errors.length > 0);
      expect(Object(Cause.squash(f.errors[0]!)).reason).toBe(outage);
      expect(f.replies).toHaveLength(0);
      const saved = yield* f.session;
      expect(saved.rows.at(-1)?.type).toBe("ended");
      yield* f.close(saved.id);
      const cold = yield* f.connect();
      yield* f.wake(cold.provider);
      yield* until(() => f.replies.length > 0 || f.errors.length > 1);
      expect(f.replies).toMatchObject([
        { outcome: "ended", reference: message.data.reference, turn: "tool-1:" + id },
      ]);
      expect(f.prompts()).toHaveLength(1);
      expect(p.started).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T4 a transient read after admission replays the answer step exactly once",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const p = peer(draw.n, [...handshake(draw.n), normal]);
      const f = yield* fixture(draw, p);
      f.cut.consume = true;
      const reference = yield* f.send();
      yield* until(() => f.errors.length > 0);
      yield* settle;
      yield* TestClock.adjust("1 second");
      // A replay runs before Program publishes the next pid. Redeliver only
      // after that life can take mail again.
      while (Option.isNone(yield* f.process.whereis(f.address))) yield* Effect.yieldNow;
      const attempts = f.calls.filter((c) => c._tag === "consume");
      expect(attempts).toHaveLength(2);
      expect(attempts[1]).toEqual(attempts[0]);
      yield* f.host.deliver(f.replies[0]!);
      yield* settle;
      expect(f.calls.filter((c) => c._tag === "consume")).toHaveLength(2);
      expect(f.prompts()).toHaveLength(1);
      expect(JSON.stringify(yield* f.history)).toContain(
        JSON.stringify({ last: { reference, outcome: "ended" } }).slice(1, -1),
      );
    }).pipe(Effect.provide(services)),
  runs,
);

for (const cut of ["admitted", "lookup"] as const) {
  it.effect.prop(
    "T1 the first prompt keeps its place through a failed " +
      (cut === "admitted" ? "queue write" : "lookup"),
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const p = peer(draw.n, [...handshake(draw.n), normal, normal]);
        const f = yield* fixture(draw, p);
        f.cut[cut] = true;
        const first = yield* f.send();
        yield* until(() => f.errors.length > 0);
        const next = { ...f.prompt, text: "second-" + draw.text };
        const second = yield* f.send(next);
        yield* settle;
        yield* TestClock.adjust("1 second");
        yield* until(() => f.prompts().length > 0);
        expect(f.prompts()[0]?.params).toMatchObject({ prompt: [{ text: f.prompt.text }] });
        yield* until(() => f.replies.length >= 2);
        expect(f.replies.map((r) => r.reference)).toEqual([first, second]);
        expect(f.prompts().map((c) => c.params)).toMatchObject(
          [f.prompt, next].map(({ text }) => ({ prompt: [{ text }] })),
        );
        expect(f.calls.filter((c) => c._tag === "prompt" && c.reference === first)).toEqual([
          f.calls[0],
          f.calls[0],
        ]);
      }).pipe(Effect.provide(services)),
    runs,
  );
}

it.effect.prop(
  "T3 a confirmed config with a lost receipt releases the queue without a second set",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const model = "model-" + draw.n;
      const configOptions = [
        {
          type: "select",
          id: model,
          name: model,
          category: "model",
          currentValue: model,
          options: [{ value: model, name: model }],
        },
      ];
      const p = peer(draw.n, [
        { protocolVersion: 1 },
        { sessionId: "remote-" + draw.n, configOptions },
        { configOptions },
        normal,
      ]);
      const f = yield* fixture(draw, p);
      f.cut.reply = true;
      const change = yield* f.send({ _tag: "config", model });
      yield* until(() => f.errors.length > 0);
      expect((yield* f.session).rows.at(-1)?.type).toBe("configured");
      const next = yield* f.send();
      yield* until(() => f.errors.length > 1 || f.replies.length >= 2);
      expect(f.replies.map((r) => [r.reference, r.outcome])).toEqual([
        [change, "set"],
        [next, "ended"],
      ]);
      expect(p.calls.filter((c) => c.method === "session/set_config_option")).toHaveLength(1);
      expect(f.prompts()).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "T2 a cold host can still open after a settings denial but never reopens a lost session",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      for (const cause of ["failed open", "unsupported", "denied"] as const) {
        yield* Effect.gen(function* () {
          const p = peer(
            draw.n,
            cause === "failed open" ? ["reject"] : [...handshake(draw.n), normal],
          );
          const f = yield* fixture(draw, p);
          f.grants.config = cause !== "denied";
          const reference = yield* f.send({ _tag: "config", effort: "unknown-" + draw.n });
          yield* until(() => f.replies.length > 0);
          expect(f.replies).toMatchObject([{ reference, outcome: "refused" }]);
          expect(p.started).toHaveLength(cause === "denied" ? 0 : 1);
          if (cause === "unsupported") yield* f.close((yield* f.session).id);

          const cold = yield* f.connect();
          const next = yield* f.issue(f.prompt);
          const id = Program.DeliveryId.make("next-" + draw.n);
          yield* f.wake(
            cold.provider,
            Program.deliver({ _tag: "prompt", data: next.data }, { id }),
          );
          const reply = () => f.replies.find((r) => r.reference === next.data.reference);
          yield* until(() => reply() !== undefined);
          expect(reply()?.outcome).toBe(cause === "denied" ? "ended" : "refused");
          expect(p.started).toHaveLength(1);
          expect(f.prompts()).toHaveLength(cause === "denied" ? 1 : 0);
          expect((yield* cold.state(next.data.reference))._tag).toBe(
            cause === "denied" ? "idle" : "closed",
          );
        }).pipe(Effect.provide(services));
      }
    }),
  runs,
);
