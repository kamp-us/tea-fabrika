// L14 of the listing verbs (ticket 2272, .kalfa/quests/records-list-2272-PLAN.md): `kalfa records` and
// `kalfa records <kind>` on this repo, read from the real files on Node. It reads the whole `.kalfa/` folder, so it is
// a repo test, and `pnpm check` runs it: a record with no summary, or a kind with no folder, fails it.
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as Subcommand from "@kalfa/cli/Subcommand";
import * as TestDiagnostics from "@kalfa/diagnostics/TestDiagnostics";
import { ConfigProvider, Effect, Exit, Layer, Path } from "effect";
import { Command } from "effect/cli";
import { TestConsole } from "effect/testing";

import { records } from "./cli.ts";
import { History } from "./History.ts";
import { Tracked } from "./Tracked.ts";

const repo = join(import.meta.dirname, "../../..");

/** `Path` with relative paths from the repo root, as `kalfa` roots a subcommand's. */
const rooted = Layer.effect(
  Path.Path,
  Effect.map(Path.Path, (path) =>
    Path.make({ ...path, resolve: (...segments) => path.resolve(repo, ...segments) }),
  ),
);

// Each verb lists one kind, so the quests, some 12 MB of Markdown, are read once a run. A busy laptop reads them in
// well under this limit; the package's own 60 seconds is too close.
const LIMIT = 180_000;

const layer = Layer.mergeAll(
  rooted,
  // Only `check` reads the tracked files, and this law runs no check.
  Layer.succeed(Tracked, { files: Effect.die("the listing reads no tracked files") }),
  // Only `search` reads git history, and this law runs no search.
  Layer.succeed(History)(
    History.of({
      top: () => Effect.die("the listing reads no history"),
      remotes: () => Effect.die("the listing reads no history"),
      deleted: () => Effect.die("the listing reads no history"),
    }),
  ),
  ConfigProvider.layer(ConfigProvider.fromUnknown({ KALFA_HOME: join(repo, ".kalfa", "no-home") })),
  // The folders `kalfa` gives every subcommand: this run is at the repo's root.
  Layer.succeed(Subcommand.Folders)({ root: repo, here: repo }),
).pipe(Layer.provideMerge(NodeServices.layer));

/** Runs `records ...args` on this repo: its exit, its lines on standard output, and what it reported. */
const run = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const logs = (yield* TestConsole.logLines).length;

    const { exit, reported } = yield* Effect.gen(function* () {
      const exit = yield* Effect.exit(Command.runWith(records, { version: "0.0.0" })(args));

      return { exit, reported: yield* TestDiagnostics.reported };
    }).pipe(Effect.provide(Layer.merge(layer, TestDiagnostics.layer)));

    return { exit, printed: (yield* TestConsole.logLines).slice(logs).map(String), reported };
  });

// Plant: delete one guideline page's `summary`.
it.effect(
  "L14 scenario: on this repo, `records` lists every kind and `records <kind>` lists each kind's records, and neither reports anything",
  () =>
    Effect.gen(function* () {
      const listing = yield* run([]);

      expect(Exit.isSuccess(listing.exit), String(listing.exit)).toBe(true);
      expect(listing.reported).toEqual([]);
      expect(listing.printed.length).toBeGreaterThan(0);

      for (const name of listing.printed.map((line) => line.split("\t")[0] ?? "")) {
        const { exit, printed, reported } = yield* run([name]);

        expect(Exit.isSuccess(exit), `${name}: ${String(exit)}`).toBe(true);
        expect(
          reported.map(({ place, code }) => `${code} ${JSON.stringify(place)}`),
          name,
        ).toEqual([]);
        expect(printed.length, name).toBeGreaterThan(1);
      }
    }),
  LIMIT,
);
