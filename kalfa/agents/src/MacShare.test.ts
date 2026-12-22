import { expect, it } from "@effect/vitest";
import { AgentId } from "@kalfa/identity";
import { Process } from "@kalfa/program";
import { Deferred, Effect } from "effect";

import { normal } from "./Ledger.test-support.ts";
import { read } from "./ledger/history.ts";
import { fixture } from "./Mac.test-support.ts";
import { handshake, hold } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { until } from "./ProgramTurn.test-support.ts";

it.effect.prop(
  "S3 only an admitted private edit with the original receiver and live turn identifies a recipient",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const wait = hold();
      const f = yield* fixture(draw, [...handshake(draw.n), wait.receive, normal], 2, "computer");
      const { host, origin, work, human, other, prompt, p } = f;
      const auth = f.current(origin);
      const issuer = Process.Id.make(crypto.randomUUID());
      const script = { name: "land", issuer, senders: [auth.senders[0]!] as const };
      const data = yield* host.issue(origin, { ...prompt, script });
      f.origins.set(data.reference, origin);
      const check = host.recipient(data.reference);
      expect(yield* check).toBeUndefined();
      yield* f.process.send(f.address, { _tag: "prompt", data }, { id: data.reference });
      const wire = yield* wait.wire;
      const live = yield* check;
      expect(live?.value).toMatchObject({
        ...script,
        requester: other,
        reference: data.reference,
        start: origin.start,
        agent: { id: draw.id, actsFor: human },
        caller: origin.caller,
        role: work.role,
        room: work.room,
        job: work.job,
      });
      expect(live?.active()).toBe(true);
      expect(yield* host.recipient(crypto.randomUUID())).toBeUndefined();
      expect(yield* (yield* f.connect()).recipient(data.reference)).toBeUndefined();
      for (const patch of [
        { origin: { ...origin, caller: "another" } },
        { origin: { ...origin, start: issuer } },
        ...[
          { starter: human },
          { agent: AgentId.make(draw.id + "-new") },
          { room: "new" },
          { job: "new" },
          { role: "new" },
        ].map((change) => ({ origin: { ...origin, work: { ...work, ...change } } })),
        { owner: other },
        { payer: other },
        { place: f.jobs[1]!.place },
        { senders: [f.senders[0]!, ...auth.senders] },
      ]) {
        f.change.current = () => ({ ...auth, ...patch });
        expect(yield* check).toBeUndefined();
      }
      f.change.current = f.current;
      f.grants.delivery = false;
      expect(yield* check).toBeUndefined();
      f.grants.delivery = true;
      expect((yield* check)?.value).toEqual(live?.value);
      const inbox = (reference: string, session: string, turn: string) =>
        Effect.succeed({ reference, session, turn });
      const receive = host.take(data.reference, inbox);
      expect(yield* receive).toEqual({
        reference: data.reference,
        session: live?.value.session,
        turn: live?.value.turn,
      });
      expect(p.calls).toHaveLength(3);
      if (draw.n % 2) yield* host.provider.retire(origin.start);
      else {
        wire.respond(normal);
        yield* until(() => f.replies.length > 0);
        const ordinary = yield* f.send();
        expect(yield* host.recipient(ordinary)).toBeUndefined();
      }
      expect(live?.active()).toBe(false);
      expect(yield* receive).toBeUndefined();
      expect(yield* check).toBeUndefined();
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "S3 a terminal turn revokes old and in-flight handles before the reply",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const wait = hold();
      const f = yield* fixture(draw, [...handshake(draw.n), wait.receive, normal], 2, "computer");
      const { host, origin, prompt } = f;
      const script = {
        name: "land",
        issuer: Process.Id.make(crypto.randomUUID()),
        senders: [f.current(origin).senders[0]!] as const,
      };
      const data = yield* host.issue(origin, { ...prompt, script });
      f.origins.set(data.reference, origin);
      yield* f.process.send(f.address, { _tag: "prompt", data }, { id: data.reference });
      const wire = yield* wait.wire;
      const live = yield* host.recipient(data.reference);
      if (!live?.active()) return yield* Effect.die("missing pending turn");
      const paused = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      let ending = false;
      f.change.before = (action) =>
        Effect.gen(function* () {
          if (!ending && action === "state") {
            ending = true;
            wire.respond(normal);
            yield* Deferred.await(paused);
          } else if (ending && action === "turn") {
            yield* Deferred.succeed(paused, undefined);
            yield* Deferred.await(resume);
          }
        });
      const recipient = yield* host.recipient(data.reference);
      const saved = yield* read(f.local, live.value.session);
      const active = [live.active(), !!recipient?.active()];
      yield* Deferred.succeed(resume, undefined);
      yield* until(() => f.replies.length > 0);
      expect(saved.pending).toBeUndefined();
      expect(saved.turns.get(live.value.turn)?.end).toBeDefined();
      expect(active).toEqual([false, false]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "S12 a worker can request only its admitted script until the turn ends",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const wait = hold();
      const f = yield* fixture(draw, [...handshake(draw.n), wait.receive], 2, "computer");
      const { host, origin, prompt } = f;
      const received: string[] = [];
      host.bindPickup((reference) =>
        Effect.sync(() => {
          received.push(reference);
          return { name: "land", text: draw.text, receipt: "one" };
        }),
      );
      const data = yield* host.issue(origin, {
        ...prompt,
        script: {
          name: "land",
          issuer: Process.Id.make(crypto.randomUUID()),
          senders: [f.current(origin).senders[0]!],
        },
      });
      f.origins.set(data.reference, origin);
      expect(host.pending()).toEqual([]);
      yield* f.process.send(f.address, { _tag: "prompt", data }, { id: data.reference });
      const wire = yield* wait.wire;
      expect(host.pending()).toEqual([data.reference]);
      const tool = f.clients[0]!.callTool({ name: "take_shared_script", arguments: {} });
      expect((yield* tool).structuredContent).toMatchObject({
        name: "land",
        text: draw.text,
        receipt: "one",
      });
      wire.respond(normal);
      yield* until(() => f.replies.length > 0);
      expect(host.pending()).toEqual([]);
      expect((yield* tool).structuredContent).toMatchObject({ available: false });
      expect(received).toEqual([data.reference]);
    }).pipe(Effect.provide(services)),
  runs,
);
