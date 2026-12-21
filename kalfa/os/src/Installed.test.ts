import { expect, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import { reader } from "./build-cache.ts";
import { depth, number } from "./build.test-support.ts";
import { failure } from "./BuildError.ts";
import { version } from "./Pack.test-support.ts";

const set = (n: number) => ({
  interpreter: version(n),
  runner: version(n + 1),
  startup: version(n + 2),
});

const host = (sample: number) => {
  const versions = set(sample);
  const files = ["entry.ts", "dep.ts"];
  const state = {
    builds: 0,
    saved: undefined as string | undefined,
    tree: version(1),
  };
  const source = {
    load: () => state.saved,
    save: (text: string) => {
      state.saved = text;
    },
    snapshot: () => state.tree,
    derive: Effect.gen(function* () {
      yield* Effect.yieldNow;
      state.builds++;
      return { versions, files };
    }),
  };
  return { versions, files, state, source };
};

it.effect.prop(
  "One host shares a cold calculation and a warm host needs no compiler",
  { sample: number, callers: number },
  ({ sample, callers }) =>
    Effect.gen(function* () {
      const { source, versions, state } = host(sample);
      const read = reader(source);
      const calls = Array.from({ length: 2 + (callers % 7) }, () => read);
      expect(yield* Effect.all(calls, { concurrency: "unbounded" })).toEqual(
        calls.map(() => versions),
      );
      expect(state.builds).toBe(1);
      expect(yield* reader({ ...source, derive: Effect.die("compiler unavailable") })).toEqual(
        versions,
      );
      expect(state.builds).toBe(1);
    }),
  depth,
);

it.effect.prop(
  "Only an intact record for this source can supply any installed version",
  { sample: number, cut: number },
  ({ sample, cut }) =>
    Effect.gen(function* () {
      const { source, versions, state } = host(sample);
      yield* reader(source);
      const text = state.saved!;
      const swap = text
        .replace(versions.runner, "swap")
        .replace(versions.startup, versions.runner)
        .replace("swap", versions.startup);
      for (const saved of [
        undefined,
        text.slice(0, cut % text.length),
        '{"extra":1,' + text.slice(1),
        swap,
        text.replace(versions.interpreter, version(sample ^ 1)),
        text.replace("dep.ts", "new.ts"),
      ]) {
        state.saved = saved;
        const before = state.builds;
        expect(yield* reader(source)).toEqual(versions);
        expect(state.builds).toBe(before + 1);
      }
      state.tree = version(2);
      const broken = failure("build", new Error("compiler failed"));
      expect(yield* Effect.flip(reader({ ...source, derive: Effect.fail(broken) }))).toBe(broken);
      const next = set(sample + 7);
      expect(
        yield* reader({
          ...source,
          derive: Effect.as(source.derive, { versions: next, files: ["new.ts"] }),
        }),
      ).toEqual(next);
    }),
  depth,
);

it.effect.prop(
  "A loaded host refuses edits before and during calculation and survives failed publication",
  { sample: number },
  ({ sample }) =>
    Effect.gen(function* () {
      const { source, state, versions } = host(sample);
      const loaded = reader(source);
      state.tree = version(2);
      expect(Result.isFailure(yield* Effect.result(loaded))).toBe(true);
      const changing = reader({
        ...source,
        derive: Effect.tap(source.derive, () =>
          Effect.sync(() => {
            state.tree = version(3);
          }),
        ),
      });
      expect(Result.isFailure(yield* Effect.result(changing))).toBe(true);
      expect(state.saved).toBeUndefined();
      const readOnly = reader({
        ...source,
        save: () => {
          throw new Error("read only");
        },
      });
      expect(yield* readOnly).toEqual(versions);
      expect(state.saved).toBeUndefined();
    }),
  depth,
);
