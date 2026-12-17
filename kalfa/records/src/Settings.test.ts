// L2 to L4 of the Records service (ticket 2268, .kalfa/quests/records-service-2268-PLAN.md): the one setting,
// `records.kinds` under `[records]`, read through `Records.layer` from a repo held in memory
// (Records.files.test-support.ts). No law reads a disk or the environment.
import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import { runsFor } from "@kampus/vitest";
import { Arbitrary, Cause, Effect, Exit, Option, Schema } from "effect";

import {
  blockLines,
  blocks,
  type KindText,
  inline,
  kinds,
  pick,
  prompt,
  recordsLayer,
  SETTINGS,
  USER_SETTINGS,
  word,
} from "./Records.files.test-support.ts";
import { Records } from "./Records.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { seed: 2268, runs: runsFor({ fast, full }) },
});

/** The kinds a start gives, as plain data, or the error it stopped with. */
const started = (files: Readonly<Record<string, string>>, env?: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const records = yield* Records;
    const found = yield* records.kinds;

    return found.map((kind) => ({
      name: kind.name,
      path: kind.path,
      prompt: kind.prompt,
      summary: Option.getOrUndefined(kind.summary),
    }));
  }).pipe(Effect.provide(recordsLayer({ files }, env)));

const stopped = (
  why: string,
  files: Readonly<Record<string, string>>,
  env?: Readonly<Record<string, string>>,
) =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(started(files, env));

    expect(Exit.isFailure(exit), `${why}: the start stops`).toBe(true);

    const error = Exit.isFailure(exit)
      ? Option.getOrUndefined(Cause.findErrorOption(exit.cause))
      : undefined;

    if (!Schema.is(SettingGroup.SettingsError)(error)) {
      return yield* Effect.die(new Error(`${why}: expected a SettingsError, got ${String(error)}`));
    }

    return error;
  });

const plain = (kind: KindText) => ({
  name: kind.name,
  path: kind.path,
  prompt: kind.prompt,
  summary: kind.summary,
});

// Plants: sort the kinds by name; give a kind named `patterns` `summary: "where"` when its text names none.
it.effect.prop(
  "L2: `kinds` gives each kind of the settings text in its order, each field as written, a summary exactly when the kind names one, and the block form and the inline form give the same kinds",
  { drawn: kinds },
  ({ drawn }) =>
    Effect.gen(function* () {
      const fromBlocks = yield* started({ [SETTINGS]: blocks(drawn) });
      const fromInline = yield* started({ [SETTINGS]: inline(drawn) });

      expect(fromBlocks).toEqual(drawn.map(plain));
      expect(fromInline).toEqual(fromBlocks);
    }),
  check(50, 200),
);

/** (b) The ways one kind's settings break, each still TOML that reaches the kind's schema. */
const FAULTS = [
  "extra key sumary",
  "extra key prompts",
  "no name",
  "no path",
  "no prompt",
  "name of another kind",
  "name check",
  "name list",
  "name search",
  "name with a capital",
  "name with a space",
  "path ./notes/",
  "path /notes/",
  "path notes",
  "path a/../b/",
  "path a\\b/",
  "path ~/notes/",
  "path $HOME/notes/",
  "path c:/notes/",
  "path inside another kind's",
  "blank prompt",
  "empty summary value name",
  "blank summary value name",
] as const;

type Fault = (typeof FAULTS)[number];

const broken = (fault: Fault, kind: KindText, other: KindText): KindText => {
  switch (fault) {
    case "extra key sumary":
      return { ...kind, extra: { sumary: '"summary"' } };
    case "extra key prompts":
      return { ...kind, extra: { prompts: '"more"' } };
    case "no name":
      return { ...kind, without: ["name"] };
    case "no path":
      return { ...kind, without: ["path"] };
    case "no prompt":
      return { ...kind, without: ["prompt"] };
    case "name of another kind":
      return { ...kind, name: other.name };
    case "name check":
      return { ...kind, name: "check" };
    case "name list":
      return { ...kind, name: "list" };
    case "name search":
      return { ...kind, name: "search" };
    case "name with a capital":
      return { ...kind, name: "Notes" };
    case "name with a space":
      return { ...kind, name: "my notes" };
    case "path ./notes/":
      return { ...kind, path: "./notes/" };
    case "path /notes/":
      return { ...kind, path: "/notes/" };
    case "path notes":
      return { ...kind, path: "notes" };
    case "path a/../b/":
      return { ...kind, path: "a/../b/" };
    case "path a\\b/":
      return { ...kind, path: "a\\b/" };
    case "path ~/notes/":
      return { ...kind, path: "~/notes/" };
    case "path $HOME/notes/":
      return { ...kind, path: "$HOME/notes/" };
    case "path c:/notes/":
      return { ...kind, path: "c:/notes/" };
    case "path inside another kind's":
      return { ...kind, path: `${other.path}inner/` };
    case "blank prompt":
      return { ...kind, prompt: "   " };
    case "empty summary value name":
      return { ...kind, summary: "" };
    case "blank summary value name":
      return { ...kind, summary: "  " };
  }
};

/** What a kind named like one of the verbs must say (L18 of ticket 3667: `list` and `search` join `check`). */
const RESERVED =
  "Expected a kind name other than `check`, `list` or `search`, the verbs of `kalfa records`.";

/** What each fault of one kind must say after `records.kinds is not a valid value.`: the rule the schema declares, written here and never read from the code. A fault with no entry only says some rule. */
const TAILS: Partial<Record<Fault, string>> = {
  "name of another kind":
    "Expected record kinds of different names here and in the files above it.",
  "name check": RESERVED,
  "name list": RESERVED,
  "name search": RESERVED,
  "name with a capital": "Expected a lowercase word with single hyphens, such as `runbooks`.",
  "name with a space": "Expected a lowercase word with single hyphens, such as `runbooks`.",
  "path ./notes/":
    "Expected a folder from this file's folder that ends in `/`, such as `.kalfa/runbooks/`.",
  "path /notes/":
    "Expected a folder from this file's folder that ends in `/`, such as `.kalfa/runbooks/`.",
  "path notes":
    "Expected a folder from this file's folder that ends in `/`, such as `.kalfa/runbooks/`.",
  "path a/../b/":
    "Expected a folder from this file's folder that ends in `/`, such as `.kalfa/runbooks/`.",
  "path a\\b/":
    "Expected a folder from this file's folder that ends in `/`, such as `.kalfa/runbooks/`.",
  "path ~/notes/":
    "Expected a folder from this file's folder that ends in `/`, such as `.kalfa/runbooks/`.",
  "path $HOME/notes/":
    "Expected a folder from this file's folder that ends in `/`, such as `.kalfa/runbooks/`.",
  "path c:/notes/":
    "Expected a folder from this file's folder that ends in `/`, such as `.kalfa/runbooks/`.",
  "path inside another kind's": "Expected record kinds in different folders, none inside another.",
};

const twoKinds = Arbitrary.all({ a: word, b: word, promptA: prompt, promptB: prompt }).pipe(
  Arbitrary.filter(({ a, b }) => a !== b),
  Arbitrary.map(({ a, b, promptA, promptB }): readonly [KindText, KindText] => [
    { name: a, path: `${a}/`, prompt: promptA },
    { name: b, path: `${b}-more/`, prompt: promptB, summary: "summary" },
  ]),
);

// Plants: build the kind schema with rest keys, so `sumary` passes; drop the distinct-names rule, the `check` rule or
// the folder rule. Ticket 3667 (L18): leave `search` out of the refused names.
it.effect.prop(
  "L3: a fault in one kind stops `Records.layer` with one SettingsError, reason `invalid`, placed in `.kalfa/kalfa.toml` at a line inside the faulty kind's block",
  { pair: twoKinds, first: pick([true, false]) },
  ({ pair: [good, other], first }) =>
    Effect.gen(function* () {
      for (const fault of FAULTS) {
        const bad = broken(fault, good, other);
        const text = blocks(first ? [bad, other] : [other, bad]);
        const error = yield* stopped(fault, { [SETTINGS]: text });
        // A fault in the list as a whole (two names, a folder in another) may sit at either kind's block.
        const whole = fault === "name of another kind" || fault === "path inside another kind's";
        const lines = whole
          ? { first: blockLines(text, 0).first, last: text.split("\n").length }
          : blockLines(text, first ? 0 : 1);
        const place = error.place;

        expect(error.reason, fault).toBe("invalid");
        expect(place?._tag, fault).toBe("repo");

        const tail = TAILS[fault];

        if (tail !== undefined) {
          expect(error.message, fault).toContain(`records.kinds is not a valid value. ${tail}`);
        }

        expect(error.message, fault).not.toContain("Its schema names no rule.");

        if (place?._tag === "repo") {
          const at = `${fault}: line ${place.line} in ${lines.first}..${lines.last}\n${text}`;

          expect(place.path, fault).toBe(SETTINGS);
          expect(place.line ?? 0, at).toBeGreaterThanOrEqual(lines.first);
          expect(place.line ?? 0, at).toBeLessThanOrEqual(lines.last);
        }
      }
    }),
  check(20, 100),
);

// Plants: drop `Setting.fileOnly`; drop `Setting.files(["repo"])`; give the setting a default of `[]`.
it.effect.prop(
  "L4: `records.kinds` in the user file or in `KALFA_RECORDS_KINDS` stops the start with `scope`; a repo file with no kinds, or with `[[records.kind]]`, stops it with `missing`",
  { drawn: kinds },
  ({ drawn }) =>
    Effect.gen(function* () {
      const good = blocks(drawn);

      const user = yield* stopped("in the user file", {
        [SETTINGS]: good,
        [USER_SETTINGS]: inline(drawn),
      });
      expect(user.reason, "in the user file").toBe("scope");

      const variable = yield* stopped(
        "in the environment",
        { [SETTINGS]: good },
        { KALFA_RECORDS_KINDS: "[]" },
      );
      expect(variable.reason, "in the environment").toBe("scope");

      const none = yield* stopped("no kinds anywhere", {
        [SETTINGS]: "# No records here.\n[other]\nkey = 1\n",
      });
      expect(none.reason, "no kinds anywhere").toBe("missing");

      const misspelled = yield* stopped("a misspelled header", {
        [SETTINGS]: blocks(
          drawn.length === 0 ? [{ name: "notes", path: "notes/", prompt: "Notes." }] : drawn,
          "records.kind",
        ),
      });
      expect(misspelled.reason, "a misspelled header").toBe("missing");
    }),
  check(20, 100),
);
