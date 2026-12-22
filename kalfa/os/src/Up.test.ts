import { expect, it } from "@effect/vitest";
import { Format, Transport } from "@kalfa/transport";
import * as Memory from "@kalfa/transport/memory";
import { Effect, Duration, Fiber, Result, Tracer, Deferred, Queue } from "effect";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import { gateway } from "./Connection.ts";
import type { ProjectHost } from "./Gateway.ts";
import { room, authority } from "./Project.test-support.ts";
import { failed, type ProjectFile } from "./ProjectFile.ts";
import { id, read } from "./Send.test-support.ts";
import { draws, depth } from "./Tree.test-support.ts";
import { once, run, diagnostic, history, handoff } from "./Up.ts";

const wire = (host: ProjectHost) =>
  Effect.gen(function* () {
    const [client, server] = yield* Memory.pair;
    yield* Effect.forkScoped(
      Effect.scoped(gateway(host, server, Duration.seconds(10))).pipe(Effect.ignore),
    );
    return client;
  });
it.effect.prop(
  "H1 trust changes only after a matching grant, independent handoff and atomic save",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, prepared, second, host } = yield* room(draw);
      const binding = yield* host.register(prepared);
      const file = {
        version: 1 as const,
        name: "sample" + draw.id,
        address: "wss://mini.local:4000/",
        project: f.project,
        ca: yield* authority(),
      };
      const input = JSON.stringify(file);
      const replacement = { ...file, ca: yield* authority() };
      const fresh = JSON.stringify(replacement);
      let dials = 0;
      const dial = () =>
        Effect.suspend(() => {
          dials++;
          return wire(host);
        });
      const old = () => history(a.ledger);
      expect(
        (yield* Effect.flip(once(a.home, input, () => Effect.fail(failed("temporary")())))).reason,
      ).toBe("temporary");
      expect((yield* old()).saved).toEqual({ file });
      const home = yield* a.restart();
      expect((yield* once(home, undefined, dial)).binding).toEqual(binding);
      expect((yield* once(home, input, dial)).binding).toEqual(binding);
      const stable = yield* old();
      expect(stable.saved).toEqual({ file, binding });
      const proof = yield* handoff(host, prepared.key, file.ca, replacement.ca);
      const checks = yield* read(a.ledger, "secrets/uses/os/computer");
      for (const bad of ["{", JSON.stringify({ ...file, project: "wrong" }), fresh]) {
        expect(Result.isFailure(yield* Effect.result(once(home, bad, dial)))).toBe(true);
      }
      for (const altered of [
        { ...proof, ca: file.ca },
        { ...proof, previous: replacement.ca },
        ...[
          { root: id() },
          { prefix: "different" },
          { grant: second.grant },
          { issuer: id() },
          { sender: { ...binding.sender, actsFor: f.owner } },
          { sender: { ...binding.sender, key: second.key } },
        ].map((patch) => ({ ...proof, binding: { ...binding, ...patch } })),
      ]) {
        expect((yield* Effect.flip(once(home, fresh, dial, altered))).reason).toBe("trust");
      }
      expect(dials).toBe(2);
      expect(yield* read(a.ledger, "secrets/uses/os/computer")).toHaveLength(checks.length);
      const stopped = yield* Effect.forkChild(once(home, fresh, () => Effect.never, proof));
      yield* Fiber.interrupt(stopped);
      yield* Effect.flip(once(home, fresh, () => Effect.fail(failed("trust")()), proof));
      const broken = { ...home, ledger: { ...home.ledger, transaction: () => Effect.die("disk") } };
      expect((yield* Effect.exit(once(broken, fresh, dial, proof)))._tag).toBe("Failure");
      expect(yield* old()).toEqual(stable);
      const moved = { ...file, address: "wss://moved.local:4001/" };
      const stale = once(
        home,
        fresh,
        () => Effect.andThen(once(home, JSON.stringify(moved), dial), dial()),
        proof,
      );
      expect(Result.isFailure(yield* Effect.result(stale))).toBe(true);
      expect((yield* old()).saved?.file).toEqual(moved);
      yield* once(home, fresh, dial, proof);
      expect((yield* old()).saved).toEqual({ file: replacement, binding });
      expect((yield* once(yield* a.restart(), undefined, dial)).binding).toEqual(binding);
      expect(yield* read(f.ledger)).toHaveLength(0);
    }).pipe(Effect.scoped),
  depth,
);
it.effect.prop(
  "R1 only a temporary failure retries, closes each attempt and reports waiting once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, prepared, host } = yield* room(draw);
      yield* host.register(prepared);
      const file: ProjectFile = {
        version: 1,
        name: "sample" + draw.id,
        address: "wss://mini.local:4000/",
        project: f.project,
        ca: yield* authority(),
      };
      const lines: string[] = [];
      const print = (line: string) =>
        Effect.sync(() => {
          lines.push(line);
        });
      const shown = yield* Deferred.make<void>();
      let open = 0,
        attempts = 0;
      const dial = () =>
        Effect.gen(function* () {
          expect(open).toBe(0);
          open++;
          attempts++;
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              open--;
            }),
          );
          if (attempts < 3) return yield* failed("temporary")();
          return yield* wire(host);
        });
      const retry = { initial: Duration.millis(10), maximum: Duration.millis(20) };
      const waiting = yield* Effect.forkChild(
        run(a.home, JSON.stringify(file), dial, print, retry, () =>
          Deferred.succeed(shown, undefined).pipe(Effect.asVoid),
        ),
      );
      yield* TestClock.adjust("40 millis");
      yield* Deferred.await(shown);
      expect(attempts).toBe(3);
      expect(lines).toHaveLength(2);
      yield* Fiber.interrupt(waiting);
      expect(open).toBe(0);
      const secret = "must-not-render" + draw.word;
      const delegate = yield* Tracer.Tracer;
      const spans: Tracer.Span[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = delegate.span(options);
          spans.push(span);
          return span;
        },
      });
      for (const reason of ["unknown", "trust", "access", "storage"] as const) {
        let count = 0;
        const refusal = failed(reason)(secret);
        const result = yield* Effect.flip(
          run(
            a.home,
            undefined,
            () =>
              Effect.suspend(() => {
                count++;
                return Effect.fail(refusal);
              }),
            print,
            retry,
          ),
        ).pipe(Effect.withTracer(tracer));
        expect(result.reason).toBe(reason);
        expect(count).toBe(1);
        expect(diagnostic(result, file.name)).not.toContain(secret);
      }
      expect(JSON.stringify([lines, spans.map((s) => [s.name, [...s.attributes]])])).not.toContain(
        secret,
      );
      expect(JSON.stringify(lines)).not.toContain(file.ca);
    }).pipe(Effect.scoped),
  depth,
);

it("the lines that point at the project computer name it", () => {
  expect(
    (["trust", "file", "access"] as const).map((reason) => diagnostic(failed(reason)(), "sample")),
  ).toEqual([
    "Couldn’t verify sample. Get a fresh file from the project computer. [os.trust]",
    "Get a valid project file from the project computer. [os.file]",
    "Check this laptop’s access on the project computer. [os.access]",
  ]);
});

// Let the real Transport pinger observe one lost pong after a successful hello.
const silent = (host: ProjectHost) =>
  Effect.gen(function* () {
    const [client, server] = yield* Memory.pair;
    const { pong } = yield* Transport.pingFrames.pipe(Effect.provide(Format.layerJsonRpc));
    const socket = Socket.make({
      reader: server.reader,
      writer: Effect.map(server.writer, (w) => ({
        writeAll: w.writeAll,
        write: (frame) => (frame === pong ? Effect.void : w.write(frame)),
      })),
    });
    yield* Effect.forkScoped(
      Effect.scoped(gateway(host, socket, Duration.millis(10))).pipe(Effect.ignore),
    );
    return client;
  });
it.effect.prop(
  "R2 a missed pong on an established connection restarts sign-in",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, prepared, host } = yield* room(draw);
      yield* host.register(prepared);
      const input = JSON.stringify({
        version: 1,
        name: "sample",
        address: "wss://mini.local:4000/",
        project: f.project,
        ca: yield* authority(),
      });
      const lines: string[] = [];
      let attempts = 0;
      const shown = yield* Queue.unbounded<void>();
      const running = yield* Effect.forkChild(
        run(
          a.home,
          input,
          () => (++attempts === 1 ? silent(host) : wire(host)),
          (line) =>
            Effect.sync(() => {
              lines.push(line);
            }),
          { initial: Duration.millis(10), maximum: Duration.millis(20) },
          () => Queue.offer(shown, undefined).pipe(Effect.asVoid),
        ),
      );
      const connected = Effect.raceFirst(Queue.take(shown), Fiber.join(running));
      yield* connected;
      yield* TestClock.adjust("40 millis");
      yield* connected;
      const ready = `Connected to sample as ${f.member}.`;
      expect(lines).toEqual([ready, "Waiting for sample.", ready]);
      expect(attempts).toBe(2);
      yield* Fiber.interrupt(running);
    }).pipe(Effect.scoped),
  depth,
);
it.effect.prop(
  "R3 prolonged outages give one network hint each even for short retry caps",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, prepared, host } = yield* room(draw);
      yield* host.register(prepared);
      const input = JSON.stringify({
        version: 1,
        name: "sample",
        address: "wss://mini.local:4000/",
        project: f.project,
        ca: yield* authority(),
      });
      for (const cap of [10, 15, 20, 40]) {
        const lines: string[] = [];
        let attempts = 0;
        const next = yield* Queue.unbounded<void>();
        const tick = Queue.offer(next, undefined).pipe(Effect.asVoid);
        const running = yield* Effect.forkChild(
          run(
            a.home,
            input,
            () => {
              attempts++;
              if (attempts === 6) return silent(host);
              if (attempts === 11) return wire(host);
              return Effect.andThen(tick, Effect.fail(failed("temporary")()));
            },
            (line) =>
              Effect.sync(() => {
                lines.push(line);
              }),
            { initial: Duration.millis(10), maximum: Duration.millis(cap) },
            () =>
              Effect.suspend(() => {
                expect(lines).toHaveLength(attempts === 6 ? 3 : 6);
                return tick;
              }),
          ),
        );
        for (let i = 0; i < 11; i++) {
          yield* Effect.raceFirst(Queue.take(next), Fiber.join(running));
          yield* TestClock.adjust("80 millis");
        }
        const outage = [
          "Waiting for sample.",
          "Check the local network and the project computer’s local name.",
          `Connected to sample as ${f.member}.`,
        ];
        expect(lines).toEqual([...outage, ...outage]);
        yield* Fiber.interrupt(running);
      }
    }).pipe(Effect.scoped),
  depth,
);

// What a receiver does with each way the project can end a session it signed in.
// A code outside the first list must be added there on purpose.
it.effect.prop(
  "R4 a stopped project is waited for, and every other close or a malformed reply ends the receiver after one dial",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, prepared, host } = yield* room(draw);
      yield* host.register(prepared);
      const input = JSON.stringify({
        version: 1,
        name: "sample",
        address: "wss://mini.local:4000/",
        project: f.project,
        ca: yield* authority(),
      });
      const ready = `Connected to sample as ${f.member}.`;
      const start = Effect.fnUntraced(function* (end: Socket.CloseEvent | string, most: number) {
        const lines: string[] = [];
        const shown = yield* Queue.unbounded<void>();
        let attempts = 0;
        let project: Socket.Socket | undefined;
        const running = yield* Effect.forkChild(
          run(
            a.home,
            input,
            () =>
              Effect.gen(function* () {
                if (++attempts > most) return yield* Effect.die("dialed again");
                const [client, server] = yield* Memory.pair;
                project = server;
                yield* Effect.forkScoped(
                  Effect.scoped(gateway(host, server, Duration.seconds(10))).pipe(Effect.ignore),
                );
                return client;
              }),
            (line) =>
              Effect.sync(() => {
                lines.push(line);
              }),
            { initial: Duration.millis(10), maximum: Duration.millis(20) },
            () =>
              Effect.gen(function* () {
                if (attempts === 1 && project)
                  yield* Effect.scoped(
                    Effect.flatMap(project.writer, (writer) => writer.write(end)),
                  ).pipe(Effect.orDie);
                yield* Queue.offer(shown, undefined);
              }),
          ),
        );
        yield* Queue.take(shown);
        return { lines, running, shown, attempts: () => attempts };
      });
      for (const code of [1000, 1001, 1005, 1006, 1012, 1013]) {
        const seen = yield* start(new Socket.CloseEvent(code), 2);
        yield* TestClock.adjust("10 millis");
        yield* Effect.raceFirst(Queue.take(seen.shown), Fiber.join(seen.running));
        expect(seen.lines, String(code)).toEqual([ready, "Waiting for sample.", ready]);
        expect(seen.attempts()).toBe(2);
        yield* Fiber.interrupt(seen.running);
      }
      const others = [
        1002,
        1003,
        1007,
        1008,
        1009,
        1010,
        1011,
        1014,
        4000,
        3000 + (draw.word % 2000),
      ];
      for (const end of [...others.map((code) => new Socket.CloseEvent(code)), "{", "[]"]) {
        const seen = yield* start(end, 1);
        const failure = yield* Effect.flip(Fiber.join(seen.running)).pipe(
          Effect.raceFirst(Effect.forever(TestClock.adjust("20 millis"))),
        );
        expect(failure.reason).toBe("trust");
        expect(seen.lines).toHaveLength(2);
        expect(seen.lines[1]).toContain("os.trust");
        expect(seen.attempts()).toBe(1);
      }
    }).pipe(Effect.scoped),
  depth,
);

// What a receiver does when the network itself fails a dial, before the session
// opens or just after. A laptop can meet any of the first list on wake.
it.effect.prop(
  "R5 a network that is down or changing is waited for, and any other error ends the receiver after one dial",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, prepared, host } = yield* room(draw);
      yield* host.register(prepared);
      const input = JSON.stringify({
        version: 1,
        name: "sample",
        address: "wss://mini.local:4000/",
        project: f.project,
        ca: yield* authority(),
      });
      const start = Effect.fnUntraced(function* (code: string, opened: boolean, most: number) {
        const lines: string[] = [];
        const shown = yield* Deferred.make<void>();
        let attempts = 0;
        // Before it opens, a real socket gives this: an error event with the system error.
        // Once open, ws closes with 1006 instead (R4). The opened half guards our own reading.
        const broken = Effect.sync(() => {
          const socket = Object.assign(new EventTarget(), {
            readyState: opened ? 1 : 0,
            send: () => {},
            close: () => {},
          });
          const error = Object.assign(new Error(code), { code });
          queueMicrotask(() => socket.dispatchEvent(Object.assign(new Event("error"), { error })));
          return socket;
        });
        const running = yield* Effect.forkChild(
          run(
            a.home,
            input,
            () =>
              Effect.suspend(() => {
                if (++attempts > most) return Effect.die("dialed again");
                return attempts === 1 ? Socket.fromWebSocket(broken) : wire(host);
              }),
            (line) =>
              Effect.sync(() => {
                lines.push(line);
              }),
            { initial: Duration.millis(10), maximum: Duration.millis(20) },
            () => Effect.asVoid(Deferred.succeed(shown, undefined)),
          ),
        );
        return { lines, running, shown, attempts: () => attempts };
      });
      for (const opened of [false, true]) {
        for (const code of [
          "ECONNREFUSED",
          "EHOSTUNREACH",
          "ENETUNREACH",
          "ETIMEDOUT",
          "ECONNRESET",
          "EAI_AGAIN",
          "ENOTFOUND",
          "EPIPE",
          "EHOSTDOWN",
          "ENETDOWN",
          "EADDRNOTAVAIL",
          "ECONNABORTED",
        ]) {
          const seen = yield* start(code, opened, 2);
          yield* Effect.raceAllFirst([
            Deferred.await(seen.shown),
            Fiber.await(seen.running),
            Effect.forever(TestClock.adjust("20 millis")),
          ]);
          expect(seen.lines, code).toEqual([
            "Waiting for sample.",
            `Connected to sample as ${f.member}.`,
          ]);
          expect(seen.attempts()).toBe(2);
          yield* Fiber.interrupt(seen.running);
        }
        for (const [code, reason] of [
          ["EACCES", "unknown"],
          ["EMFILE", "unknown"],
          ["E" + draw.id, "unknown"],
          ["CERT_HAS_EXPIRED", "trust"],
          ["DEPTH_ZERO_SELF_SIGNED_CERT", "trust"],
        ] as const) {
          const seen = yield* start(code, opened, 1);
          const failure = yield* Effect.flip(Fiber.join(seen.running)).pipe(
            Effect.raceFirst(Effect.forever(TestClock.adjust("20 millis"))),
          );
          expect(failure.reason, code).toBe(reason);
          expect(seen.lines, code).toHaveLength(1);
          expect(seen.lines[0]).toContain(`os.${reason}`);
          expect(seen.attempts()).toBe(1);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);
