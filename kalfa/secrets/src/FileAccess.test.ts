import { expect, it } from "@effect/vitest";
import { Unify, Cause, Deferred, Effect, Exit, Fiber, Result } from "effect";

import { directory, home, model, name, pathOf, ports, read } from "./FileStore.test-support.ts";
import { macAccess } from "./internal/file/acl.ts";
import { type Info } from "./internal/file/disk.ts";
import { marker, outcome, SEED } from "./Secrets.test-support.ts";
import { ed25519 } from "./Signature.ts";

const run = { arbitrary: { runs: 8, seed: SEED } };

it.effect.prop(
  "F4 refuse unsafe objects and changed handles before touching contents, distinguish absence and give safe repair instructions",
  { text: marker },
  ({ text }) =>
    Effect.gen(function* () {
      const path = yield* pathOf(name);
      const { generate } = ports();
      for (const target of [directory, path]) {
        const folder = target === directory;
        const mode = folder ? 0o700n : 0o600n;
        const patches: Partial<Info>[] = [
          { uid: 8n },
          { uid: undefined },
          { mode: mode | 0o040n },
          { mode: mode | 0o004n },
          { kind: "link" },
          { kind: folder ? "file" : "directory" },
          { kind: "special" },
          { ino: 0n },
          { acl: "unknown" },
          { acl: "grant" },
          { acl: "inherited" },
        ];
        if (!folder) patches.push({ nlink: 2n }, { mtimeNs: undefined }, { ctimeNs: undefined });
        for (const patch of patches) {
          const fs = model();
          fs.put(path, text);
          fs.change(target, patch);
          for (const operation of [read(), generate(name, name, ed25519)]) {
            const error = yield* Unify.unify(operation).pipe(
              Effect.provide(fs.layer()),
              Effect.flip,
            );
            expect(error._tag).toBe("StoreFailed");
            expect(Boolean(error.hint && error.message.includes(error.hint))).toBe(true);
            expect(error.message.includes(target)).toBe(false);
          }
          expect(fs.events).not.toContain("read");
          expect(fs.events).not.toContain("write");
        }
        const absent = model();
        absent.entries.delete(target);
        expect(outcome(yield* read().pipe(Effect.provide(absent.layer())))).toBe("missing absent");
      }
      for (const patch of [
        { uid: 99n },
        { mode: 0o722n },
        { kind: "link" },
        { acl: "inherited" },
      ] as const) {
        const fs = model();
        fs.entries.delete(directory);
        fs.change(home, patch);
        yield* Effect.flip(generate(name, name, ed25519).pipe(Effect.provide(fs.layer())));
        expect(fs.entries.has(directory)).toBe(false);
      }
      for (const target of [path, directory]) {
        const fs = model();
        fs.put(path, text);
        fs.hooks.beforeOpen = () => {
          fs.put(target, text, target === directory);
        };
        yield* Effect.flip(read().pipe(Effect.provide(fs.layer())));
        expect(fs.events).not.toContain("read");
      }
      const fs = model();
      fs.hooks.created = (target) => fs.change(target, { mode: 0o640n });
      yield* Effect.flip(generate(name, name, ed25519).pipe(Effect.provide(fs.layer())));
      expect(fs.events).not.toContain("write");
      expect(fs.entries.has(path)).toBe(false);
    }),
  run,
);

it.effect.prop(
  "F6 one publication wins, staging failures and interruption keep the original and remove only owned names",
  { text: marker },
  ({ text }) =>
    Effect.gen(function* () {
      const path = yield* pathOf(name);
      const { generate, rotate } = ports();
      const make = generate(name, name, ed25519);
      const renew = rotate(name, name, ed25519);
      const fs = model();
      const made = yield* Effect.all([make, make], { concurrency: 2 }).pipe(
        Effect.provide(fs.layer()),
      );
      expect(made.map((answer) => answer._tag).sort()).toEqual(["Found", "Taken"]);
      expect(fs.events).toContain("link");
      expect(fs.events).not.toContain("rename");
      for (const initial of ["missing", "empty", "generated"]) {
        const operation = initial === "generated" ? renew : make;
        for (const fault of [
          "write",
          "sync",
          initial === "missing" ? "link" : "rename",
          "interrupt",
          "manual",
          "foreign",
          "directory",
          "locked",
        ]) {
          if (fault === "locked" && initial === "missing") continue;
          const disk = model();
          const layer = disk.layer();
          if (initial === "empty") disk.put(path);
          if (initial === "generated") yield* make.pipe(Effect.provide(layer));
          const before = disk.entries.get(path);
          let foreign = "";
          disk.events.length = 0;
          disk.hooks.failure = fault;
          if (fault === "locked") {
            foreign = path + ".lock";
            disk.put(foreign, text);
          }
          disk.hooks.staged = (stage) => {
            if (fault === "manual") disk.put(path, text);
            if (fault === "directory") disk.put(directory, "", true);
            if (fault === "foreign") {
              foreign = stage;
              disk.put(foreign, text);
            }
          };
          if (fault === "interrupt") {
            const entered = yield* Deferred.make<void>();
            disk.hooks.duringWrite = Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Effect.never),
            );
            const fiber = yield* Unify.unify(operation).pipe(
              Effect.provide(layer),
              Effect.forkChild,
            );
            yield* Deferred.await(entered);
            yield* Fiber.interrupt(fiber);
            const exit = yield* Fiber.await(fiber);
            expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true);
          } else {
            const result = yield* Unify.unify(operation).pipe(Effect.provide(layer), Effect.result);
            expect(Result.isFailure(result) || result.success._tag !== "Found", fault).toBe(true);
            if (fault === "manual" && initial !== "generated")
              expect(Result.isSuccess(result) && result.success._tag === "Taken").toBe(true);
          }
          expect(
            fault === "manual"
              ? disk.entries.get(path)?.text === text
              : disk.entries.get(path) === before,
            fault,
          ).toBe(true);
          if (foreign) expect(disk.entries.get(foreign)?.text === text).toBe(true);
          if (fault !== "directory")
            expect(
              [...disk.entries.keys()].filter((each) => each !== foreign && each !== path),
            ).toEqual([home, directory]);
        }
      }
    }),
  run,
);

it.effect.prop(
  "F4 on Windows only a private ACL permits content access and on macOS direct, inherited and unreadable grants fail closed",
  { text: marker },
  ({ text }) =>
    Effect.gen(function* () {
      const path = yield* pathOf(name);
      for (const acl of ["private", "trusted", "grant", "inherited", "unknown"] as const) {
        for (const target of [directory, path]) {
          const fs = model(undefined, "win32");
          fs.put(path, text);
          fs.change(target, { mode: 0o777n, acl });
          const answer = yield* read().pipe(Effect.provide(fs.layer()), Effect.result);
          expect(Result.isSuccess(answer) && answer.success._tag === "Found").toBe(
            acl === "private",
          );
          expect(fs.events.includes("read")).toBe(acl === "private");
        }
      }
      const entry = "drwx------+ " + text;
      expect(macAccess("drwx------  " + text)).toBe("private");
      expect(macAccess(entry + "\n 0: group:everyone deny delete")).toBe("private");
      for (const rule of [
        "",
        " 0: user:" + text + " allow read",
        " 0: group:everyone inherited allow read",
        text,
      ]) {
        expect(macAccess(entry + "\n" + rule)).not.toBe("private");
      }
    }),
  run,
);

it.effect.prop(
  "F6 a competing generate waits for private publication from an empty or absent file",
  { text: marker },
  ({ text }) =>
    Effect.gen(function* () {
      const path = yield* pathOf(name);
      for (const empty of [true, false]) {
        const fs = model();
        if (empty) fs.put(path);
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const waiting = yield* Deferred.make<void>();
        const gate = Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
        );
        if (empty) fs.hooks.beforeRename = gate;
        else fs.hooks.afterLink = gate;
        fs.hooks.waiting = Deferred.succeed(waiting, undefined).pipe(
          Effect.andThen(Effect.yieldNow),
          Effect.as(true),
        );
        const make = ports().generate(name, name, ed25519).pipe(Effect.provide(fs.layer()));
        const winner = yield* Effect.forkChild(make);
        yield* Deferred.await(entered);
        const loser = yield* Effect.forkChild(make);
        const blocked = yield* Effect.race(
          Deferred.await(waiting).pipe(Effect.as(true)),
          Fiber.await(loser).pipe(Effect.as(false)),
        );
        // Keep publication paused over many scheduling turns, then let the owner finish.
        for (const _ of text) yield* Effect.yieldNow;
        yield* Deferred.succeed(release, undefined);
        const answers = yield* Effect.all([Fiber.join(winner), Fiber.join(loser)]);
        expect(answers.map((answer) => answer._tag)).toEqual(["Found", "Taken"]);
        expect(blocked).toBe(true);
        expect([...fs.entries.keys()]).toEqual([home, directory, path]);
      }
    }),
  run,
);

it.effect.prop(
  "F6 a failed first metadata check cleans up only its reservation and a retry succeeds",
  { text: marker },
  ({ text }) =>
    Effect.gen(function* () {
      const path = yield* pathOf(name);
      for (const lock of [false, true]) {
        for (const changed of [false, true]) {
          const fs = model();
          if (lock) fs.put(path);
          const initial = fs.entries.get(path);
          let reserved = "";
          fs.hooks.metadata = (at) => {
            if (reserved || at === path || at.endsWith(".lock") !== lock) return false;
            reserved = at;
            if (changed) fs.put(at, text);
            return true;
          };
          const make = ports().generate(name, name, ed25519).pipe(Effect.provide(fs.layer()));
          expect((yield* Effect.flip(make))._tag).toBe("StoreFailed");
          expect(reserved.length > 0).toBe(true);
          expect(fs.entries.get(path) === initial).toBe(true);
          expect(fs.entries.has(reserved)).toBe(changed);
          if (changed) {
            expect(fs.entries.get(reserved)?.text === text).toBe(true);
            fs.entries.delete(reserved);
          }
          expect((yield* make)._tag).toBe("Found");
          expect([...fs.entries.keys()]).toEqual([home, directory, path]);
        }
      }
    }),
  run,
);

for (const timing of ["beforeReadOpen", "afterReadOpen", "beforeRead"] as const) {
  it.effect.prop(
    `F6 generate validates a replacement during the initial empty-file read (${timing})`,
    { text: marker },
    ({ text }) =>
      Effect.gen(function* () {
        const path = yield* pathOf(name);
        for (const replacement of ["winner", "unsafe", "unreadable", "missing", "empty"]) {
          const fs = model();
          fs.put(path);
          const entered = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          fs.hooks[timing] = Deferred.succeed(entered, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
          );
          const make = ports()
            .generate(name, name, ed25519)
            .pipe(
              Effect.provide(fs.layer()),
              Effect.result,
              Effect.map((answer) =>
                Result.isSuccess(answer) ? answer.success._tag : answer.failure._tag,
              ),
            );
          const first = yield* Effect.forkChild(make);
          yield* Deferred.await(entered);
          fs.hooks[timing] = Effect.void;
          const winner = yield* make;
          if (replacement === "unsafe") fs.change(path, { mode: 0o640n });
          if (replacement === "unreadable") {
            fs.hooks.quote = text;
            fs.hooks.failure = "read";
          }
          if (replacement === "missing") fs.entries.delete(path);
          if (replacement === "empty") fs.put(path);
          const installed = fs.entries.get(path);
          fs.events.length = 0;
          yield* Deferred.succeed(release, undefined);
          const loser = yield* Fiber.join(first);
          expect([winner, loser], replacement).toEqual([
            "Found",
            replacement === "winner" ? "Taken" : "StoreFailed",
          ]);
          expect(fs.entries.get(path) === installed).toBe(true);
          expect(fs.events).not.toContain("write");
          if (replacement === "unsafe" && timing !== "beforeRead")
            expect(fs.events).not.toContain("read");
        }
      }),
    run,
  );
}
