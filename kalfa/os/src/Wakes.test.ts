import { expect, it } from "@effect/vitest";
import { Change } from "@kalfa/identity";
import { StorageFailed } from "@kalfa/ledger";
import { Format } from "@kalfa/transport";
import * as Memory from "@kalfa/transport/memory";
import { Deferred, Duration, Effect, Exit, Fiber, Option, Redacted, Scope, Stream } from "effect";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import { connect, gateway, Woken } from "./Connection.ts";
import { type ProjectHost, projectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import { inputs, join } from "./Posts.test-support.ts";
import { network } from "./Routing.test-support.ts";
import { depth } from "./Tree.test-support.ts";

const ping = Duration.seconds(10);
const settled = Effect.repeat(Effect.yieldNow, { times: 500 });

/** Two signed-in laptops. Every frame the project writes to one is kept as it was sent. */
const laptops = Effect.fnUntraced(function* (draw: Parameters<typeof network>[0]) {
  const net = yield* network(draw);
  const { f, a, A, B } = net;
  const attach = Effect.fnUntraced(function* (which: typeof a, asks = true, host = net.host) {
    const frames: string[] = [];
    const rooms: string[] = [];
    const [client, server] = yield* Memory.pair;
    const socket = Socket.make({
      reader: server.reader,
      writer: Effect.map(server.writer, (writer) => ({
        writeAll: writer.writeAll,
        write: (frame) => {
          if (typeof frame === "string" && frame.includes('"method":"wake"')) frames.push(frame);
          return writer.write(frame);
        },
      })),
    });
    yield* Effect.forkScoped(Effect.scoped(gateway(host, socket, ping)).pipe(Effect.ignore));
    const p = yield* which.home.saved;
    const link = yield* connect(client, p, yield* which.home.signer(p)).pipe(
      Effect.provideService(Woken, asks ? (room) => void rooms.push(room) : undefined),
    );
    // Real time bounds this, so a wake that never comes is a failure with a name.
    const until = (count: number) =>
      Effect.sleep("2 millis").pipe(
        Effect.repeat({ until: () => rooms.length >= count }),
        Effect.timeoutOrElse({
          duration: "5 seconds",
          orElse: () => Effect.die(`${rooms.length} wakes of ${count}`),
        }),
        TestClock.withLive,
      );
    const { posts } = (which === a ? A : B).remote(link);
    return { link, posts, frames, rooms, until, serving: yield* Effect.forkScoped(link.serve) };
  });
  // A room that both may read, below one that holds the grant.
  yield* f.add("public", f.room, f.path.slice(8), "own");
  yield* f.setup(f.room);
  yield* f.grant(f.room, "reader");
  const enter = Effect.fnUntraced(function* (
    { posts }: Effect.Success<ReturnType<typeof attach>>,
    path = f.path,
  ) {
    const read = yield* posts.open(path);
    const { state } = yield* posts.change(join(read, draw.id));
    return { read, state };
  });
  return { ...net, attach, enter };
});

it.effect.prop(
  "W2 a wake names the room and nothing else, whatever was posted and by whom",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, attach, enter } = yield* laptops(draw);
      const one = yield* attach(a);
      const two = yield* attach(b);
      const { read } = yield* enter(one);
      yield* two.posts.submit(yield* two.posts.open(f.path), f.local, draw.text);
      yield* one.until(1);
      expect(one.rooms).toEqual([read.room]);
      expect(one.frames.map((frame) => JSON.parse(frame))).toEqual([
        { jsonrpc: "2.0", method: "wake", params: { value: { room: read.room } } },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

for (const why of ["never joined", "left", "lost the room", "removed laptop"] as const)
  it.effect.prop(
    `W3 nobody is told of a post they would not be shown: ${why}`,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, a, b, attach, enter } = yield* laptops(draw);
        const one = yield* attach(a);
        const two = yield* attach(b);
        // The other reader is told of the same posts, so silence here is not a broken wake.
        const { read } = yield* enter(two);
        let told = 0;
        if (why !== "never joined") {
          const { read: own, state } = yield* enter(one);
          yield* two.posts.submit(read, delivery("before"), draw.text);
          yield* one.until(1);
          told = 1;
          if (why === "left")
            yield* one.posts.change({
              ...join(own, draw.id),
              _tag: "leave",
              expected: state.revision,
              local: delivery("leave"),
            });
          if (why === "lost the room") yield* f.grant(f.room, "reader", f.them, "Delete");
          if (why === "removed laptop")
            yield* f.submit(
              Change.Revoked.make({ project: f.project, key: (yield* a.home.saved).key }),
              f.other,
            );
        }
        yield* two.posts.submit(read, f.local, draw.text);
        yield* two.until(told + 1);
        yield* settled;
        expect(one.frames).toHaveLength(told);
        // Whoever gets the room back is told again.
        if (why !== "lost the room") return;
        yield* f.grant(f.room, "reader");
        yield* two.posts.submit(read, delivery("after"), draw.text);
        yield* one.until(told + 1);
        expect(one.frames).toHaveLength(told + 1);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "W3 a refused post wakes nobody",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, attach, enter } = yield* laptops(draw);
      const one = yield* attach(a);
      const two = yield* attach(b);
      yield* enter(two);
      const { read } = yield* enter(one);
      expect(yield* one.posts.submit(read, delivery("no"), draw.text)).toMatchObject({
        _tag: "refused",
      });
      yield* settled;
      expect([one.frames, two.frames]).toEqual([[], []]);
      yield* two.posts.submit(yield* two.posts.open(f.path), f.local, draw.text);
      yield* one.until(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W4 a laptop that asked for no wakes gets none, and one it did not ask for ends the connection",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, host, attach, enter } = yield* laptops(draw);
      const quiet = yield* attach(a, false);
      const same = yield* attach(a);
      const two = yield* attach(b);
      yield* enter(quiet);
      yield* two.posts.submit(yield* two.posts.open(f.path), f.local, draw.text);
      yield* same.until(1);
      yield* settled;
      expect(quiet.frames).toEqual([]);
      expect(quiet.serving.pollUnsafe()).toBeUndefined();
      const format = yield* Format;
      const frame = yield* format.write({
        method: "wake",
        value: { room: "public" },
        trace: Option.none(),
      });
      const [client, server] = yield* Memory.pair;
      yield* Effect.forkScoped(
        Effect.scoped(
          Effect.gen(function* () {
            const writer = yield* server.writer;
            const pushy: ProjectHost = {
              ...host,
              exchange: () => writer.write(frame).pipe(Effect.orDie, Effect.andThen(Effect.never)),
            };
            return yield* gateway(pushy, server, ping);
          }),
        ).pipe(Effect.ignore),
      );
      const p = yield* a.home.saved;
      const link = yield* connect(client, p, yield* a.home.signer(p));
      yield* Effect.forkScoped(Effect.ignore(link.exchange({ _tag: "receive" })));
      const ended = Effect.flip(link.serve).pipe(
        Effect.timeoutOrElse({
          duration: "5 seconds",
          orElse: () => Effect.die("the connection took it"),
        }),
        TestClock.withLive,
      );
      expect((yield* ended).reason).toBe("trust");
    }).pipe(Effect.scoped, Effect.provide(Format.layerJsonRpc)),
  depth,
);

for (const part of ["wait", "read"] as const)
  it.effect.prop(
    `W7 a ${part} the project's storage fails once costs a slow wake, never the connection or the wake itself`,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const { f, a, b, attach, enter } = yield* laptops(draw);
        let failures = 0;
        let broken = false;
        const fail = () => {
          failures++;
          broken = false;
          return new StorageFailed({ cause: Redacted.make("planted") });
        };
        const ledger = {
          ...f.ledger,
          wait: (stream: string, after: Parameters<typeof f.ledger.wait>[1]) =>
            f.ledger
              .wait(stream, after)
              .pipe(
                Effect.flatMap((head) =>
                  part === "wait" && broken ? Effect.fail(fail()) : Effect.succeed(head),
                ),
              ),
          read: (...args: Parameters<typeof f.ledger.read>) =>
            Stream.suspend(() =>
              part === "read" && broken && args[0] === "os/post-decisions"
                ? Stream.fail(fail())
                : f.ledger.read(...args),
            ),
        };
        const host = yield* projectHost(
          ledger,
          { project: f.project, place: f.computer },
          f.root,
          f.programs,
        );
        const one = yield* attach(a, true, host);
        const two = yield* attach(b);
        yield* enter(one);
        yield* settled;
        const read = yield* two.posts.open(f.path);
        broken = true;
        yield* two.posts.submit(read, f.local, draw.text);
        yield* settled;
        expect(failures).toBe(1);
        expect(one.frames).toEqual([]);
        yield* TestClock.adjust("10 seconds");
        yield* one.until(1);
        yield* two.posts.submit(read, delivery("next"), draw.text);
        yield* one.until(2);
        expect(one.serving.pollUnsafe()).toBeUndefined();
        yield* Fiber.interrupt(one.serving);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "W11 a request that waits when the receiver closes its connection is told at once",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { a, host } = yield* laptops(draw);
      const asked = yield* Deferred.make<void>();
      const silent: ProjectHost = {
        ...host,
        exchange: () => Effect.andThen(Deferred.succeed(asked, undefined), Effect.never),
      };
      const [client, server] = yield* Memory.pair;
      yield* Effect.forkScoped(Effect.scoped(gateway(silent, server, ping)).pipe(Effect.ignore));
      const p = yield* a.home.saved;
      const scope = yield* Scope.make();
      const link = yield* connect(client, p, yield* a.home.signer(p)).pipe(Scope.provide(scope));
      const waiting = yield* Effect.forkScoped(Effect.flip(link.exchange({ _tag: "receive" })));
      yield* Deferred.await(asked);
      yield* Scope.close(scope, Exit.void);
      // No time passes here, so the request's own limit cannot be what ends it.
      yield* settled;
      expect(waiting.pollUnsafe()).toMatchObject({ value: { reason: "temporary" } });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "W12 a crash inside the access check costs that one wake, never the connection",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, attach, enter } = yield* laptops(draw);
      let broken = false;
      let crashes = 0;
      const ledger = {
        ...f.ledger,
        read: (...args: Parameters<typeof f.ledger.read>) =>
          Stream.suspend(() => {
            if (!broken || args[0] !== "os/computers") return f.ledger.read(...args);
            broken = false;
            crashes++;
            return Stream.die("planted");
          }),
      };
      const host = yield* projectHost(
        ledger,
        { project: f.project, place: f.computer },
        f.root,
        f.programs,
      );
      const one = yield* attach(a, true, host);
      const two = yield* attach(b);
      yield* enter(one);
      yield* settled;
      const read = yield* two.posts.open(f.path);
      broken = true;
      yield* two.posts.submit(read, f.local, draw.text);
      yield* settled;
      expect(crashes).toBe(1);
      expect(one.serving.pollUnsafe()).toBeUndefined();
      expect(one.frames).toEqual([]);
      yield* two.posts.submit(read, delivery("next"), draw.text);
      yield* one.until(1);
    }).pipe(Effect.scoped),
  depth,
);
