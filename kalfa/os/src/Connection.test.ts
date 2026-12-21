import { expect, it } from "@effect/vitest";
import { Change, ProjectId, SignIn, Signed } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { Format } from "@kalfa/transport";
import * as Memory from "@kalfa/transport/memory";
import { Effect, Duration, Result, Schema, Option, Fiber, Stream } from "effect";
import { TestClock } from "effect/testing";

import { connect, gateway } from "./Connection.ts";
import type { ProjectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import { room } from "./Project.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws, depth } from "./Tree.test-support.ts";
const ping = Duration.seconds(10);
const pair = Effect.fnUntraced(function* (host: ProjectHost, interval = ping) {
  const [client, server] = yield* Memory.pair;
  yield* Effect.forkScoped(Effect.scoped(gateway(host, server, interval)).pipe(Effect.ignore));
  return client;
});
it.effect.prop(
  "T1 a proof belongs to one project, one challenge and one complete answer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { host, a, b, f, prepared, second } = yield* room(draw);
      const binding = yield* host.register(prepared);
      const another = yield* host.register(second);
      const signer = yield* a.home.signer(prepared);
      const seen: string[] = [];
      const counted = {
        ...signer,
        sign: (bytes: Uint8Array) =>
          Effect.suspend(() => {
            seen.push(new TextDecoder().decode(bytes));
            return signer.sign(bytes);
          }),
      };
      const attempt = (server: ProjectHost) =>
        pair(server).pipe(Effect.flatMap((socket) => connect(socket, prepared, counted)));
      const wrong = ProjectId.make("different" + draw.id);
      expect((yield* Effect.flip(attempt({ ...host, project: wrong }))).reason).toBe("trust");
      expect(seen).toHaveLength(0);
      const links = yield* Effect.all([attempt(host), attempt(host)], { concurrency: 2 });
      expect(links.map((link) => link.binding)).toEqual([binding, binding]);
      expect(new Set(seen).size).toBe(2);
      for (const altered of [
        { ...binding, project: wrong },
        { ...binding, sender: { ...binding.sender, key: second.key } },
        { ...binding, sender: { ...binding.sender, actsFor: another.sender.actsFor } },
        { ...binding, issuer: second.issuer },
        { ...binding, grant: second.grant },
      ]) {
        expect(
          (yield* Effect.flip(attempt({ ...host, authenticate: () => Effect.succeed(altered) })))
            .reason,
        ).toBe("trust");
      }
      for (const invalid of [
        f.device,
        yield* b.home.signer(second),
        { ...signer, sign: () => Effect.succeed(new Uint8Array(64)) },
      ]) {
        const link = connect(yield* pair(host), prepared, { ...invalid, key: prepared.key });
        expect((yield* Effect.flip(link)).reason).toBe("access");
      }
      const challenge = SignIn.fromBytes(new Uint8Array(32));
      const proof = yield* SignIn.prove(f.project, challenge, signer);
      for (const client of [f.device, yield* f.key("unregistered")]) {
        const otherProof = yield* SignIn.prove(f.project, challenge, client);
        expect((yield* Effect.flip(host.authenticate(otherProof, challenge))).reason).toBe(
          "access",
        );
      }
      const replay = { ...signer, sign: () => Effect.succeed(proof.signature) };
      expect((yield* Effect.flip(connect(yield* pair(host), prepared, replay))).reason).toBe(
        "access",
      );
    }).pipe(Effect.scoped),
  depth,
);
it.effect.prop(
  "T2 the first frame spends a challenge even if a second hello arrives in its batch",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { host, a, f, prepared } = yield* room(draw);
      yield* host.register(prepared);
      for (const malformed of [false, true]) {
        let checks = 0;
        const remote = {
          ...host,
          authenticate: (...args: Parameters<ProjectHost["authenticate"]>) =>
            Effect.suspend(() => {
              checks++;
              return host.authenticate(...args);
            }),
        };
        const [client, server] = yield* Memory.pair;
        const run = yield* Effect.forkScoped(Effect.result(gateway(remote, server, ping)));
        const reader = yield* client.reader;
        const writer = yield* client.writer;
        const first = (yield* reader.pull)[0];
        if (typeof first !== "string") return expect.fail("expected challenge");
        const format = yield* Format;
        const raw = yield* format.read(first);
        const { challenge } = yield* Schema.decodeUnknownEffect(
          Schema.Struct({ challenge: SignIn.Challenge }),
        )(raw.value);
        const proof = yield* SignIn.prove(f.project, challenge, yield* a.home.signer(prepared));
        const hello = yield* format.write({
          method: "hello",
          value: { versions: [1], features: [], proof: Schema.encodeSync(SignIn.Proof)(proof) },
          trace: Option.none(),
        });
        yield* writer.writeAll([malformed ? "{" : hello, hello]);
        expect(Result.isFailure(yield* Fiber.join(run))).toBe(true);
        expect(checks).toBe(malformed ? 0 : 1);
      }
    }).pipe(Effect.provide(Format.layerJsonRpc), Effect.scoped),
  depth,
);
it.effect.prop(
  "S11 two live computers submit under separate issuers and lose access independently",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { host, a, b, f, prepared, second } = yield* room(draw);
      yield* host.register(prepared);
      yield* host.register(second);
      const openA = pair(host).pipe(
        Effect.flatMap((socket) =>
          a.home
            .signer(prepared)
            .pipe(Effect.flatMap((signer) => connect(socket, prepared, signer))),
        ),
      );
      const one = yield* openA;
      const two = yield* connect(yield* pair(host), second, yield* b.home.signer(second));
      const { to } = yield* f.start();
      const input = { to, local: f.local, message: { work: draw.word } };
      for (const link of draw.order ? [one, two] : [two, one])
        expect((yield* link.submit(input))._tag).toBe("accepted");
      const agent = yield* f.summon;
      const asAgent = { ...input, agent, local: delivery("agent") };
      expect((yield* one.submit(asAgent))._tag).toBe("accepted");
      const denied = { _tag: "failed", reason: "unauthenticated" };
      expect(yield* two.submit(asAgent)).toEqual(denied);
      const before = yield* read(f.ledger, f.inbox);
      expect(before).toHaveLength(3);
      expect(before[2]?.metadata.identity).toEqual({
        _tag: "stamped",
        senders: [agent, one.binding.sender],
      });
      yield* TestClock.adjust("21 seconds");
      expect((yield* two.submit(input))._tag).toBe("accepted");
      yield* f.submit(Change.Revoked.make({ project: f.project, key: prepared.key }), f.other);
      for (const next of [input, asAgent, { ...input, local: delivery("new") }])
        expect(yield* one.submit(next)).toEqual(denied);
      expect((yield* Effect.flip(openA)).reason).toBe("access");
      expect(yield* read(f.ledger, f.inbox)).toHaveLength(3);
      expect(yield* read(f.ledger)).toHaveLength(3);
      expect((yield* two.submit({ ...input, local: delivery("next") }))._tag).toBe("accepted");
      expect(yield* read(f.ledger, f.inbox)).toHaveLength(4);
      expect(yield* read(f.ledger)).toHaveLength(4);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S12 rotation, recovery and start-over stop pending submissions and retired agents lose their receipts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const how of ["rotation", "recovery", "start-over"]) {
        const { host, a, f, prepared } = yield* room(draw);
        yield* host.register(prepared);
        const signer = yield* a.home.signer(prepared);
        const link = yield* connect(yield* pair(host, Duration.seconds(2)), prepared, signer);
        yield* f.add("public", f.room, f.name, "own");
        yield* f.setup(f.room);
        const { to, pid } = yield* f.start(f.room);
        const input = { to, local: f.local, message: draw.word };
        expect(yield* link.submit(input)).toEqual({ _tag: "refused", reason: "denied" });
        yield* f.grant(f.room, "user");
        const agent = yield* f.summon;
        yield* f.grant(f.room, "agentUser", "agent:" + encodeURIComponent(agent.id));
        const delegated = { ...input, agent, local: delivery("work") };
        expect((yield* link.submit(delegated))._tag).toBe("accepted");
        yield* f.leave(agent.id);
        expect((yield* link.submit(delegated))._tag).toBe("failed");
        yield* f.fact({
          _tag: "exited",
          pid,
          down: true,
          reason: { _tag: "defect", class: "Stop" },
        });
        const pending = { ...input, local: delivery("pending") };
        const waiting = yield* Effect.forkChild(link.submit(pending));
        yield* Stream.runHead(f.ledger.follow("os/pending", Revision.make(0)));
        // The target stays down past two pings. The submission is still pending.
        yield* TestClock.adjust("5 seconds");
        expect(waiting.pollUnsafe()).toBeUndefined();
        const project = f.project;
        const device = yield* f.key("fresh");
        const sheet = (yield* f.key("new-sheet")).key;
        if (how === "rotation") {
          yield* f.members.submit(
            yield* Signed.make(
              Change.Rotated.make({ project, key: prepared.key, next: device.key }),
              device,
            ),
            link.binding.sender,
          );
        } else if (how === "recovery") {
          const seen = Option.getOrThrow(yield* f.members.view).revision;
          yield* f.submit(
            Change.Added.make({ project, device: device.key, sheet, seen }),
            f.recovery,
          );
        } else {
          const invite = yield* f.key("return");
          yield* f.submit(
            Change.Invited.make({
              project,
              human: f.member,
              invite: invite.key,
              brings: { _tag: "sameHuman" },
            }),
          );
          yield* f.members.submit(
            yield* Signed.accept({ project, kind: "human", sheet }, device, invite),
          );
          yield* f.submit(
            Change.Granted.make({ project, kind: "human", key: device.key, invite: invite.key }),
          );
        }
        yield* TestClock.adjust("11 seconds");
        expect((yield* Fiber.join(waiting))._tag).toBe("failed");
        for (const next of [input, pending, delegated])
          expect((yield* link.submit(next))._tag).toBe("failed");
        expect((yield* Effect.flip(connect(yield* pair(host), prepared, signer))).reason).toBe(
          "access",
        );
        expect(yield* read(f.ledger)).toHaveLength(2);
        expect(yield* read(f.ledger, f.inbox)).toHaveLength(1);
      }
    }).pipe(Effect.scoped),
  depth,
);
