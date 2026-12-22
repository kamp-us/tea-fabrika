import { X509Certificate } from "node:crypto";
import dns from "node:dns";
import { once } from "node:events";
import fs, { chmod, link, lstat, readdir, readFile, realpath, unlink } from "node:fs/promises";
import { get } from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { connect } from "node:tls";
import { inspect } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Change } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { ConnectWait } from "@kalfa/transport";
import {
  ConfigProvider,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Queue,
  Redacted,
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

import { earlier, secretsOf } from "./Authority.test-support.ts";
import { makeAuthority } from "./Authority.ts";
import { freePort } from "./Browser.test-support.ts";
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

/** The same start, on a project computer whose settings give this address for its page. */
const paged = (port: number) =>
  Effect.provideService(
    ConfigProvider.ConfigProvider,
    ConfigProvider.fromEnv({ env: { KALFA_APPROVAL_ADDRESS: `https://mini.local:${port}` } }),
  );
/** What a browser that trusts this authority gets from the page's address, or nothing after a moment. */
const visited = (ca: string, port: number, name = "mini.local") =>
  Effect.callback<string | undefined>((resume) => {
    const asked = get(
      {
        host: options.bind,
        port,
        path: "/approve",
        ca,
        servername: "mini.local",
        headers: { host: `${name}:${port}` },
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (part) => (body += part));
        response.on("end", () => resume(Effect.succeed(body)));
      },
    );
    asked.on("error", () => resume(Effect.succeed(undefined)));
    return Effect.sync(() => asked.destroy());
  }).pipe(Effect.timeoutOrElse({ duration: "1 second", orElse: () => Effect.succeed(undefined) }));
const contents = (folder: string) =>
  Effect.promise(async () =>
    Promise.all(
      (await readdir(folder)).sort().map(async (name) => {
        const { mode, mtimeMs } = await lstat(join(folder, name));
        return { name, mode, mtimeMs, text: await readFile(join(folder, name), "utf8") };
      }),
    ),
  );

// Plant: check only the server's certificate against the name.
it.live("A3 a project whose name is not the one its authority is limited to does not start", () =>
  Effect.gen(function* () {
    const { f, host } = yield* room({ id: 31, word: 13, order: true });
    const folder = yield* temporary;
    const service = projectService(host, f.runner, folder);
    const { ca } = yield* Effect.scoped(service.setup(options));
    const before = yield* contents(folder);
    for (const hostname of ["other.local", "mini2.local"]) {
      const refused = yield* Effect.flip(Effect.scoped(service.listen({ ...options, hostname })));
      expect(refused.reason).toBe("trust");
      expect(String(refused.cause && Redacted.value(refused.cause))).toContain("another name");
    }
    expect((yield* read(f.ledger, "os/authority")).length).toBe(1);
    expect(yield* contents(folder)).toEqual(before);
    // The same name in another spelling is the same name.
    for (const hostname of ["mini.local", "MINI.local"])
      expect((yield* Effect.scoped(service.listen({ ...options, hostname }))).ca).toBe(ca);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plant: give the check no project to compare with.
it.live("A3 a project whose authority has another project's name does not start", () =>
  Effect.gen(function* () {
    for (const own of [false, true]) {
      const { f, host } = yield* room({ id: 36, word: 18, order: own });
      const folder = yield* temporary;
      yield* Effect.promise(async () => {
        const made = await makeAuthority({
          project: own ? f.project : f.project + "x",
          hostname: options.hostname,
          expires: Date.now() + 86_400_000,
        });
        await fs.writeFile(
          join(folder, host.root + "-1.json"),
          JSON.stringify({ root: host.root, project: f.project, ...made }),
          { mode: 0o600 },
        );
      });
      const service = projectService(host, f.runner, folder);
      const started = yield* Effect.result(Effect.scoped(service.setup(options)));
      expect(started._tag).toBe(own ? "Success" : "Failure");
      if (started._tag === "Failure") expect(started.failure.reason).toBe("trust");
      expect((yield* read(f.ledger, "os/authority")).length).toBe(own ? 1 : 0);
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plant: mount the page without reading the limit.
it.live(
  "A4 an old home, whose authority has no limit, connects its laptops as before, gets no page and stays as it is",
  () =>
    Effect.gen(function* () {
      yield* loopback;
      for (const [old, address] of [
        [true, true],
        [true, false],
        [false, true],
      ] as const) {
        const { f, host } = yield* room({ id: 32, word: 14, order: old });
        const home = yield* temporary;
        const folder = yield* temporary;
        const service = projectService(host, f.runner, folder);
        const prepared = yield* prepare(f.project, f.member, f.other, home);
        yield* service.register(prepared);
        const made = yield* Effect.promise(() => earlier(f.project));
        if (old)
          yield* Effect.promise(() =>
            fs.writeFile(
              join(folder, host.root + "-1.json"),
              JSON.stringify({ root: host.root, project: f.project, ...made }),
              { mode: 0o600 },
            ),
          );
        const port = yield* Effect.promise(freePort);
        const first = yield* Effect.scoped(service.setup({ ...options, port }));
        expect(first.ca === made.cert).toBe(old);
        const before = yield* contents(folder);
        yield* Effect.gen(function* () {
          const again = service.listen({ ...options, port });
          const file = yield* address ? paged(port)(again) : again;
          expect(file).toEqual(first);
          const { binding } = yield* Effect.scoped(connectProject(JSON.stringify(file), home));
          expect(binding.sender.actsFor).toBe(f.member);
          const seen = yield* visited(file.ca, port);
          if (old) expect(seen).toBeUndefined();
          else expect(seen ?? "nothing").toContain("/approve.js");
        }).pipe(Effect.scoped);
        expect(yield* contents(folder)).toEqual(before);
        expect(yield* read(f.ledger, "os/authority")).toHaveLength(1);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plants: publish the key with the certificate; save the file for others to read; put the key in an error.
it.live("A5 the authority's private key is only in its own private file", () =>
  Effect.gen(function* () {
    const { f, host } = yield* room({ id: 33, word: 15, order: false });
    yield* loopback;
    const home = yield* temporary;
    const folder = join(yield* temporary, "authorities");
    const service = projectService(host, f.runner, folder);
    yield* service.register(yield* prepare(f.project, f.member, f.other, home));
    const file = yield* service.setup(options);
    yield* Effect.scoped(connectProject(JSON.stringify(file), home));
    const path = join(folder, host.root + "-1.json");
    expect(yield* Effect.promise(() => readdir(folder))).toEqual([host.root + "-1.json"]);
    expect((yield* Effect.promise(() => lstat(folder))).mode & 0o777).toBe(0o700);
    expect((yield* Effect.promise(() => lstat(path))).mode & 0o777).toBe(0o600);
    const { key } = JSON.parse(yield* Effect.promise(() => readFile(path, "utf8"))) as {
      key: string;
    };
    const failures = [
      yield* Effect.flip(Effect.scoped(service.listen({ ...options, hostname: "other.local" }))),
      yield* Effect.flip(Effect.scoped(service.replace(options, "another"))),
    ];
    // A file that others can read is refused, and the refusal does not quote it.
    yield* Effect.promise(() => chmod(path, 0o644));
    failures.push(yield* Effect.flip(Effect.scoped(service.listen(options))));
    const seen: unknown[] = [
      file,
      ...failures,
      ...failures.map(({ cause }) => cause && Redacted.value(cause)),
    ];
    for (const stream of yield* Stream.runCollect(f.ledger.streams("")))
      seen.push(...(yield* read(f.ledger, stream)));
    const kept = yield* Effect.promise(async () => {
      const files = await readdir(home, { recursive: true, withFileTypes: true });
      return Promise.all(
        files
          .filter((one) => one.isFile())
          .map((one) => readFile(join(one.parentPath, one.name), "latin1")),
      );
    });
    expect(kept.length).toBeGreaterThan(1);
    const all = seen.map((one) => inspect(one, { depth: 20 }) + String(one) + JSON.stringify(one));
    const text = [...all, ...kept].join("\n");
    expect(text).toContain(file.project);
    for (const secret of secretsOf(key))
      expect(text.includes(secret), "the private key").toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plants: make the page's address before the port is known; keep the old 520 weeks; leave the page out without an address.
it.live(
  "P10 a new project has its page with no setting, at the name and port it really listens on, and an authority of 104 weeks",
  () =>
    Effect.gen(function* () {
      const { f, host } = yield* room({ id: 34, word: 16, order: true });
      const service = projectService(host, f.runner, yield* temporary);
      const file = yield* service.setup({ ...options, hostname: "MINI.local" });
      const { port } = new URL(file.address);
      expect(Number(port)).toBeGreaterThan(0);
      expect((yield* visited(file.ca, Number(port))) ?? "nothing").toContain("/approve.js");
      const { validFromDate, validToDate } = new X509Certificate(file.ca);
      const weeks = (validToDate.getTime() - validFromDate.getTime()) / 604_800_000;
      expect(weeks).toBeCloseTo(104, 3);
      // Another name at the same port is not the page's.
      expect(yield* visited(file.ca, Number(port), "other.local")).not.toContain("/approve.js");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Plants: mount the page only once it is ready, and nothing before; answer each early request with nothing.
it.live(
  "P10 a request that comes after the port opened and before the page is ready waits, and then gets the page",
  () =>
    Effect.gen(function* () {
      const { f, host } = yield* room({ id: 35, word: 17, order: true });
      const bound = yield* Deferred.make<void>();
      const goOn = yield* Deferred.make<void>();
      // The certificate is saved after the bind, so this stops right between the two.
      const ledger = {
        ...f.runner,
        append: ((...args) =>
          args[0] === "os/authority"
            ? Deferred.succeed(bound, undefined).pipe(
                Effect.andThen(Deferred.await(goOn)),
                Effect.andThen(f.runner.append(...args)),
              )
            : f.runner.append(...args)) as typeof f.runner.append,
      };
      const folder = yield* temporary;
      const service = projectService(host, ledger, folder);
      const port = yield* Effect.promise(freePort);
      const started = yield* Effect.forkScoped(service.setup({ ...options, port }));
      yield* Deferred.await(bound);
      const saved = yield* Effect.promise(() =>
        readFile(join(folder, host.root + "-1.json"), "utf8"),
      );
      const { cert } = JSON.parse(saved) as { cert: string };
      const early = yield* Effect.forkScoped(
        Effect.all([visited(cert, port), visited(cert, port)], { concurrency: 2 }),
      );
      yield* Effect.sleep("200 millis");
      expect(early.pollUnsafe()).toBeUndefined();
      yield* Deferred.succeed(goOn, undefined);
      yield* Fiber.join(started);
      for (const seen of yield* Fiber.join(early))
        expect(seen ?? "nothing").toContain("/approve.js");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
