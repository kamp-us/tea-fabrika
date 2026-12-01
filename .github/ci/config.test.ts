import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runsFor } from "@kampus/vitest";
import * as fc from "fast-check";
import { expect, it, onTestFinished } from "vitest";
import { resolve as resolveValue } from "./config-value.mjs";
import { report, resolve } from "./config.mjs";

// Today's CI, serving both versions. Covers config.mjs, check.yaml's `config` job: how it resolves CI_CONFIG and the
// three texts it writes from that, the job's outputs, the step summary and the log (ticket 2532, laws C1 to C7 of
// .kalfa/quests/t2532-config-summary-PLAN.md), and how it refuses unknown keys (ticket 2530, C8 and V2 of
// .kalfa/quests/t2530-config-unknown-key-PLAN.md). Plants are in the commit bodies.

const RUNS = runsFor({ fast: 100, full: 300 });
const OPTIONS = { seed: 2532, numRuns: RUNS };

/** One law: a property over `arbitrary`, every case run on the real module. */
const law = <A>(name: string, arbitrary: fc.Arbitrary<A>, check: (input: A) => void) =>
  it(name, () => {
    fc.assert(fc.property(arbitrary, check), OPTIONS);
  });

// The keys and defaults: this test's own copy, never the module's, so a key dropped from `defaults` fails a law.
const DEFAULTS = {
  turbo_timeout_minutes: 90,
  turbo_run_timeout_minutes: 30,
  turbo_times_timeout_minutes: 60,
  turbo_tables_timeout_minutes: 2,
  turbo_test_concurrency: 2,
  turbo_test_max_workers: 2,
  fast_times_retention_days: 90,
} as const;

type NumberKey = keyof typeof DEFAULTS;
type StringKey = "turbo_api" | "turbo_team";
type Key = NumberKey | StringKey;

const NUMBER_KEYS = Object.keys(DEFAULTS) as NumberKey[];
const STRING_KEYS: readonly StringKey[] = ["turbo_api", "turbo_team"];
const KEYS: readonly Key[] = [...NUMBER_KEYS, ...STRING_KEYS];

// The relations, by the keys each one names: the test's own copy, so a relation dropped from the module fails C6.
const RELATIONS: readonly (readonly NumberKey[])[] = [
  ["turbo_run_timeout_minutes", "turbo_timeout_minutes"],
  ["turbo_times_timeout_minutes", "turbo_timeout_minutes"],
  ["turbo_test_concurrency", "turbo_test_max_workers"],
];

/** A value a refused config carries that no text the job writes may hold. */
const MARKER = "s3cr3t";

/** The known keys a text names, each matched whole, in key order. */
const named = (text: string) => KEYS.filter((key) => new RegExp(`(?<![a-z_])${key}(?![a-z_])`).test(text)).toSorted();

/** Entries in a drawn order, so a law sees that key order is the module's, not the input's. */
const shuffled = <A>(entries: readonly A[]) =>
  fc.shuffledSubarray([...entries], { minLength: entries.length, maxLength: entries.length });

// (u) unset or blank.
const unset = fc.oneof(fc.constant(undefined), fc.constant(""), fc.stringMatching(/^[ \t\n]{1,5}$/));

// (n) valid number keys: which keys are set first, then each value drawn so every relation holds with the defaults of
// the keys left out (the outer timeout first, the inner ones below it; concurrency times workers at most 4).
const numbers: fc.Arbitrary<Partial<Record<NumberKey, number>>> = fc
  .record(Object.fromEntries(NUMBER_KEYS.map((key) => [key, fc.boolean()])) as Record<NumberKey, fc.Arbitrary<boolean>>)
  .chain((on) => {
    const outerLeast = 1 + Math.max(on.turbo_run_timeout_minutes ? 1 : 30, on.turbo_times_timeout_minutes ? 1 : 60);
    const outer = on.turbo_timeout_minutes ? fc.integer({ min: outerLeast, max: 600 }) : fc.constant(90);

    return outer.chain((timeout) => {
      const concurrency = fc.integer({ min: 1, max: on.turbo_test_max_workers ? 4 : 2 });

      return concurrency.chain((tasks) => {
        const all = {
          turbo_timeout_minutes: fc.constant(timeout),
          turbo_run_timeout_minutes: fc.integer({ min: 1, max: timeout - 1 }),
          turbo_times_timeout_minutes: fc.integer({ min: 1, max: timeout - 1 }),
          turbo_tables_timeout_minutes: fc.integer({ min: 1, max: 300 }),
          turbo_test_concurrency: fc.constant(tasks),
          turbo_test_max_workers: fc.integer({
            min: 1,
            max: Math.floor(4 / (on.turbo_test_concurrency ? tasks : 2)),
          }),
          fast_times_retention_days: fc.integer({ min: 1, max: 400 }),
        };

        return fc.record(
          Object.fromEntries(NUMBER_KEYS.filter((key) => on[key]).map((key) => [key, all[key]])),
        ) as fc.Arbitrary<Partial<Record<NumberKey, number>>>;
      });
    });
  });

const label = fc.stringMatching(/^[a-z0-9]([a-z0-9-]{0,8}[a-z0-9])?$/);

// (s) valid optional strings: each key absent or present, a URL of 1 to 3 labels and a TLD with an optional plain path,
// a slug of a-z, 0-9 and -.
const url = fc
  .tuple(
    fc.array(label, { minLength: 1, maxLength: 3 }),
    fc.stringMatching(/^[a-z]{2,6}$/),
    fc.option(fc.stringMatching(/^\/[A-Za-z0-9._~/-]{0,12}$/), { nil: "" }),
  )
  .map(([labels, tld, path]) => `https://${labels.join(".")}.${tld}${path}`);

const slug = fc.stringMatching(/^[a-z0-9-]{1,20}$/);

const strings: fc.Arbitrary<Partial<Record<StringKey, string>>> = fc.record(
  { turbo_api: url, turbo_team: slug },
  { requiredKeys: [] },
);

// A name the refusal may display, independent of the resolver's implementation.
const PRINTABLE = /^[a-z][a-z0-9_]{0,63}$/u;

// Four or more digits, or a synthetic marker. Nested values can expose either kind of leaf.
const unknownLeaf = fc.oneof(
  fc.integer({ min: 1000, max: 99999 }),
  fc.integer({ min: -99999, max: -1000 }),
  fc.double({ min: 1000.01, max: 99999, noNaN: true }),
  fc.string({ maxLength: 8 }).map((text) => `${text}${MARKER}`),
);
const unknownValue = fc.oneof(
  unknownLeaf,
  fc.array(unknownLeaf, { minLength: 1, maxLength: 3 }),
  fc.dictionary(fc.stringMatching(/^[a-z]{1,6}$/), unknownLeaf, { minKeys: 1, maxKeys: 2 }),
);

// (x) one to four printable unknowns. Isolate digits so names cannot match the four-digit value probes.
const unknownKey = fc.oneof(
  fc.constantFrom("retired_switch", "unused4_toggle", "a", `a${"z".repeat(63)}`),
  fc
    .stringMatching(/^[a-z](?:[a-z_]|[0-9][a-z_]){0,31}[0-9]?$/u)
    .filter((key) => !(KEYS as readonly string[]).includes(key) && key !== "constructor" && !key.includes(MARKER)),
);

const unknownEntries = (key: fc.Arbitrary<string>, minLength: number, maxLength: number) =>
  fc.uniqueArray(fc.tuple(key, unknownValue), { minLength, maxLength, selector: ([name]) => name });

const unknowns = unknownEntries(unknownKey, 1, 4).map((entries) => Object.fromEntries(entries));

// (p) own entries with prototype names. Object.fromEntries preserves __proto__ as an own property.
const prototypeNames = unknownEntries(
  fc.constantFrom("constructor", "toString", "__proto__", "hasOwnProperty", "valueOf", "isPrototypeOf"),
  1,
  4,
).map((entries) => Object.fromEntries(entries));

// (q) hidden-only and mixed entries, including more than one hidden name.
const hiddenKey = fc.constantFrom(
  "",
  `Upper${MARKER}`,
  `1${MARKER}`,
  `_${MARKER}`,
  `dash-${MARKER}`,
  `space ${MARKER}`,
  `"${MARKER}"`,
  `${MARKER}|x`,
  `${MARKER}\n::warning::x`,
  `https://${MARKER}.example.invalid`,
  `${MARKER}${"a".repeat(59)}`,
);
const hiddenNames = fc
  .tuple(unknownEntries(hiddenKey, 1, 3), unknownEntries(unknownKey, 0, 2))
  .map(([hidden, plain]) => Object.fromEntries([...hidden, ...plain]));

/** A drawn CI_CONFIG and what it set: `set` is the known keys it gives, in key order. */
type Drawn = {
  readonly text: string | undefined;
  readonly numbers: Partial<Record<NumberKey, number>>;
  readonly strings: Partial<Record<StringKey, string>>;
};

const asText = (...parts: readonly Record<string, unknown>[]) =>
  shuffled(parts.flatMap((part) => Object.entries(part))).map((entries) => JSON.stringify(Object.fromEntries(entries)));

/** (u) (n) (s): every class that resolves. Unknown keys are only drawn for the refusal laws. */
const resolving: fc.Arbitrary<Drawn> = fc.oneof(
  unset.map((text) => ({ text, numbers: {}, strings: {} })),
  fc.tuple(numbers, strings).chain(([n, s]) => asText(n, s).map((text) => ({ text, numbers: n, strings: s }))),
);

/** (n) (s): the classes that set known keys. */
const setting: fc.Arbitrary<Drawn> = fc
  .tuple(numbers, strings)
  .chain(([n, s]) => asText(n, s).map((text) => ({ text, numbers: n, strings: s })));

const expected = (drawn: Drawn) => ({
  values: { ...DEFAULTS, ...drawn.numbers },
  strings: drawn.strings,
  set: KEYS.filter((key) => key in drawn.numbers || key in drawn.strings),
});

// #2816 uses only harmless generated settings. Both optional keys can be set without a live host or team.
const fixtureLabel = fc.stringMatching(/^[a-z0-9]{1,8}$/);
const fixtureFields = {
  turbo_api: fixtureLabel.map((part) => `https://fixture.example/${part}`),
  turbo_team: fixtureLabel.map((part) => `fixture-${part}`),
};
const fixtureConfig = (fields: fc.Arbitrary<Partial<Record<StringKey, string>>>) =>
  fc.tuple(numbers, fields).chain(([n, s]) => asText(n, s).map((text) => ({ text, numbers: n, strings: s })));
const fixtureDefaults = (text: string | undefined): Drawn => ({ text, numbers: {}, strings: {} });

/**
 * A refused CI_CONFIG, with the cause its refusal must name (none, or the known keys it names), the unknown keys it
 * holds, and the texts of the values it drew that no text the job writes may hold. Each is distinctive, a number from
 * 1000 or a word no error uses, so it cannot match the error's own words by chance.
 */
type Refused = {
  readonly text: string;
  readonly names: readonly Key[];
  readonly unknown: readonly string[];
  readonly shown: readonly string[];
};

/** A refused config before it is text: its entries, with what its refusal must name and must not show. */
type RefusedParts = {
  readonly given: Record<string, unknown>;
  readonly names: readonly Key[];
  readonly shown: readonly string[];
};

/** The texts a drawn value would print as: itself, and the numbers inside it. */
const shownOf = (value: unknown): readonly string[] =>
  value === 0
    ? []
    : [typeof value === "string" ? value : JSON.stringify(value), ...(JSON.stringify(value).match(/\d{4,}/g) ?? [])];

// (j) no JSON object. Each carries the marker where it can.
const noObject: fc.Arbitrary<Refused> = fc
  .constantFrom(`{"turbo_team":"${MARKER}"`, "null", `["${MARKER}"]`, "42", `"${MARKER}"`, `{${MARKER}}`, "[]")
  .map((text) => ({ text, names: [], unknown: [], shown: [] }));

// (f) a bad optional value: a string in the wrong format, each with the marker in it, or no string at all.
const badString: fc.Arbitrary<{ key: StringKey; value: unknown }> = fc.oneof(
  fc
    .constantFrom(
      `https://user:${MARKER}@example.com`,
      `http://${MARKER}.example.com`,
      `https://${MARKER}.example.com:8080`,
      `https://${MARKER}.example.com/?q=1`,
      `https://${MARKER.toUpperCase()}.example.com`,
      `https://${MARKER}`,
    )
    .map((value) => ({ key: "turbo_api" as const, value })),
  fc.constantFrom(`${MARKER}_team`, `Team-${MARKER}`, `${MARKER} team`).map((value) => ({
    key: "turbo_team" as const,
    value,
  })),
  fc
    .tuple(fc.constantFrom(...STRING_KEYS), fc.constantFrom(7333, true, null, { a: 7337 }, [7339]))
    .map(([key, value]) => ({
      key,
      value,
    })),
);

// (b) a bad number on one key, the rest as (n), the strings valid with the marker or (f) bad: the number check comes
// first, so the number key is the one named.
const badNumberParts = (otherStrings: fc.Arbitrary<Partial<Record<StringKey, unknown>>>): fc.Arbitrary<RefusedParts> =>
  fc
    .tuple(
      fc.constantFrom(...NUMBER_KEYS),
      fc.oneof(
        fc.constant(0),
        fc.integer({ min: -99999, max: -1000 }),
        fc.double({ min: 1000.01, max: 99999, noNaN: true }).filter((value) => !Number.isInteger(value)),
        fc.constantFrom("5317", null, true, [7319], { n: 7321 }),
      ),
      numbers,
      otherStrings,
    )
    .map(([key, value, n, s]) => {
      const { [key]: _, ...rest } = n;

      return { given: { ...rest, [key]: value, ...s }, names: [key], shown: shownOf(value) };
    });

// (f) beside valid numbers and the other optional key valid or absent.
const badOptionalParts: fc.Arbitrary<RefusedParts> = fc.tuple(badString, numbers, strings).map(([bad, n, s]) => {
  const { [bad.key]: _, ...other } = s;

  return { given: { ...n, ...other, [bad.key]: bad.value }, names: [bad.key], shown: shownOf(bad.value) };
});

/** Known values distinctive enough not to occur in an unknown-key diagnostic by chance. */
const knownValueProbes = (given: Record<string, unknown>) => [
  ...(typeof given["turbo_api"] === "string" && given["turbo_api"].startsWith("https://") ? [given["turbo_api"]] : []),
  ...Object.values(given)
    .filter((value) => typeof value === "number" && Math.abs(value) >= 1000)
    .flatMap(shownOf),
];

/** A refused config's parts as text, in a drawn key order, beside the extra entries `more` and their unknown keys. */
const refusedText = (parts: RefusedParts, more: Record<string, unknown> = {}): fc.Arbitrary<Refused> =>
  asText(parts.given, more).map((text) => ({
    text,
    names: parts.names,
    unknown: Object.keys(more),
    shown: [
      ...parts.shown,
      ...Object.values(more).flatMap(shownOf),
      ...(Object.keys(more).length === 0 ? [] : knownValueProbes(parts.given)),
    ],
  }));

const badNumber = badNumberParts(
  fc.oneof(
    fc.constant({ turbo_team: MARKER }),
    badString.map(({ key, value }) => ({ [key]: value })),
  ),
).chain((parts) => refusedText(parts));
const badOptional = badOptionalParts.chain((parts) => refusedText(parts));

// (r) valid whole numbers from 1000 that break exactly one relation, with a valid marked team beside them.
const broken: fc.Arbitrary<Refused> = fc
  .oneof(
    fc.integer({ min: 1000, max: 50000 }).chain((outer) =>
      fc.integer({ min: outer, max: outer + 500 }).map((inner) => ({
        relation: 0,
        given: { turbo_timeout_minutes: outer, turbo_run_timeout_minutes: inner },
      })),
    ),
    fc.integer({ min: 1000, max: 50000 }).chain((outer) =>
      fc.integer({ min: outer, max: outer + 500 }).map((inner) => ({
        relation: 1,
        given: { turbo_timeout_minutes: outer, turbo_times_timeout_minutes: inner },
      })),
    ),
    fc.tuple(fc.integer({ min: 1000, max: 50000 }), fc.integer({ min: 1000, max: 50000 })).map(([tasks, workers]) => ({
      relation: 2,
      given: { turbo_test_concurrency: tasks, turbo_test_max_workers: workers },
    })),
  )
  .chain(({ relation, given }) =>
    asText(given, { turbo_team: MARKER }).map((text) => ({
      text,
      names: [...(RELATIONS[relation] ?? [])],
      unknown: [],
      shown: Object.values(given).map(String),
    })),
  );

/** Unknown entries beside valid numbers and strings: the refusal names no known key. */
const besideValid = (extra: fc.Arbitrary<Record<string, unknown>>): fc.Arbitrary<Refused> =>
  fc.tuple(numbers, strings, extra).chain(([n, s, x]) => {
    const given = { ...n, ...s };
    if (n.fast_times_retention_days !== undefined) {
      given.fast_times_retention_days = n.fast_times_retention_days + 10_000;
    }
    if (s.turbo_team !== undefined) {
      given.turbo_team = `${s.turbo_team}-${MARKER}`;
    }

    return refusedText({ given, names: [], shown: [] }, x);
  });

// (x) (p) (q) beside valid numbers and strings.
const unknownPlain = besideValid(unknowns);
const unknownPrototype = besideValid(prototypeNames);
const unknownHidden = besideValid(hiddenNames);

// (xb) (x) beside one bad entry of (b) or (f): the unknown-key check comes first, so no known key is named, and the bad
// value is still never shown.
const unknownBeforeBad: fc.Arbitrary<Refused> = fc
  .tuple(fc.oneof(badNumberParts(strings), badOptionalParts), unknowns)
  .chain(([parts, x]) => refusedText({ ...parts, names: [] }, x));

/** (x) (p) (q) (xb): every class refused for an unknown key. */
const unknownRefusing = fc.oneof(unknownPlain, unknownPrototype, unknownHidden, unknownBeforeBad);

/** (j) (b) (f) (r) (x) (p) (q) (xb): every class that is refused. */
const refusing = fc.oneof(noObject, badNumber, badOptional, broken, unknownRefusing);

/** One summary row's cells, or undefined when the line is no row of exactly three cells. */
const cells = (row: string) => {
  const parts = row.split("|");

  return parts.length === 5 && parts[0] === "" && parts[4] === "" ? parts.slice(1, 4).map((cell) => cell.trim()) : [];
};

law(
  "C1: a resolved config holds every number at its set value or default, the optional strings set, and the known keys set in key order",
  resolving,
  (drawn) => {
    expect(resolve(drawn.text), String(drawn.text)).toEqual({ _tag: "resolved", ...expected(drawn) });
  },
);

law(
  "C2: the job's outputs are one key=value line per number key, from the resolved numbers, and name no optional key",
  setting,
  (drawn) => {
    const { values } = expected(drawn);
    const { code, output } = report(resolve(drawn.text));

    expect(code).toBe(0);
    expect(output).toBe(NUMBER_KEYS.map((key) => `${key}=${values[key]}\n`).join(""));
    expect(named(output)).toEqual([...NUMBER_KEYS].toSorted());
  },
);

law(
  "C3: the summary is a heading and a table of one row per known key in key order, its value or unset, from CI_CONFIG exactly for the keys set",
  resolving,
  (drawn) => {
    const { values, strings, set } = expected(drawn);
    const { summary } = report(resolve(drawn.text));
    const lines = summary.split("\n");

    expect(lines[0]?.startsWith("### "), summary).toBe(true);
    expect(summary.endsWith("\n"), summary).toBe(true);

    const table = lines.filter((line) => line.startsWith("|"));

    // A newline inside a row would break it into lines that are no row of three cells.
    expect(table.map(cells), summary).toEqual([
      ["key", "value", "from"],
      ["---", "---", "---"],
      ...KEYS.map((key) => [
        key,
        key in values ? String(values[key as NumberKey]) : (strings[key as StringKey] ?? "unset"),
        set.includes(key) ? "CI_CONFIG" : "default",
      ]),
    ]);
  },
);

law(
  "2816 C4 format: a resolved report has one fixed status line",
  fc.oneof(unset.map(fixtureDefaults), fixtureConfig(fc.record(fixtureFields, { requiredKeys: [] }))),
  ({ text }) => {
    expect(report(resolve(text)).lines).toEqual(["config: resolved"]);
  },
);

law(
  "C5: a refused config fails with no outputs, and its summary and one error line hold the error and no value from the input",
  refusing,
  (refused) => {
    const resolved = resolve(refused.text);

    expect(resolved._tag, refused.text).toBe("refused");

    const error = resolved._tag === "refused" ? resolved.error : "";
    const { code, output, summary, lines } = report(resolved);

    expect(code).toBe(1);
    expect(output).toBe("");
    expect(lines).toEqual([`::error title=CI_CONFIG::${error}`]);
    expect(lines[0]).not.toMatch(/[\r\n]/u);
    expect(summary).toMatch(/^### CI_CONFIG, refused\n\n/u);
    expect(summary).toContain(error);

    for (const text of [summary, ...lines]) {
      expect(text.toLowerCase()).not.toContain(MARKER);
      expect(text).not.toContain(refused.text);

      for (const value of refused.shown) {
        expect(text, value).not.toContain(value);
      }
    }
  },
);

const quotedNames = (error: string) => Array.from(error.matchAll(/"([^"\r\n]*)"/gu), ([, name]) => name);

law("C6: each refusal names its cause, and unknown keys take precedence over bad values", refusing, (refused) => {
  const resolved = resolve(refused.text);

  expect(resolved._tag, refused.text).toBe("refused");
  const error = resolved._tag === "refused" ? resolved.error : "";
  const known = refused.unknown.length === 0 ? named(error) : KEYS.filter((key) => quotedNames(error).includes(key));

  expect(known, refused.text).toEqual([...refused.names].toSorted());
});

law(
  "C8 format: unknown refusals count all names, show only sorted printable names, and give both repair actions",
  unknownRefusing,
  ({ text, unknown }) => {
    const resolved = resolve(text);

    expect(resolved._tag, text).toBe("refused");
    const error = resolved._tag === "refused" ? resolved.error : "";
    const printable = unknown.filter((key) => PRINTABLE.test(key)).toSorted();
    const hidden = unknown.length - printable.length;
    const title = `CI_CONFIG repository variable holds ${unknown.length} ${unknown.length === 1 ? "unknown key" : "unknown keys"}`;
    const names = printable.length === 0 ? "" : `: ${printable.map((key) => JSON.stringify(key)).join(", ")}`;
    const omission = hidden === 0 ? "" : `; ${hidden} ${hidden === 1 ? "name" : "names"} not shown`;

    expect(error).toBe(
      `${title}${names}${omission}. Remove unknown keys, or declare a supported key in defaults or optional in .github/ci/config-value.mjs.`,
    );
  },
);

const SCRIPT = fileURLToPath(new URL("./config.mjs", import.meta.url));

/** A fresh directory, deleted when the test ends. */
const freshDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "config-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

  return dir;
};

/** Runs config.mjs as check.yaml does, with fresh output and summary files. */
const runScript = (ciConfig: string | undefined) => {
  const dir = freshDir();

  const output = join(dir, "output");
  const summary = join(dir, "summary");
  writeFileSync(output, "");
  writeFileSync(summary, "");

  const env: Record<string, string> = {
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
  };

  if (ciConfig !== undefined) {
    env["CI_CONFIG"] = ciConfig;
  }

  const done = spawnSync(process.execPath, [SCRIPT], { cwd: dir, env, encoding: "utf8" });

  return {
    status: done.status,
    stdout: done.stdout,
    stderr: done.stderr,
    output: readFileSync(output, "utf8"),
    summary: readFileSync(summary, "utf8"),
  };
};

const CLI_SAMPLE = { seed: 2816, numRuns: 1 };

it.each([
  { name: "unset", drawn: fixtureDefaults(undefined) },
  { name: "empty", drawn: fixtureDefaults("") },
  ...fc.sample(fixtureConfig(fc.record(fixtureFields)), CLI_SAMPLE).map((drawn) => ({ name: "set", drawn })),
])("2816 C7 format: CLI success with $name config writes each channel exactly", ({ drawn }) => {
  const { values, strings, set } = expected(drawn);
  const row = (key: Key, value: string | number) =>
    `| ${key} | ${value} | ${set.includes(key) ? "CI_CONFIG" : "default"} |`;

  expect(runScript(drawn.text)).toEqual({
    status: 0,
    stdout: "config: resolved\n",
    stderr: "",
    output: NUMBER_KEYS.map((key) => `${key}=${values[key]}\n`).join(""),
    summary: [
      "### CI_CONFIG, resolved",
      "",
      "| key | value | from |",
      "| --- | --- | --- |",
      ...NUMBER_KEYS.map((key) => row(key, values[key])),
      ...STRING_KEYS.map((key) => row(key, strings[key] ?? "unset")),
      "",
    ].join("\n"),
  });
});

it.each([
  ...fc.sample(fc.integer({ min: -4, max: 0 }), CLI_SAMPLE).map((count) => ({
    name: "a bad count",
    text: JSON.stringify({ turbo_test_concurrency: count }),
    error:
      'CI_CONFIG repository variable holds "turbo_test_concurrency" that is no whole number from 1; leave it out for its default',
  })),
  ...fc.sample(fixtureLabel, CLI_SAMPLE).map((part) => ({
    name: "a wrong-scheme URL",
    text: JSON.stringify({ turbo_api: `http://fixture.example/${part}` }),
    error:
      'CI_CONFIG repository variable holds "turbo_api" that is not an https URL of a lowercase host and a plain path alone',
  })),
  ...fc.sample(fc.integer({ min: 1, max: 4 }), CLI_SAMPLE).map((value) => ({
    name: "an unknown key",
    text: JSON.stringify({ fixture_extra: value }),
    error:
      'CI_CONFIG repository variable holds 1 unknown key: "fixture_extra". Remove unknown keys, or declare a supported key in defaults or optional in .github/ci/config-value.mjs.',
  })),
])("2816 C7 format: CLI refusal of $name writes each channel exactly", ({ text, error }) => {
  expect(runScript(text)).toEqual({
    status: 1,
    stdout: "",
    stderr: `::error title=CI_CONFIG::${error}\n`,
    output: "",
    summary: `### CI_CONFIG, refused\n\n${error}\n`,
  });
});

it("2816 C7 scenario: CLI success without command files exits 0 and writes only the fixed line", () => {
  const dir = freshDir();
  const done = spawnSync(process.execPath, [SCRIPT], {
    cwd: dir,
    env: { CI_CONFIG: "{}" },
    encoding: "utf8",
  });

  expect(done.status).toBe(0);
  expect(done.stdout).toBe("config: resolved\n");
  expect(done.stderr).toBe("");
  expect(readdirSync(dir)).toEqual([]);
});

law("V2: the CLI and shared resolvers agree on known settings", setting, (drawn) => {
  const shared = resolveValue(drawn.text);

  expect(shared._tag).toBe("resolved");
  expect(resolve(drawn.text)).toEqual(shared);
});

law("V2: the CLI and shared resolvers agree when refusing unknown keys", unknownRefusing, ({ text }) => {
  const shared = resolveValue(text);

  expect(shared._tag).toBe("refused");
  expect(resolve(text)).toEqual(shared);
});

it("V2 scenario: mixed printable and hidden keys show only the safe name, not hidden names or values", () => {
  const text = JSON.stringify({
    removed_toggle: 54321,
    ["__proto__"]: "opaque",
    "private\nkey": "opaque",
  });
  const rejected = resolveValue(text);

  expect(rejected._tag).toBe("refused");
  expect(resolve(text)).toEqual(rejected);
  const error = rejected._tag === "refused" ? rejected.error : "";
  expect(error).toContain('"removed_toggle"');
  expect(error).not.toContain("__proto__");
  expect(error).not.toContain("private");
  expect(error).not.toContain("opaque");
  expect(error).not.toContain("54321");
});
