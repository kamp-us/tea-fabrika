import dns from "node:dns";
import { once } from "node:events";
import fs, { link, lstat, readdir, realpath, unlink } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { connect } from "node:tls";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Change } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { ConnectWait } from "@kalfa/transport";
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Queue,
  Scope,
  Stream,
  Option,
  Schedule,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";
import { vi } from "vitest";
import { WebSocket } from "ws";

import { fileOf, seed } from "./node.test-support.ts";
import { Computer, open, prepare, connectProject, confirmTrust } from "./node.ts";
import { authority, room } from "./Project.test-support.ts";
import { dial, projectService } from "./ProjectTLS.ts";
import { network } from "./Routing.test-support.ts";
import { read } from "./Send.test-support.ts";
import { fixture } from "./Tree.test-support.ts";
import { run } from "./Up.ts";

// The child sees only the loopback mapping, and never uses the machine's DNS.
const lookup = `
import dns from "node:dns";
dns.lookup=(host,options,callback)=>{
 if(!["mini.local","other.local"].includes(host))throw new Error("unexpected hostname");
 const a={address:"127.0.0.1",family:4};
 queueMicrotask(()=>options.all?callback(null,[a]):callback(null,a.address,a.family));
};
`;
const bin = join(import.meta.dirname, "bin.ts");
const options = { hostname: "mini.local", name: "sample", port: 0, bind: "127.0.0.1" };
it.live(
  "N1 scenario: the installed command trusts only the prepared project in a separate home, through renewal and restart",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
        Effect.promise(() => realpath(path)),
      );
      const a = yield* scratch;
      const b = yield* scratch;
      const third = yield* scratch;
      const local = (root: string) => join(root, ".kalfa", "personal");
      const mapper = join(a, "lookup.mjs");
      yield* fs.writeFileString(mapper, lookup);
      const path = join(a, "project.json");
      const start = Effect.fnUntraced(function* (root: string, importing: boolean) {
        const args = ["--import", mapper, bin, "up", ...(importing ? [path] : [])];
        const child = yield* spawner.spawn(
          ChildProcess.make(process.execPath, args, {
            cwd: root,
            env: { HOME: root },
            extendEnv: false,
          }),
        );
        const line = yield* child.stdout.pipe(
          Stream.merge(child.stderr),
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runHead,
        );
        return Option.getOrElse(line, () => "");
      }, Effect.scoped);
      const f = yield* fixture({ id: 25, word: 8, order: true });
      const project = Computer.cases.project.make({ project: f.project, place: f.computer });
      const file = yield* fileOf;
      const runner = open({ computer: project, file, senders: [f.host], programs: [] });
      yield* Effect.scoped(runner);
      yield* seed(file, f.ledger);
      const prepared = yield* prepare(f.project, f.member, f.other, local(a));
      expect(yield* prepare(f.project, f.member, f.other, local(a))).toEqual(prepared);
      const second = yield* prepare(f.project, f.owner, f.device, local(b));
      const keys = join(local(a), "keys");
      const checkMode = Effect.fnUntraced(function* (folder: string) {
        const files = yield* Effect.promise(() => readdir(folder));
        expect(files.length).toBeGreaterThan(0);
        for (const name of files)
          expect((yield* Effect.promise(() => lstat(join(folder, name)))).mode & 0o077).toBe(0);
      });
      yield* checkMode(keys);
      const first = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = (yield* runner).gateway ?? expect.fail("project gateway");
          yield* host.register(prepared);
          yield* host.register(second);
          const data = yield* host.setup(options);
          expect(Object.keys(data).sort()).toEqual(["address", "ca", "name", "project", "version"]);
          yield* checkMode(join(homedir(), ".kalfa", "authorities"));
          yield* fs.writeFileString(path, JSON.stringify(data));
          expect(yield* start(third, true)).toContain("os.access");
          // On first import the TLS handshake itself must refuse an unrelated authority.
          yield* fs.writeFileString(path, JSON.stringify({ ...data, ca: yield* authority() }));
          expect(yield* start(a, true)).toContain("os.trust");
          yield* fs.writeFileString(path, JSON.stringify(data));
          for (const [root, human] of [
            [a, f.member],
            [b, f.owner],
          ] as const) {
            expect(yield* start(root, true)).toBe(`Connected to sample as ${human}.`);
          }
          for (const changed of [
            { address: data.address.replace("mini.local", "other.local") },
            { ca: yield* authority() },
          ]) {
            yield* fs.writeFileString(path, JSON.stringify({ ...data, ...changed }));
            expect(yield* start(a, true)).toContain("os.trust");
          }
          yield* fs.remove(path);
          expect(yield* start(a, false)).toBe(`Connected to sample as ${f.member}.`);
          return data;
        }),
      );
      const host = (yield* runner).gateway ?? expect.fail("project gateway");
      const renewed = yield* host.listen(options);
      expect(renewed.ca === first.ca).toBe(true);
      yield* fs.writeFileString(path, JSON.stringify(renewed));
      expect(yield* start(b, true)).toBe(`Connected to sample as ${f.owner}.`);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const temporary = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  Effect.flatMap(fs.makeTempDirectoryScoped(), (path) => Effect.promise(() => realpath(path))),
);
it.effect("N2 a running listener renews its leaf without changing the authority or port", () =>
  Effect.gen(function* () {
    const { f, host } = yield* room({ id: 27, word: 9, order: false });
    const service = projectService(host, f.runner, yield* temporary);
    const data = yield* service.setup(options);
    const leaf = Effect.callback<string, Error>((resume) => {
      const client = connect({
        host: options.bind,
        port: Number(new URL(data.address).port),
        servername: options.hostname,
        ca: data.ca,
        rejectUnauthorized: true,
      });
      client.once("secureConnect", () => {
        const fingerprint = client.getPeerCertificate().fingerprint256;
        client.destroy();
        resume(Effect.succeed(fingerprint));
      });
      client.once("error", (error) => resume(Effect.fail(error)));
      return Effect.sync(() => {
        client.destroy();
      });
    });
    const first = yield* leaf;
    yield* TestClock.adjust("11 weeks");
    // The clock starts renewal. Let the real certificate issuer finish.
    const renewed = yield* TestClock.withLive(
      Effect.repeat(leaf, {
        while: (seen) => seen === first,
        times: 25,
        schedule: Schedule.spaced("20 millis"),
      }),
    );
    expect(renewed === first).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Every name this process looks up is the prepared host, and it is this machine.
const loopback = Effect.suspend(() => {
  const original = dns.lookup;
  return Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(dns, "lookup").mockImplementation((name, ...args) => {
        if (name !== options.hostname && name !== options.bind)
          throw new Error("unexpected hostname");
        Reflect.apply(original, dns, [options.bind, ...args]);
      }),
    ),
    (spy) =>
      Effect.sync(() => {
        spy.mockRestore();
        syncBuiltinESMExports();
      }),
  );
});

it.live("N3 failed replacements leave one predecessor for confirmation and reconnect", () =>
  Effect.gen(function* () {
    const { f, host } = yield* room({ id: 28, word: 10, order: true });
    const home = yield* temporary;
    const folder = yield* temporary;
    const service = projectService(host, f.runner, folder);
    const prepared = yield* prepare(f.project, f.member, f.other, home);
    const binding = yield* service.register(prepared);
    yield* loopback;
    const initial = yield* service.setup(options);
    yield* Effect.scoped(connectProject(JSON.stringify(initial), home));
    const occupied = Number(new URL(initial.address).port);
    const replace = (port: number) =>
      Effect.scoped(service.replace({ ...options, port }, initial.ca));
    const outcome = (port: number) =>
      Effect.match(replace(port), {
        onFailure: (error) => error.reason,
        onSuccess: () => "published",
      });
    expect(yield* outcome(-1)).toBe("trust");
    expect((yield* read(f.ledger, "os/authority")).length).toBe(1);

    const revision = host.root + "-2.json";
    const path = join(folder, revision);
    const write = fs.writeFile;
    const duringWrite = Effect.fnUntraced(function* (interrupt: typeof write) {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const spy = vi.spyOn(fs, "writeFile").mockImplementationOnce(interrupt);
          syncBuiltinESMExports();
          return spy;
        }),
        (spy) =>
          Effect.sync(() => {
            spy.mockRestore();
            syncBuiltinESMExports();
          }),
      );
      expect(yield* outcome(0)).toBe("storage");
      expect((yield* read(f.ledger, "os/authority")).length).toBe(1);
    }, Effect.scoped);

    // Stop between opening the file and writing its contents.
    let visible: boolean | undefined;
    yield* duringWrite(async (file, _data, settings) => {
      await write(file, "", settings);
      visible = (await readdir(folder)).includes(revision);
      throw new Error("interrupted write");
    });
    expect(visible).toBe(false);
    expect((yield* Effect.scoped(service.listen(options))).ca === initial.ca).toBe(true);

    // A competing replacement stages a complete file but cannot bind.
    let staged: bigint | undefined;
    let competing: string | undefined;
    yield* duringWrite(async (file, data, settings) => {
      await write(file, data, settings);
      competing = await Effect.runPromise(outcome(occupied));
      staged = (await lstat(path, { bigint: true })).ino;
    });
    expect(competing).toBe("storage");
    expect((yield* Effect.promise(() => lstat(path, { bigint: true }))).ino).toBe(staged);

    // Refuse unrelated links. A crash after publication may leave the staging link.
    const other = join(folder, "other");
    yield* Effect.promise(() => link(path, other));
    expect(yield* outcome(0)).toBe("storage");
    yield* Effect.promise(() => unlink(other));
    yield* Effect.promise(() => link(path, path + "." + crypto.randomUUID() + ".tmp"));
    const issued = yield* replace(0);
    const saved = yield* Effect.promise(() => lstat(path, { bigint: true }));
    expect(saved.ino).toBe(staged);
    expect(saved.nlink).toBe(1n);
    const next = yield* service.replace(options, initial.ca);
    expect(next.ca === issued.ca).toBe(true);
    expect((yield* read(f.ledger, "os/authority")).length).toBe(2);
    expect(next.ca === initial.ca).toBe(false);
    const evidence = yield* service.confirm(prepared.key);
    expect(evidence.previous === initial.ca).toBe(true);
    expect(evidence.ca === next.ca).toBe(true);
    expect(
      (yield* Effect.scoped(confirmTrust(JSON.stringify(next), evidence, home))).binding,
    ).toEqual(binding);
    expect((yield* Effect.scoped(connectProject(undefined, home))).binding).toEqual(binding);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

/** Records the code the receiver itself reads when a session ends. */
const recorded = <E, R>(dialed: Effect.Effect<Socket.Socket, E, R>, codes: number[]) =>
  Effect.map(dialed, (socket) =>
    Socket.make({
      writer: socket.writer,
      reader: Effect.map(socket.reader, (reader) => ({
        ...reader,
        pull: Effect.tapError(reader.pull, ({ reason }) =>
          Effect.sync(() => {
            if (reason._tag === "SocketCloseError") codes.push(reason.code);
          }),
        ),
      })),
    }),
  );
it.live(
  "N4 a receiver returns by itself after normal project stops, idle and mid-call, until its access is withdrawn",
  () =>
    Effect.gen(function* () {
      const { A, a, f, host, left, project, third, send, accepted, mail } = yield* network({
        id: 29,
        word: 11,
        order: true,
      });
      yield* loopback;
      const waiting = yield* Deferred.make<void>();
      let holding = true;
      const service = projectService(
        {
          ...host,
          // Save the answer, then keep it until the project stops.
          exchange: (binding, op) =>
            host
              .exchange(binding, op)
              .pipe(
                Effect.tap(() =>
                  holding && op._tag === "route"
                    ? Effect.andThen(Deferred.succeed(waiting, undefined), Effect.never)
                    : Effect.void,
                ),
              ),
        },
        f.runner,
        yield* temporary,
      );
      const open = Effect.fnUntraced(function* (start: typeof service.listen, port: number) {
        const scope = yield* Scope.fork(yield* Effect.scope);
        const file = yield* start({ ...options, port }).pipe(Scope.provide(scope));
        return {
          file,
          port: Number(new URL(file.address).port),
          stop: Scope.close(scope, Exit.void),
        };
      });
      let running = yield* open(service.setup, 0);
      const { file, port } = running;
      const refused = new WebSocket(file.address, { ca: file.ca });
      const refusal = once(refused, "close");
      yield* Effect.promise(() => once(refused, "message"));
      refused.send("{");
      expect((yield* Effect.promise(() => refusal))[0]).toBe(1011);
      const codes: number[] = [];
      const lines = yield* Queue.unbounded<string>();
      let dials = 0;
      const wait = Duration.seconds(5);
      const worker = yield* Effect.forkScoped(
        run(
          a.home,
          JSON.stringify(file),
          (target) =>
            Effect.suspend(() => {
              dials++;
              return recorded(dial(wait)(target), codes);
            }),
          (line) => Queue.offer(lines, line).pipe(Effect.asVoid),
          { initial: Duration.millis(20), maximum: Duration.millis(80) },
          undefined,
          A,
        ).pipe(Effect.provide(ConnectWait.layer(wait))),
      );
      const line = Effect.raceFirst(Queue.take(lines), Fiber.join(worker));
      const ready = `Connected to sample as ${f.member}.`;
      const hint = "Check the local network and the project computer’s local name.";
      const past = Effect.repeat(line, { while: (seen) => seen === hint });
      expect(yield* line).toBe(ready);

      yield* running.stop;
      expect(yield* line).toBe("Waiting for sample.");
      yield* send(A, project, third.to);
      running = yield* open(service.listen, port);
      expect(yield* past).toBe(ready);

      yield* Deferred.await(waiting);
      yield* running.stop;
      holding = false;
      expect(yield* line).toBe("Waiting for sample.");
      expect(yield* mail(f.ledger)).toHaveLength(1);
      running = yield* open(service.listen, port);
      expect(yield* past).toBe(ready);
      yield* Stream.runHead(a.ledger.follow("os/answers", Revision.make(0))).pipe(
        Effect.raceFirst(Fiber.join(worker)),
      );
      yield* accepted(A);
      expect(yield* mail(f.ledger)).toHaveLength(1);

      yield* running.stop;
      expect(yield* line).toBe("Waiting for sample.");
      // Installed receivers wait on 1001 and end on a close with no code. A stop
      // also cuts the socket, so one close frame may not get out (1006).
      expect(codes).toContain(1001);
      expect(codes.filter((code) => code !== 1001 && code !== 1006)).toEqual([]);
      yield* f.submit(Change.Revoked.make({ project: f.project, key: left.sender.key }), f.other);
      yield* open(service.listen, port);
      expect((yield* Effect.flip(Fiber.join(worker))).reason).toBe("access");
      expect((yield* Queue.takeAll(lines)).at(-1)).toContain("os.access");
      const last = dials;
      yield* Effect.sleep("200 millis");
      expect(dials).toBe(last);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plant: close with 1001 on a defect, and the receiver dials again.
it.live(
  "N5 a defect in a project session closes with 1011 and ends the receiver after one dial",
  () =>
    Effect.gen(function* () {
      const { A, a, f, host } = yield* network({ id: 30, word: 12, order: true });
      yield* loopback;
      const service = projectService(
        { ...host, exchange: () => Effect.die("broken") },
        f.runner,
        yield* temporary,
      );
      const file = yield* service.setup({ ...options, port: 0 });
      const codes: number[] = [];
      const lines: string[] = [];
      let dials = 0;
      const wait = Duration.seconds(5);
      const failure = yield* run(
        a.home,
        JSON.stringify(file),
        (target) =>
          Effect.suspend(() =>
            ++dials > 1 ? Effect.die("dialed again") : recorded(dial(wait)(target), codes),
          ),
        (line) =>
          Effect.sync(() => {
            lines.push(line);
          }),
        { initial: Duration.millis(20), maximum: Duration.millis(80) },
        undefined,
        A,
      ).pipe(Effect.provide(ConnectWait.layer(wait)), Effect.flip);
      expect(failure.reason).toBe("trust");
      expect(codes).toEqual([1011]);
      expect(lines).toHaveLength(2);
      expect(lines[1]).toContain("os.trust");
      expect(dials).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
