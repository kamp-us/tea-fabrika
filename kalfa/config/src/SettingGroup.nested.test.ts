// Ticket 3504, kalfa/config (new work): C1 to C10 of the approved plan (.kalfa/quests/3504-PLAN.md), for the nested repo
// configuration of `SettingGroup.layer`, read through the package's root entry (index.ts). Written before the code. The type
// law C11 is in Setting.joined.types.test.ts. The generators and the oracle are in SettingGroup.nested.test-support.ts.
//
// What the code does, as these laws hold it to (the plan's "The answer" and "The shape"):
// - `layer(group, { repo, here })` reads the repo configuration of every folder from `repo` down to `here`, root first: each
//   folder's `.<app>/<app>.toml`. With `here` left out, or equal to `repo`, it reads the root file alone, as before.
// - A setting is the unit: its value comes from the nearest file that holds it, then the user file, then its default, with
//   the file and line of that file as its origin. A setting declared `joined` takes every file's list instead, the user
//   file's first, then the root's, then each nearer one's; a flag or a variable sets it whole.
// - Every file is checked whole before any value is resolved, each one's minimum version too, so a parent file's fault stops
//   the start though a nearer file holds a good value. Every file is named from the repo's root, never by an absolute path.
// - A `here` outside `repo` is the program's own fault: the start dies.
// - A live group follows every repo file.
//
// The files are in memory (MemoryFiles.test-support.ts) and the clock is Effect's `TestClock`. The oracle is written from
// what a draw wrote into each file, never from the code under test.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Cause, Effect, Exit, Schema } from "effect";

import {
  APP,
  boot,
  Chain,
  close,
  disk,
  distinctGroup,
  expected,
  fieldOf,
  filesOf,
  failure,
  flush,
  folderOf,
  HOME,
  hereOf,
  joinedGroup,
  Nested,
  plainGroup,
  ROOT,
  SLOTS,
  type Slot,
  start,
  succeeded,
  Texts,
  texted,
} from "./SettingGroup.nested.test-support.ts";
import { Origin } from "./Sources.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

const FIELDS: ReadonlyArray<Slot> = ["a.x", "a.y", "b.p", "b.q", "l.plain"];

/** The place a fault is at, as data: the file a person reads and its line. */
const placeOf = (error: { readonly place?: unknown } | undefined) => {
  const place = error?.place;

  return Schema.is(Schema.Struct({ path: Schema.String, line: Schema.optionalKey(Schema.Int) }))(
    place,
  )
    ? { path: place.path, line: place.line }
    : undefined;
};

// C1: each setting comes from the nearest repo file that holds it.
// Plants, run once and never kept: fold the files farthest-first, so the root wins: red; take the whole table from the
// nearest file that has it, table by table: red on the (t) law below, where two files each hold one key of `[a]`.
it.effect.prop(
  "C1: each setting's value and origin come from the nearest repo file that holds it, then the user file, then the default",
  { chain: Chain },
  ({ chain }) =>
    Effect.gen(function* () {
      const { files, lines } = disk(chain);
      const { values, origins } = succeeded(
        yield* start(plainGroup, files, { here: hereOf(chain) }),
      );

      for (const slot of FIELDS) {
        const wanted = expected(chain, lines, slot);

        expect(values[fieldOf(slot)], `${slot}'s value`).toEqual(wanted.value);
        expect(origins[slot], `${slot}'s origin`).toEqual(wanted.origin);
      }
    }),
  check,
);

const Pair = Schema.Struct({
  folders: Schema.Array(Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(3),
    Schema.makeFilter((folders: ReadonlyArray<string>) => new Set(folders).size === folders.length),
  ),
  first: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  second: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
});

// C1 (t): the two keys of one table are set in two different files, each file holding the table.
it.effect.prop(
  "C1 (t): two keys of one table set in two different files each come from their own file",
  { pair: Pair },
  ({ pair }) =>
    Effect.gen(function* () {
      const count = pair.folders.length + 1;
      const x = pair.first % count;
      const y = (x + 1 + (pair.second % (count - 1))) % count;
      const none = [false, false, false, false, false, false];

      const chain: Chain = {
        folders: pair.folders,
        held: Array.from({ length: 4 }, (_, index) =>
          none.map((_, slot) => (index === x && slot === 0) || (index === y && slot === 1)),
        ),
        user: none,
      };

      const { files, lines } = disk(chain);
      const { values, origins } = succeeded(
        yield* start(plainGroup, files, { here: hereOf(chain) }),
      );

      for (const slot of ["a.x", "a.y"] as const) {
        const wanted = expected(chain, lines, slot);

        expect(values[fieldOf(slot)]).toEqual(wanted.value);
        expect(origins[slot]).toEqual(wanted.origin);
      }
    }),
  check,
);

// C2: no `here`, or `here` equal to `repo`: the root file alone.
// Plant: default `here` to the current folder of `Path.resolve`: the files of a folder the program is not in are read: red.
it.effect.prop(
  "C2: with `here` left out or equal to `repo`, only the root file is read, as before",
  { chain: Chain },
  ({ chain }) =>
    Effect.gen(function* () {
      const { files } = disk(chain);
      const alone: Chain = { folders: [], held: chain.held, user: chain.user };
      const { lines } = disk(alone);
      const root = filesOf(chain);

      for (const options of [{}, { here: ROOT }]) {
        const started = yield* start(plainGroup, files, options);
        const { values, origins } = succeeded(started);

        for (const slot of FIELDS) {
          const wanted = expected(alone, lines, slot);

          expect(values[fieldOf(slot)]).toEqual(wanted.value);
          expect(origins[slot]).toEqual(wanted.origin);
        }

        const allowed = new Set([root.repo[0]?.path, root.user.path]);

        expect(started.reads.filter((path) => !allowed.has(path))).toEqual([]);
      }
    }),
  check,
);

// C3: no file off the path from `repo` to `here` is read: not a sibling folder's, not one below `here`.
// Plant: also read `<here>/below/.<app>/<app>.toml`: the file below is read: red.
it.effect.prop(
  "C3: no file off the path from `repo` to `here` is read, whatever it holds",
  { chain: Chain },
  ({ chain }) =>
    Effect.gen(function* () {
      const { files, lines } = disk(chain);
      const here = hereOf(chain);
      const below = `${here}/below/.${APP}/${APP}.toml`;
      const side = `${folderOf(chain.folders, chain.folders.length - 1)}/side/.${APP}/${APP}.toml`;

      const every = SLOTS.map((name, slot) =>
        name.startsWith("l.")
          ? `${name.slice(2)} = ["off-path"]`
          : `${name.slice(2)} = ${9000 + slot}`,
      );

      const strange = [
        "[a]",
        every[0],
        every[1],
        "[b]",
        every[2],
        every[3],
        "[l]",
        every[4],
        every[5],
        "",
      ].join("\n");
      const offPath = chain.folders.length === 0 ? [below] : [below, side];

      const started = yield* start(
        plainGroup,
        { ...files, ...Object.fromEntries(offPath.map((path) => [path, strange])) },
        { here },
      );

      const { values, origins } = succeeded(started);

      for (const slot of FIELDS) {
        const wanted = expected(chain, lines, slot);

        expect(values[fieldOf(slot)]).toEqual(wanted.value);
        expect(origins[slot]).toEqual(wanted.origin);
      }

      expect(started.reads.filter((path) => offPath.includes(path))).toEqual([]);
    }),
  check,
);

/** A chain whose file `at` holds `a.x` as text, and whose nearest file holds a good `a.x`. */
const broken = (draw: Nested) => {
  const count = draw.folders.length + 1;
  const parent = draw.at % (count - 1);

  const held = draw.held.map((row, index) =>
    row.map((on, slot) => (slot === 0 && (index === parent || index === count - 1) ? true : on)),
  );

  const chain: Chain = { folders: draw.folders, held, user: draw.user };
  const sick = filesOf(chain).repo[parent];

  return { chain, sick: sick ?? filesOf(chain).repo[0] };
};

// C4: a parent file's refused value stops the start, though a nearer file holds a good one.
// Plants: check only the nearest file, or only the files that win: the start succeeds: red.
it.effect.prop(
  "C4: a value the schema refuses in a parent file stops the start at that file and its line, though a nearer file holds a good one",
  { draw: Nested },
  ({ draw }) =>
    Effect.gen(function* () {
      const { chain, sick } = broken(draw);
      const { files, lines } = disk(chain, { [sick?.path ?? ""]: { bad: 0 } });
      const started = yield* start(plainGroup, files, { here: hereOf(chain) });
      const error = failure(started);

      expect(error?.reason).toBe("invalid");
      expect(placeOf(error)).toEqual({ path: sick?.name, line: lines[sick?.path ?? ""]?.["a.x"] });
    }),
  check,
);

// C5: each repo file's `<app>-version` is checked.
// Plant: check the root file's minimum only: the start succeeds: red.
it.effect.prop(
  "C5: a nested file that asks for a newer app than the one running stops the start with `version`, at its own line",
  { draw: Nested, rootAsks: Schema.Boolean },
  ({ draw, rootAsks }) =>
    Effect.gen(function* () {
      const chain: Chain = { folders: draw.folders, held: draw.held, user: draw.user };
      const nested = filesOf(chain).repo[1 + (draw.at % draw.folders.length)];
      const root = filesOf(chain).repo[0];

      const { files } = disk(chain, {
        [nested?.path ?? ""]: { version: "9.9.9" },
        ...(rootAsks ? { [root?.path ?? ""]: { version: "0.0.1" } } : {}),
      });

      const error = failure(yield* start(plainGroup, files, { here: hereOf(chain) }));

      expect(error?.reason).toBe("version");
      expect(placeOf(error)).toEqual({ path: nested?.name, line: 1 });
    }),
  check,
);

const Variable = Schema.Boolean;

// C6: a joined list is every file's items, the user's first, then the root's, then each nearer one's.
// Plants: join every list, so the list not joined is joined too: red on `l.plain`; join nearest-first: red on `l.joined`; keep a file's value only when it is an array, so a list written as text is dropped: red.
it.effect.prop(
  "C6: a joined list is the user file's items, then the root's, then each nearer file's, whether each file writes it as an array or as text; a variable sets it whole; a list not joined is the nearest file's alone",
  { chain: Chain, byVariable: Variable, texts: Texts },
  ({ chain, byVariable, texts }) =>
    Effect.gen(function* () {
      const { files, lines } = disk(chain, texted(chain, texts));
      const env = byVariable ? { DEMO_L_JOINED: "v1,v2" } : {};

      const { values, origins } = succeeded(
        yield* start(joinedGroup(), files, { here: hereOf(chain), env }),
      );

      const joinedWanted = byVariable
        ? { value: ["v1", "v2"], origin: Origin.cases.env.make({ name: "DEMO_L_JOINED" }) }
        : expected(chain, lines, "l.joined", { join: true });

      const plainWanted = expected(chain, lines, "l.plain");

      expect(values.joined).toEqual(joinedWanted.value);
      expect(origins["l.joined"]).toEqual(joinedWanted.origin);
      expect(values.plain).toEqual(plainWanted.value);
      expect(origins["l.plain"]).toEqual(plainWanted.origin);
    }),
  check,
);

// C7: a fault only the joined value has.
// Plant: decode each file's list alone and join the results unchecked: the start succeeds: red.
it.effect.prop(
  "C7: a list that is whole in each file, as an array or as text, but not joined (one name in two files) stops the start with `invalid`, placed at the nearest file that holds it",
  { draw: Nested, texts: Texts },
  ({ draw, texts }) =>
    Effect.gen(function* () {
      const count = draw.folders.length + 1;
      const other = 1 + (draw.at % (count - 1));

      const held = draw.held.map((row, index) =>
        row.map((on, slot) => (slot === 4 && (index === 0 || index === other) ? true : on)),
      );

      const chain: Chain = { folders: draw.folders, held, user: draw.user };
      const repo = filesOf(chain).repo;
      const root = repo[0];
      const second = repo[other];
      const nearest = repo.filter((file) => file.held[4]).at(-1);

      const written = texted(chain, texts);

      const { files, lines } = disk(chain, {
        ...written,
        [root?.path ?? ""]: { ...written[root?.path ?? ""], dup: "shared" },
        [second?.path ?? ""]: { ...written[second?.path ?? ""], dup: "shared" },
      });

      const error = failure(yield* start(distinctGroup(), files, { here: hereOf(chain) }));

      expect(error?.reason).toBe("invalid");
      expect(placeOf(error)).toEqual({
        path: nearest?.name,
        line: lines[nearest?.path ?? ""]?.["l.joined"],
      });
    }),
  check,
);

/** Every text a failure can print: its message, its place and its diagnostic. */
const printed = (error: unknown) =>
  JSON.stringify([
    error instanceof Error ? error.message : "",
    typeof error === "object" && error !== null && "place" in error ? error.place : undefined,
    typeof error === "object" && error !== null && "diagnostic" in error
      ? error.diagnostic
      : undefined,
  ]);

// C8: a file is named from the repo's root in every origin, message and place.
// Plant: name a nested file by its joined absolute path: red.
it.effect.prop(
  "C8: every file's name in an origin, a message and a place is repo-relative, and no absolute path appears",
  { draw: Nested },
  ({ draw }) =>
    Effect.gen(function* () {
      const { chain, sick } = broken(draw);

      // A start that succeeds: every origin names a file from the root.
      const good = disk(chain);
      const ok = succeeded(yield* start(plainGroup, good.files, { here: hereOf(chain) }));

      expect(JSON.stringify(ok.origins)).not.toContain(ROOT);
      expect(JSON.stringify(ok.origins)).not.toContain(HOME);

      // A start that stops: the fault names the file as a person reads it.
      const bad = disk(chain, { [sick?.path ?? ""]: { bad: 0 } });
      const error = failure(yield* start(plainGroup, bad.files, { here: hereOf(chain) }));

      expect(error).toBeDefined();
      expect(printed(error)).not.toContain(ROOT);
      expect(printed(error)).not.toContain(HOME);
      expect(placeOf(error)?.path).toBe(sick?.name);
    }),
  check,
);

const Outside = Schema.Struct({
  kind: Schema.Literals(["sibling", "parent", "elsewhere"]),
  word: Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u)),
});

// C9: a `here` outside `repo` is the program's own fault.
// Plant: clamp it to `repo` and read the root file alone: the start succeeds: red.
it.effect.prop(
  "C9: a `here` outside `repo` dies with a message that names neither folder",
  { outside: Outside },
  ({ outside }) =>
    Effect.gen(function* () {
      const here =
        outside.kind === "sibling"
          ? `/${outside.word}x`
          : outside.kind === "parent"
            ? "/"
            : `/tmp/${outside.word}`;

      const started = yield* start(plainGroup, {}, { here });

      expect(Exit.isFailure(started.exit)).toBe(true);

      const reasons = Exit.isFailure(started.exit) ? started.exit.cause.reasons : [];

      expect(reasons.every((reason) => Cause.isDieReason(reason))).toBe(true);
      expect(reasons.length).toBeGreaterThan(0);

      const text = reasons
        .map((reason) => (Cause.isDieReason(reason) ? String(reason.defect) : ""))
        .join(" ");

      expect(text).not.toContain(ROOT);
      expect(text).not.toContain(here === "/" ? "\u0000" : here);
    }),
  check,
);

const Move = Schema.Struct({
  folders: Schema.Array(Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(3),
    Schema.makeFilter((folders: ReadonlyArray<string>) => new Set(folders).size === folders.length),
  ),
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  rootHolds: Schema.Boolean,
});

// C10: a live group follows every repo file.
// Plant: watch the root file and the user file only: the value never moves: red.
it.effect.prop(
  "C10: a live group follows every repo file: a change to a nested file reaches a live setting it wins, and its removal takes it back",
  { move: Move },
  ({ move }) =>
    Effect.gen(function* () {
      const none = [false, false, false, false, false, false];
      const chain: Chain = {
        folders: move.folders,
        held: [[true, ...none.slice(1)], none, none, none],
        user: none,
      };
      const repo = filesOf(chain).repo;
      const target = repo[1 + (move.at % move.folders.length)];
      const files = move.rootHolds ? disk(chain).files : {};
      const before = move.rootHolds ? 2000 : 1;
      const folders = repo.map((file) => `${file.path.slice(0, file.path.lastIndexOf("/"))}`);

      const rig = yield* boot(files, folders, hereOf(chain));
      yield* flush(rig);

      expect(yield* rig.now).toBe(before);

      yield* rig.disk.write(target?.path ?? "", "[a]\nx = 7777\n");
      yield* flush(rig);

      expect(yield* rig.now).toBe(7777);
      expect(rig.seen.at(-1)).toBe(7777);

      yield* rig.disk.remove(target?.path ?? "");
      yield* flush(rig);

      expect(yield* rig.now).toBe(before);

      yield* close(rig);
    }),
  check,
);
