import { expect, it } from "@effect/vitest";
import { Effect, Unify } from "effect";

import { directory, home, model, name, ports } from "./FileStore.test-support.ts";
import type { Info } from "./internal/file/disk.ts";
import { access } from "./internal/file/node.ts";
import { between, SEED } from "./Secrets.test-support.ts";
import { ed25519 } from "./Signature.ts";

const run = { arbitrary: { runs: 8, seed: SEED } };
const inputs = {
  device: between(1, 1000),
  inode: between(1, 100000),
  time: between(1, 100000),
  changes: between(2, 6),
};
const folder = ({ device, inode, time }: { device: number; inode: number; time: number }) => ({
  isDirectory: () => true,
  isFile: () => false,
  dev: BigInt(device),
  ino: BigInt(inode),
  uid: 7n,
  gid: 8n,
  mode: 0o700n,
  ctimeNs: BigInt(time) << 48n,
});
const privateList = "drwx------  2 7 8 64 Jan 1 00:00 folder";
const denied = new Error("permission listing failed");
const missing = Object.assign(new Error("directory disappeared"), { code: "ENOENT" });
type Observation = Parameters<typeof access>[1];
type Step = ["list", string | Error] | ["stat", Observation | Error] | [number, boolean];

// Each script ends where inspection must stop. A safe follow-up must never be used.
const inspect = (first: Observation, steps: Step[], system: NodeJS.Platform = "darwin") =>
  Effect.promise(async () => {
    const calls: Array<string | number> = [];
    const pending: Step[] = [...steps, ["list", privateList], ["stat", first]];
    const next = async <A>(call: string | number, value: A | Error) => {
      calls.push(call);
      if (value instanceof Error) throw value;
      return value;
    };
    const result = await access(
      system,
      first,
      () => {
        const step = pending.shift();
        if (step?.[0] !== "list") return expect.unreachable("unexpected listing");
        return next("list", step[1]);
      },
      () => {
        const step = pending.shift();
        if (step?.[0] !== "stat") return expect.unreachable("unexpected stat");
        return next("stat", step[1]);
      },
      (attempt) => {
        const step = pending.shift();
        if (typeof step?.[0] !== "number") return expect.unreachable("unexpected wait");
        return next(attempt, step[1]);
      },
    ).catch((cause: unknown) => {
      if (cause !== denied && cause !== missing) throw cause;
      return cause;
    });
    expect(calls).toEqual(steps.map(([call]) => call));
    return result;
  });

const rounds = (first: ReturnType<typeof folder>, changes: number) => {
  const steps: Step[] = [];
  let before = first;
  for (let attempt = 0; attempt < changes; attempt++) {
    const after = { ...before, ctimeNs: before.ctimeNs + 1n };
    before = { ...after, ctimeNs: after.ctimeNs + 1n };
    steps.push(["list", privateList], ["stat", after], [attempt, true], ["stat", before]);
  }
  steps.push(["list", privateList], ["stat", before]);
  return steps;
};

const checkStore = Effect.fnUntraced(function* (
  path: string,
  first: Observation,
  acl: Info["acl"],
  allowed: boolean,
  system: NodeJS.Platform = "darwin",
) {
  const fs = model(undefined, system);
  const { generate, sign } = ports();
  const prepare = generate(name, name, ed25519);
  yield* prepare.pipe(Effect.provide(fs.layer()));
  fs.events.length = 0;
  const { dev, ino, uid, mode, ctimeNs } = first;
  fs.change(path, { dev, ino, uid, mode, ctimeNs, acl });
  const use = sign(name, name, ed25519, new Uint8Array());
  if (allowed) {
    expect((yield* use.pipe(Effect.provide(fs.layer())))._tag).toBe("Found");
  } else {
    for (const operation of [use, prepare]) {
      const failure = yield* Unify.unify(operation).pipe(Effect.provide(fs.layer()), Effect.flip);
      expect(failure._tag).toBe("StoreFailed");
    }
    expect(fs.events).not.toContain("read");
    expect(fs.events).not.toContain("write");
  }
});

it.effect.prop(
  "Stable and settling Mac directories allow signing",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const own = folder(draw);
      const sticky = { ...own, uid: 0n, mode: 0o1777n };
      for (const [path, first] of [
        [home, own],
        [directory, own],
        [home, sticky],
      ] as const) {
        for (const count of [0, 1, draw.changes]) {
          const acl = yield* inspect(first, rounds(first, count));
          if (acl !== "private") return expect.unreachable("expected private access");
          yield* checkStore(path, first, acl, true);
        }
      }
    }),
  run,
);

it.effect.prop(
  "Bounded verification requires a stable final listing",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const first = folder(draw);
      const steps = rounds(first, draw.changes);
      expect(yield* inspect(first, steps)).toBe("private");
      const last = { ...first, ctimeNs: first.ctimeNs + BigInt(draw.changes * 2 + 1) };
      steps.splice(-1, 1, ["stat", last], [draw.changes, false]);
      expect(yield* inspect(first, steps)).toBe("unknown");
    }),
  run,
);

it.effect.prop(
  "Only the same protected directory passes every observation",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const first = folder(draw);
      for (const patch of [
        { dev: first.dev + 1n },
        { ino: first.ino + 1n },
        { ino: 0n },
        { isDirectory: () => false },
        { uid: 0n },
        { gid: 9n },
        { mode: 0o500n },
        { ctimeNs: undefined },
      ]) {
        // The first or second listing may close with or without a change in time.
        for (const [index, delta] of [
          [1, 0n],
          [1, 1n],
          [3, 2n],
          [5, 2n],
          [5, 3n],
        ] as const) {
          const steps = rounds(first, 1).slice(0, index);
          steps.push(["stat", { ...first, ctimeNs: first.ctimeNs + delta, ...patch }]);
          const acl = yield* inspect(first, steps);
          if (acl !== "unknown") return expect.unreachable("expected refusal");
          yield* checkStore(home, first, acl, false);
          yield* checkStore(directory, first, acl, false);
        }
      }
      for (const patch of [{ ino: 0n }, { ctimeNs: undefined }]) {
        expect(yield* inspect({ ...first, ...patch }, [])).toBe("unknown");
      }
      for (const path of [home, directory]) {
        for (const patch of [{ uid: 9n }, { mode: path === home ? 0o722n : 0o740n }]) {
          const unsafe = { ...first, ...patch };
          const acl = yield* inspect(unsafe, rounds(unsafe, 1));
          if (acl !== "private") return expect.unreachable("expected a private listing");
          yield* checkStore(path, unsafe, acl, false);
        }
      }
    }),
  run,
);

it.effect.prop(
  "Unreadable or unsafe access stops inspection immediately",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const first = folder(draw);
      const prefix = rounds(first, 1).slice(0, 4);
      for (const steps of [[], prefix]) {
        for (const listing of ["drwx------+ folder\n 0: user:8 allow read", "unrecognized"]) {
          const acl = yield* inspect(first, [...steps, ["list", listing]]);
          if (acl !== "unknown") return expect.unreachable("expected refused listing");
          yield* checkStore(directory, first, acl, false);
        }
        expect(yield* inspect(first, [...steps, ["list", denied]])).toBe(denied);
        expect(yield* inspect(first, [...steps, ["list", privateList], ["stat", missing]])).toBe(
          missing,
        );
      }
      expect(yield* inspect(first, [...prefix.slice(0, 3), ["stat", missing]])).toBe(missing);
    }),
  run,
);

it.effect.prop(
  "Only Mac directories may wait for a fresh listing",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const first = folder(draw);
      const file = { ...first, isDirectory: () => false, isFile: () => true };
      for (const [system, object, listing] of [
        ["darwin", file, "-rw-------  1 7 8 0 Jan 1 00:00 file"],
        ["win32", file, "private"],
        ["win32", first, "private"],
      ] as const) {
        for (const patch of [
          {},
          { ctimeNs: first.ctimeNs + 1n },
          { dev: first.dev + 1n },
          { ino: first.ino + 1n },
        ]) {
          const acl = yield* inspect(
            object,
            [
              ["list", listing],
              ["stat", { ...object, ...patch }],
            ],
            system,
          );
          expect(acl).toBe(Object.keys(patch).length ? "unknown" : "private");
        }
      }
      const acl = yield* inspect(
        first,
        [
          ["list", "trusted"],
          ["stat", first],
        ],
        "win32",
      );
      if (acl !== "trusted") return expect.unreachable("expected a trusted Windows parent");
      yield* checkStore(home, first, acl, true, "win32");
      yield* checkStore(directory, first, acl, false, "win32");
      expect(yield* inspect(first, [], "linux")).toBe("private");
      expect(yield* inspect(first, [["stat", first]], "freebsd")).toBe("unknown");
      expect(yield* inspect({ ...first, isDirectory: () => false }, [])).toBe("unknown");
    }),
  run,
);
