import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import manifest from "../package.json" with { type: "json" };
import { runOn } from "./run.test-support.ts";

it.effect("C3 scenario: source uses its own version on the command and span, without a packaged identity", () =>
  Effect.gen(function* () {
    const run = yield* runOn(
      {
        folder: "/invocation",
        root: JSON.stringify({ version: "9.8.7-invocation" }),
        installed: {},
        entries: {},
      },
      ["--version"],
    );

    expect(run.code).toBe(0);
    expect(run.err).toEqual([]);
    expect(run.out).toEqual([`kalfa v${manifest.version}`]);
    expect(run.spans.map(({ name }) => name).toSorted()).toEqual(["cli.command", "cli.exit", "cli.find", "cli.run"]);
    const started = run.spans.find(({ name }) => name === "cli.run");

    expect(Object.fromEntries(started?.attributes ?? [])).toEqual({ "kalfa.cli.version": manifest.version });
    const { build } = yield* Effect.promise(() => import("./Build.ts"));

    expect(build).toEqual({ _tag: "source", version: manifest.version });
  }),
);
