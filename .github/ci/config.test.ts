import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
// .kalfa/quests/t2532-config-summary-PLAN.md). Plants are in the commit body.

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

// (x) unknown keys, such as today's live ones, with any JSON value.
const unknownKey = fc.oneof(
  fc.constantFrom("most_tooling", "select_timeout_minutes", "max_parallel", "limit_integration", "turbo_cache"),
  fc.stringMatching(/^[a-z][a-z_]{0,14}$/).filter((key) => !(KEYS as readonly string[]).includes(key)),
);

const unknowns = fc.dictionary(unknownKey, fc.jsonValue(), { maxKeys: 4 });

/** A drawn CI_CONFIG and what it set: `set` is the known keys it gives, in key order. */
type Drawn = {
  readonly text: string | undefined;
  readonly numbers: Partial<Record<NumberKey, number>>;
  readonly strings: Partial<Record<StringKey, string>>;
};

const asText = (...parts: readonly Record<string, unknown>[]) =>
  shuffled(parts.flatMap((part) => Object.entries(part))).map((entries) => JSON.stringify(Object.fromEntries(entries)));

/** (u) (n) (s) (x): every class that resolves. */
const resolving: fc.Arbitrary<Drawn> = fc.oneof(
  unset.map((text) => ({ text, numbers: {}, strings: {} })),
  fc
    .tuple(numbers, strings, fc.option(unknowns, { nil: {} }))
    .chain(([n, s, x]) => asText(x, n, s).map((text) => ({ text, numbers: n, strings: s }))),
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

/**
 * A refused CI_CONFIG, with the cause its refusal must name (none, or the known keys it names) and the texts of the
 * values it drew that no text the job writes may hold. Each is distinctive, a number from 1000 or a word no error uses,
 * so it cannot match the error's own words by chance.
 */
type Refused = { readonly text: string; readonly names: readonly Key[]; readonly shown: readonly string[] };

/** The texts a drawn value would print as: itself, and the numbers inside it. */
const shownOf = (value: unknown): readonly string[] =>
  value === 0
    ? []
    : [typeof value === "string" ? value : JSON.stringify(value), ...(JSON.stringify(value).match(/\d{4,}/g) ?? [])];

// (j) no JSON object. Each carries the marker where it can.
const noObject: fc.Arbitrary<Refused> = fc
  .constantFrom(`{"turbo_team":"${MARKER}"`, "null", `["${MARKER}"]`, "42", `"${MARKER}"`, `{${MARKER}}`, "[]")
  .map((text) => ({ text, names: [], shown: [] }));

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
const badNumber: fc.Arbitrary<Refused> = fc
  .tuple(
    fc.constantFrom(...NUMBER_KEYS),
    fc.oneof(
      fc.constant(0),
      fc.integer({ min: -99999, max: -1000 }),
      fc.double({ min: 1000.01, max: 99999, noNaN: true }).filter((value) => !Number.isInteger(value)),
      fc.constantFrom("5317", null, true, [7319], { n: 7321 }),
    ),
    numbers,
    fc.oneof(
      fc.constant({ turbo_team: MARKER }),
      badString.map(({ key, value }) => ({ [key]: value })),
    ),
  )
  .chain(([key, value, n, s]) => {
    const { [key]: _, ...rest } = n;

    return asText(rest, { [key]: value }, s).map((text) => ({ text, names: [key], shown: shownOf(value) }));
  });

// (f) beside valid numbers and the other optional key valid or absent.
const badOptional: fc.Arbitrary<Refused> = fc.tuple(badString, numbers, strings).chain(([bad, n, s]) => {
  const { [bad.key]: _, ...other } = s;

  return asText(n, other, { [bad.key]: bad.value }).map((text) => ({
    text,
    names: [bad.key],
    shown: shownOf(bad.value),
  }));
});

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
      shown: Object.values(given).map(String),
    })),
  );

/** (j) (b) (f) (r): every class that is refused. */
const refusing = fc.oneof(noObject, badNumber, badOptional, broken);

/** One summary row's cells, or undefined when the line is no row of exactly three cells. */
const cells = (row: string) => {
  const parts = row.split("|");

  return parts.length === 5 && parts[0] === "" && parts[4] === "" ? parts.slice(1, 4).map((cell) => cell.trim()) : [];
};

law(
  "C1: a resolved config holds every number at its set value or default, the optional strings set, and the known keys set in key order; unknown keys change nothing",
  resolving,
  (drawn) => {
    // Ticket 2530 turns class (x), unknown keys, from ignored into a refusal: this law then draws it no more.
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
  "C4: the log holds one config: line per known key, in key order, with its value and where it came from, or unset",
  setting,
  (drawn) => {
    const { values, strings, set } = expected(drawn);

    expect(report(resolve(drawn.text)).lines).toEqual(
      KEYS.map((key) => {
        const value = key in values ? String(values[key as NumberKey]) : strings[key as StringKey];

        return value === undefined
          ? `config: ${key} unset`
          : `config: ${key}=${value} (${set.includes(key) ? "CI_CONFIG" : "default"})`;
      }),
    );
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

law(
  "C6: each refusal names its cause: no known key for no JSON object, the number key, the optional key, or the relation's keys",
  refusing,
  (refused) => {
    const resolved = resolve(refused.text);

    expect(resolved._tag, refused.text).toBe("refused");
    expect(named(resolved._tag === "refused" ? resolved.error : ""), refused.text).toEqual(
      [...refused.names].toSorted(),
    );
  },
);

const SCRIPT = fileURLToPath(new URL("./config.mjs", import.meta.url));

/** Runs config.mjs as check.yaml does, with fresh output and summary files. */
const runScript = (ciConfig: string | undefined) => {
  const dir = mkdtempSync(join(tmpdir(), "config-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

  const output = join(dir, "output");
  const summary = join(dir, "summary");
  writeFileSync(output, "");
  writeFileSync(summary, "");

  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
  };

  if (ciConfig !== undefined) {
    env["CI_CONFIG"] = ciConfig;
  }

  const done = spawnSync(process.execPath, [SCRIPT], { env, encoding: "utf8" });

  return {
    status: done.status,
    stdout: done.stdout,
    stderr: done.stderr,
    output: readFileSync(output, "utf8"),
    summary: readFileSync(summary, "utf8"),
  };
};

it.each([
  ["unset", undefined],
  ["numbers and strings set", '{"turbo_test_concurrency":1,"turbo_team":"tea-fabrika","most_tooling":6}'],
  ["a refused URL", `{"turbo_api":"https://user:${MARKER}@example.com"}`],
])(
  "C7 scenario: run as a program with CI_CONFIG %s, it writes report's output and summary to their files, its lines to the log, and exits with its code",
  (_name, ciConfig) => {
    const want = report(resolve(ciConfig));
    const ran = runScript(ciConfig);
    const log = `${want.lines.join("\n")}\n`;

    expect(ran.status).toBe(want.code);
    expect(ran.output).toBe(want.output);
    expect(ran.summary).toBe(want.summary);
    // A refusal's error line goes to stderr, as gate.mjs's does; the resolved lines go to stdout.
    expect(want.code === 0 ? ran.stdout : ran.stderr).toBe(log);
  },
);

law(
  "V2: strict validation reports safe unknown keys and the CLI still accepts the same known settings",
  setting,
  (drawn) => {
    const known = JSON.stringify({ ...drawn.numbers, ...drawn.strings });
    const strict = resolveValue(known);
    expect(strict).toEqual(resolve(known));

    const withUnknown = JSON.stringify({
      ...drawn.numbers,
      ...drawn.strings,
      removed_toggle: 5,
      ["__proto__"]: "opaque",
      "private\nkey": "opaque",
    });
    expect(resolve(withUnknown)).toEqual(strict);
    expect(resolveValue(withUnknown)).toMatchObject({ _tag: "refused" });
    const rejected = resolveValue(withUnknown);
    if (rejected._tag === "refused") {
      expect(rejected.error).toContain("removed_toggle");
      expect(rejected.error).not.toContain("__proto__");
      expect(rejected.error).not.toContain("private");
      expect(rejected.error).not.toContain("opaque");
    }
  },
);
