import { lstat, readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Stream, Option } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { fileOf, seed } from "./node.test-support.ts";
import { Computer, open, prepare } from "./node.ts";
import { authority } from "./Project.test-support.ts";
import { fixture } from "./Tree.test-support.ts";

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
