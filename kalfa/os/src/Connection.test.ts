import { expect, it } from "@effect/vitest";
import { Change, ProjectId, SignIn, Signed } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { Format } from "@kalfa/transport";
import * as Memory from "@kalfa/transport/memory";
import {
  Clock,
  Deferred,
  Effect,
  Duration,
  Result,
  Scheduler,
  Schema,
  Option,
  Fiber,
  Stream,
} from "effect";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import { connect, gateway } from "./Connection.ts";
import type { ProjectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import { room } from "./Project.test-support.ts";
import { wire } from "./Routing.test-support.ts";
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

// The client's limit is 10 seconds (transport's default). `at` is when the first reply comes.
const arrivals = { before: 9, at: 10, after: 11, never: undefined };
for (const [when, at] of Object.entries(arrivals))
  for (const next of ["read", "lookup", "submit", "nothing"] as const)
    it.effect.prop(
      "L1 a first reply " + when + " the limit never fails or answers a following " + next,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const { host, a, f, prepared } = yield* room(draw);
          yield* host.register(prepared);
          const release = yield* Deferred.make<void>();
          const seen: string[] = [];
          const slow: ProjectHost = {
            ...host,
            exchange: (binding, op) =>
              Effect.suspend(() => {
                seen.push(op._tag);
                return seen.length === 1 ? Deferred.await(release) : Effect.void;
              }).pipe(Effect.andThen(host.exchange(binding, op))),
          };
          const link = yield* connect(yield* pair(slow), prepared, yield* a.home.signer(prepared));
          const ended = yield* Effect.forkScoped(Effect.result(link.serve));
          const first = yield* Effect.forkChild(
            Effect.result(link.exchange({ _tag: "openRoom", path: "/public" })),
          );
          yield* Effect.repeat(Effect.yieldNow, { until: () => seen.length === 1 });
          if (at === undefined) yield* TestClock.adjust("10 seconds");
          else {
            // Both sleeps end on the same tick for `at`. Either answer is right.
            yield* Effect.forkChild(
              Effect.andThen(
                Effect.sleep(Duration.seconds(at)),
                Deferred.succeed(release, undefined),
              ),
            );
            yield* Effect.yieldNow;
            yield* TestClock.adjust(Duration.seconds(Math.min(at, 10)));
          }
          const one = yield* Fiber.join(first);
          const answered = { success: { _tag: "openedRoom" } };
          const gaveUp = { failure: { reason: "temporary" } };
          if (when === "before") expect(one).toMatchObject(answered);
          else if (when !== "at") expect(one).toMatchObject(gaveUp);
          else expect(one).toMatchObject(Result.isSuccess(one) ? answered : gaveUp);
          const { to } = yield* f.start();
          const input = { to, local: f.local, message: { work: draw.word } };
          const read = link.exchange({ _tag: "readPosts", room: "public" });
          const send = { issuer: prepared.issuer, local: f.local };
          const request = {
            read,
            lookup: link.exchange({ _tag: "lookupPost", room: "public", send }),
          };
          // Each kind has its own answer, so a swapped reply shows.
          const expected = {
            read: { _tag: "roomPosts", rows: [] },
            lookup: { _tag: "failed", reason: "denied" },
            submit: { _tag: "accepted" },
          };
          if (next !== "nothing") {
            const run = () =>
              Effect.forkChild(
                Effect.result<unknown, { reason: string }, never>(
                  next === "submit" ? link.submit(input) : request[next],
                ),
              );
            let two = yield* run();
            yield* Effect.repeat(Effect.yieldNow, { times: 50 });
            if (when === "after") yield* TestClock.adjust("1 second");
            if (when === "never") {
              yield* TestClock.adjust("10 seconds");
              if (next === "submit") expect(two.pollUnsafe()).toBeUndefined();
              else {
                // Nothing more is sent until the old reply comes, so the
                // project never ends the connection for a queued request.
                expect(yield* Fiber.join(two)).toMatchObject(gaveUp);
                two = yield* run();
                yield* TestClock.adjust("10 seconds");
                expect(yield* Fiber.join(two)).toMatchObject(gaveUp);
              }
              expect(seen).toEqual(["openRoom"]);
              yield* Deferred.succeed(release, undefined);
              if (next !== "submit") two = yield* run();
            }
            expect(yield* Fiber.join(two)).toMatchObject({ success: expected[next] });
            expect(seen).toEqual([
              "openRoom",
              { read: "readPosts", lookup: "lookupPost", submit: "submit" }[next],
            ]);
          } else yield* TestClock.adjust("5 seconds");
          expect(ended.pollUnsafe()).toBeUndefined();
        }).pipe(Effect.scoped),
      depth,
    );

for (const wrong of ["ref", "op"] as const)
  it.effect.prop(
    "L4 a late reply with another " + wrong + " is refused as trust, never dropped",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { host, a, prepared } = yield* room(draw);
        yield* host.register(prepared);
        const release = yield* Deferred.make<void>();
        let calls = 0;
        const slow: ProjectHost = {
          ...host,
          exchange: (binding, op) =>
            Effect.suspend(() => (++calls === 1 ? Deferred.await(release) : Effect.void)).pipe(
              Effect.andThen(host.exchange(binding, op)),
            ),
        };
        const socket = yield* wire(slow, (frame) =>
          wrong === "ref"
            ? frame.replace(/"ref":"/u, '"ref":"x')
            : frame.replace('"path":"/public"', '"path":"/other"'),
        );
        const link = yield* connect(socket, prepared, yield* a.home.signer(prepared));
        const ask = Effect.result(link.exchange({ _tag: "openRoom", path: "/public" }));
        const first = yield* Effect.forkChild(ask);
        yield* Effect.repeat(Effect.yieldNow, { until: () => calls === 1 });
        yield* TestClock.adjust("10 seconds");
        expect(yield* Fiber.join(first)).toMatchObject({ failure: { reason: "temporary" } });
        yield* Deferred.succeed(release, undefined);
        expect(yield* ask).toMatchObject({ failure: { reason: "trust" } });
        expect(calls).toBe(1);
      }).pipe(Effect.scoped),
    depth,
  );

it.live("L5 a reply landing at any step around the limit is never lost", () =>
  Effect.gen(function* () {
    const { host, a, prepared } = yield* room({ id: 0, word: 0, order: false });
    yield* host.register(prepared);
    const signer = yield* a.home.signer(prepared);
    const outcomes = new Set<string>();
    for (let steps = 0; steps < 60; steps++) {
      const release = yield* Deferred.make<void>();
      const limit = yield* Deferred.make<void>();
      let calls = 0;
      const slow: ProjectHost = {
        ...host,
        exchange: () =>
          Effect.suspend(() => (++calls === 1 ? Deferred.await(release) : Effect.void)).pipe(
            Effect.as({ _tag: "local" } as const),
          ),
      };
      const link = yield* connect(yield* pair(slow), prepared, signer);
      const clock = yield* Clock.Clock;
      // The limit ends when the law says so, any number of steps after the reply.
      const ask = Effect.result(link.exchange({ _tag: "openRoom", path: "/public" })).pipe(
        Effect.provideService(Scheduler.MaxOpsBeforeYield, 1),
      );
      const first = yield* Effect.forkChild(
        ask.pipe(
          Effect.provideService(Clock.Clock, { ...clock, sleep: () => Deferred.await(limit) }),
        ),
      );
      yield* Effect.repeat(Effect.yieldNow, { until: () => calls === 1 });
      yield* Deferred.succeed(release, undefined);
      if (steps) yield* Effect.repeat(Effect.yieldNow, { times: steps });
      yield* Deferred.succeed(limit, undefined);
      outcomes.add((yield* Fiber.join(first))._tag);
      const next = yield* ask.pipe(Effect.timeoutOption("1 second"));
      expect(Option.getOrUndefined(next), "after " + steps + " steps").toMatchObject({
        success: { _tag: "local" },
      });
    }
    // The sweep crosses the limit: some replies are in time and some are late.
    expect([...outcomes].sort()).toEqual(["Failure", "Success"]);
  }).pipe(Effect.scoped),
);

for (const next of ["read", "submit"] as const)
  it.effect.prop(
    "L6 a write still blocked at the limit breaks the connection, so a following " +
      next +
      " never waits for its reply",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const { host, a, f, prepared } = yield* room(draw);
        yield* host.register(prepared);
        const socket = yield* pair(host);
        let full = false;
        let blocked = 0;
        const link = yield* connect(
          Socket.make({
            reader: socket.reader,
            writer: Effect.map(socket.writer, (writer) => ({
              ...writer,
              // Even a close frame cannot leave a full socket.
              write: (frame) =>
                Effect.suspend(() => {
                  if (!full) return writer.write(frame);
                  blocked++;
                  return Effect.never;
                }),
            })),
          }),
          prepared,
          yield* a.home.signer(prepared),
        );
        const ended = yield* Effect.forkScoped(Effect.result(link.serve));
        const ask = Effect.result(link.exchange({ _tag: "openRoom", path: "/public" }));
        expect(yield* ask).toMatchObject({ success: { _tag: "openedRoom" } });
        full = true;
        const first = yield* Effect.forkChild(ask);
        yield* Effect.repeat(Effect.yieldNow, { until: () => blocked > 0 });
        yield* TestClock.adjust("10 seconds");
        const temporary = { failure: { reason: "temporary" } };
        expect(yield* Fiber.join(first)).toMatchObject(temporary);
        full = false;
        const { to } = yield* f.start();
        // No clock moves here: the answer comes at once, with no limit to wait for.
        const two = yield* Effect.forkChild(
          next === "read"
            ? ask
            : Effect.result(link.submit({ to, local: f.local, message: { work: draw.word } })),
        );
        yield* Effect.repeat(Effect.yieldNow, { times: 300 });
        expect(two.pollUnsafe()).toMatchObject({ value: temporary });
        // An owner that dials again learns it from `serve`.
        expect(ended.pollUnsafe()).toMatchObject({ value: temporary });
        expect(yield* read(f.ledger, f.inbox)).toHaveLength(0);
      }).pipe(Effect.scoped),
    depth,
  );
