// Ticket 3505, kalfa/config (new work): C1 to C4 of the approved plan (.kalfa/quests/3505-PLAN.md), for `Setting.relative`
// read through `SettingGroup.layer`, by the package's root entry (index.ts). Written before the code. The type law C5 is in
// Setting.relative.types.test.ts. The generators and the oracle are in SettingGroup.relative.test-support.ts.
//
// What the code does, as these laws hold it to (the plan's "The shape"):
// - A relative setting's value, in a repo file, is written from that file's folder, the folder that holds its `.<app>/`:
//   "" at the root, `a/b/` below it. The group hands each repo file's value and that folder to the setting's rebase before
//   the value is used or joined. A flag, a variable and the user file set it as written.
// - A joined list is each repo file's list rebased with its own folder, put together, and then checked whole.
// - A value the setting's type refuses after the rebase stops the start, placed at the file that held it (the nearest file
//   that holds it, for a joined list).
// - No absolute path reaches a rebase, an origin, a message or a place.
//
// The files are in memory (MemoryFiles.test-support.ts). The oracle is written from what a draw wrote into each file.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";

import {
  above,
  APP,
  Chain,
  disk,
  expectedList,
  expectedOne,
  failure,
  hereOf,
  HOME,
  LONGEST,
  nameOf,
  prefixOf,
  rig,
  ROOT,
  Short,
  start,
  succeeded,
} from "./SettingGroup.relative.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

/** The place a fault is at, as data: the file a person reads and its line. */
const placeOf = (error: { readonly place?: unknown } | undefined) => {
  const place = error?.place;

  return Schema.is(Schema.Struct({ path: Schema.String, line: Schema.optionalKey(Schema.Int) }))(
    place,
  )
    ? { path: place.path, line: place.line }
    : undefined;
};

/** Every text a failure can print: its message, its place and its diagnostic. */
const printed = (error: unknown) =>
  JSON.stringify([
    error instanceof Error ? error.message : "",
    typeof error === "object" && error !== null && "place" in error ? error.place : undefined,
    typeof error === "object" && error !== null && "diagnostic" in error
      ? error.diagnostic
      : undefined,
  ]);

// C1: a repo file's value is counted from that file's folder; a flag, a variable and the user file set it as written.
// Plants, run once and never kept: rebase every file's value with the nearest file's folder: red; rebase the user file's
// value with the root's folder ("" there): red, since `marked` writes `@` after even an empty folder.
it.effect.prop(
  "C1: a relative setting's value from a repo file is its rebase with that file's own folder, and from a flag, a variable or the user file it is as written",
  { chain: Chain },
  ({ chain }) =>
    Effect.gen(function* () {
      const { group } = rig();
      const { files } = disk(chain);
      const { values } = succeeded(
        yield* start(group, files, { here: hereOf(chain.folders), ...above(chain.via) }),
      );

      expect(values["one"], "p.one").toEqual(expectedOne(chain));
      expect(values["list"], "l.list").toEqual(expectedList(chain));
    }),
  check,
);

// C2: the joined list is rebased before the whole is checked.
// Plant: check the whole list before rebasing it: the two lists, whole, pass, and the start does not stop: red.
it.effect.prop(
  "C2: a fault only the rebased joined list has stops the start, placed at the nearest file that holds the list",
  {
    name: Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u)),
    folder: Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u)),
  },
  ({ name, folder }) =>
    Effect.gen(function* () {
      const { group } = rig();
      // The root names `<folder>/<name>`, and the file in `<folder>/` names `<name>`: each passes alone, and the rebase of
      // the second is the first.
      const files = {
        [`${ROOT}/.${APP}/${APP}.toml`]: `[l]\nlist = ["${folder}/${name}"]\n`,
        [`${ROOT}/${folder}/.${APP}/${APP}.toml`]: `[l]\nlist = ["${name}"]\n`,
      };
      const error = failure(yield* start(group, files, { here: `${ROOT}/${folder}` }));

      expect(error?.reason).toBe("invalid");
      expect(placeOf(error)).toEqual({ path: `${folder}/.${APP}/${APP}.toml`, line: 2 });
    }),
  check,
);

// C3: a plain relative setting is checked again after the rebase.
// Plant: skip the check after the rebase: the long value is accepted: red.
it.effect.prop(
  "C3: a relative setting whose rebased value its type refuses stops the start, placed at the file that held it",
  { draw: Short },
  ({ draw }) =>
    Effect.gen(function* () {
      const { shortGroup } = rig();
      const at = Math.min(draw.at, draw.folders.length);
      const alone = "x".repeat(draw.length);
      const files = {
        [`${ROOT}/${draw.folders.slice(0, at).join("/")}/.${APP}/${APP}.toml`]: `[p]\nshort = "${alone}"\n`,
      };
      const error = failure(yield* start(shortGroup, files, { here: hereOf(draw.folders) }));

      // The value passes alone, its folder makes it too long.
      expect(alone.length).toBeLessThanOrEqual(LONGEST);
      expect(error?.reason).toBe("invalid");
      expect(placeOf(error)).toEqual({ path: nameOf(draw.folders, at), line: 2 });
    }),
  check,
);

// C4: no absolute path reaches a rebase, an origin, a message or a place.
// Plant: hand the rebase the file's absolute folder: red.
it.effect.prop(
  "C4: no absolute path reaches a rebase, an origin, a message or a place",
  { chain: Chain, draw: Short },
  ({ chain, draw }) =>
    Effect.gen(function* () {
      const { calls, group, shortGroup } = rig();
      const { files } = disk(chain);
      const ok = succeeded(
        yield* start(group, files, { here: hereOf(chain.folders), ...above(chain.via) }),
      );
      const at = Math.min(draw.at, draw.folders.length);
      const bad = {
        [`${ROOT}/${draw.folders.slice(0, at).join("/")}/.${APP}/${APP}.toml`]: `[p]\nshort = "${"x".repeat(draw.length)}"\n`,
      };
      const error = failure(yield* start(shortGroup, bad, { here: hereOf(draw.folders) }));

      for (const call of calls) {
        expect(
          call.folder === "" || (!call.folder.startsWith("/") && call.folder.endsWith("/")),
        ).toBe(true);
        expect(call.folder).not.toContain(ROOT);
        expect(call.folder).not.toContain(HOME);
        expect(JSON.stringify(call.value)).not.toContain(ROOT);
      }

      // Every folder a rebase was handed is a folder of the chain, counted from the root.
      const folders = chain.folders.map((_, index) => prefixOf(chain.folders, index));

      for (const call of calls.filter((each) => each.setting !== "p.short")) {
        expect([...folders, prefixOf(chain.folders, chain.folders.length)]).toContain(call.folder);
      }

      expect(JSON.stringify(ok.origins)).not.toContain(ROOT);
      expect(JSON.stringify(ok.origins)).not.toContain(HOME);
      expect(error).toBeDefined();
      expect(printed(error)).not.toContain(ROOT);
      expect(printed(error)).not.toContain(HOME);
    }),
  check,
);
