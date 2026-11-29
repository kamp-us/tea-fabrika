import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { checkDelivery, STAGES } from "./receipt.ts";

// Today's CI, both versions. Covers receipt.ts, the kalfa-config package's receipt check on main's full run (T1076).
// These laws came out of related-selection.test.ts with the check itself, when monorepo M8 deleted related.ts.

const options = { arbitrary: { seed: 119120, runs: 100, size: 100 } };

const PACKAGE = "kalfa/config/src/Package.integration.test.ts";

const word = Schema.String.check(Schema.isPattern(/^[a-z]{1,8}$/));

// A next-integration file Vitest lists beside P2, so a listing that drops P2 still lists something.
const INTEGRATION_READER = "next/apps/fabrika/src/build.integration.test.ts";

// A stand-in `pnpm`, first on PATH, that answers `vitest list` from a model file, so the receipt step lists P2 the
// way a leg does without starting Vitest.
const STAND_IN = (node: string) => `#!${node}
const { readFileSync, writeFileSync } = require("node:fs");
const model = JSON.parse(readFileSync(process.env.STAND_IN_MODEL, "utf8"));
const args = process.argv.slice(2);
const project = args[args.indexOf("--project") + 1];
const out = args.find((arg) => arg.startsWith("--json=")).slice("--json=".length);
const changed = args.some((arg) => arg.startsWith("--changed="));
const filters = args
  .slice(args.indexOf("list") + 1)
  .filter((arg, i, all) => !arg.startsWith("--") && all[i - 1] !== "--project");
const files = (model.universe[project] ?? []).filter(
  (file) => (!changed || model.reach.includes(file)) && (filters.length === 0 || filters.some((filter) => file.includes(filter))),
);
writeFileSync(out, JSON.stringify(files.map((file) => ({ file: model.root + "/" + file }))));
`;

const ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");

const home = mkdtempSync(join(tmpdir(), "receipt-stand-in-"));

mkdirSync(join(home, "bin"));

writeFileSync(join(home, "bin", "pnpm"), STAND_IN(process.execPath));

chmodSync(join(home, "bin", "pnpm"), 0o755);

// D2. The receipt check, on each numbered leg of main's full run, judges what that leg left: the run's ref
// and event, Vitest's listing of P2, the leg's own report and the delivery folder, if any. Only P2's own
// passing, unskipped result proves the four installed-copy refusals and the restored positive, so the
// receipt alone is never enough. The one leg that ran P2 keeps; the others prove P2 ran elsewhere.
const sha = Schema.String.check(Schema.isPattern(/^[a-f][a-f0-9]{39}$/));

const hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const text = (value: string) => new TextEncoder().encode(value);

const other = (value: string) => (value.startsWith("a") ? "b" : "a") + value.slice(1);

const ARCHIVE = "kalfa-config-0.0.0.tgz";

const SUBPATHS = [
  "App",
  "Setting",
  "Sources",
  "Toml",
  "TomlParser",
  "Codec",
  "Files",
  "JsonSchema",
  "Reference",
  "Print",
  "Snapshot",
  "Load",
  "Cli",
] as const;

const REFUSALS = ["source", "parser", "declarations", "workspace"] as const;

const MAIN = "refs/heads/main";

/** The events of main's full run: a push, the hourly catch-up and a hand start. */
const KEEPING = ["push", "schedule", "workflow_dispatch"] as const;

type Plain = Record<string, any>;

type Given = {
  ref: string | undefined;
  event: string | undefined;
  head: string;
  listed: string[];
  archive: Uint8Array;
  receipt: Plain;
  folder: Record<string, Uint8Array> | null;
  report: Plain;
};

const exportsOf = (): Plain => ({
  ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
  ...Object.fromEntries(
    SUBPATHS.map((name) => [`./${name}`, { types: `./dist/${name}.d.ts`, default: `./dist/${name}.js` }]),
  ),
  "./package.json": "./package.json",
});

/** A leg's own report: the other laws it ran, and P2 when it is the one leg that ran it. */
const reportOf = (others: readonly string[], withPackage: boolean): Plain => ({
  success: true,
  numFailedTests: 0,
  numFailedTestSuites: 0,
  testResults: [
    ...others.map((name) => ({
      name: `/work/next/${name}.integration.test.ts`,
      status: "passed",
      assertionResults: [{ status: "passed" }],
    })),
    ...(withPackage
      ? [{ name: `/work/${PACKAGE}`, status: "passed", assertionResults: [{ status: "passed" }, { status: "passed" }] }]
      : []),
  ],
});

/** The one leg that ran P2: its folder of the archive and the receipt P2 wrote, both heads the run's commit. */
const goodDelivery = (event: string, head: string, content: string, others: readonly string[]): Given => {
  const archive = text(content);

  const receipt = {
    source: head,
    requested: head,
    archive: ARCHIVE,
    sha256: hex(archive),
    versions: { node: "v26.0.0", pnpm: "11.0.0", npm: "11.0.0", compiler: "7.0.0" },
    exports: exportsOf(),
    stages: Object.fromEntries(STAGES.map((stage) => [stage, "passed"])),
    negatives: Object.fromEntries(REFUSALS.map((name) => [name, "refused"])),
  };

  return {
    ref: MAIN,
    event,
    head,
    listed: [PACKAGE],
    archive,
    receipt,
    folder: { [ARCHIVE]: archive, "receipt.json": text(`${JSON.stringify(receipt, null, 2)}\n`) },
    report: reportOf(others, true),
  };
};

/** Any other numbered leg: P2 ran elsewhere, so no P2 in its report and no folder. */
const goodAbsent = (event: string, head: string, others: readonly string[]): Given => ({
  ...goodDelivery(event, head, "", others),
  folder: null,
  report: reportOf(others, false),
});

type Refused = readonly (typeof reasons)[number][];

const reasons = [
  "event",
  "discovery",
  "stray",
  "missing",
  "extra",
  "unreadable",
  "digest",
  "source",
  "requested",
  "stage",
  "exports",
  "result",
] as const;

/** One way to break a good delivery, and the reasons the check may give for it. */
type Case = readonly [name: string, reasons: Refused, mutate: (given: Given) => void];

const results = (given: Given): Plain[] => given.report["testResults"];

const p2 = (given: Given): Plain => results(given).find((entry) => entry["name"].endsWith(PACKAGE))!;

/** Writes a changed receipt into the folder, as P2 would have written it. */
const rewrite = (given: Given, change: (receipt: Plain) => void) => {
  change(given.receipt);
  given.folder = { ...given.folder, "receipt.json": text(JSON.stringify(given.receipt)) };
};

const files = (given: Given): Record<string, Uint8Array> => given.folder!;

/** What refuses a leg whatever it holds: the run's ref and event, P2's listing and a report that failed. */
const everyLeg = (token: string): Case[] => [
  ...[
    "refs/heads/other",
    `refs/heads/${token}`,
    "refs/heads/main2",
    "refs/pull/1/merge",
    "refs/tags/main",
    "main",
    "",
  ].map((ref): Case => [`the ref is ${ref || "empty"}`, ["event"], (given) => void (given.ref = ref)]),
  ["the ref is missing", ["event"], (given) => void (given.ref = undefined)],
  ...["pull_request", "merge_group", "pull_request_target", "", token].map((event): Case => [
    `the event is ${event || "empty"}`,
    ["event"],
    (given) => void (given.event = event),
  ]),
  ["the event is missing", ["event"], (given) => void (given.event = undefined)],
  ["P2 is not listed in next-integration", ["discovery"], (given) => void (given.listed = [])],
  [
    "another file is listed in its place",
    ["discovery"],
    (given) => void (given.listed = [`kalfa/config/src/${token}.integration.test.ts`]),
  ],
  [
    "P2 is listed with another file",
    ["discovery"],
    (given) => void (given.listed = [PACKAGE, `next/${token}.test.ts`]),
  ],
  ["P2 is listed twice", ["discovery"], (given) => void (given.listed = [PACKAGE, PACKAGE])],
  ["the report is not a report", ["result"], (given) => void (given.report = { success: true })],
  ["the report says it did not succeed", ["result"], (given) => void (given.report["success"] = false)],
  ["the report counts a failed test", ["result"], (given) => void (given.report["numFailedTests"] = 1)],
  ["the report counts a failed suite", ["result"], (given) => void (given.report["numFailedTestSuites"] = 1)],
];

/** What P2 and its folder get wrong on the leg that ran it. */
const keeperRefusals = (token: string): Case[] => [
  ["P2's folder is missing", ["missing"], (given) => void (given.folder = null)],
  ["the archive is missing", ["missing"], (given) => void delete files(given)[ARCHIVE]],
  ["the receipt is missing", ["missing"], (given) => void delete files(given)["receipt.json"]],
  ["the folder is empty", ["missing"], (given) => void (given.folder = {})],
  ["an extra file sits beside them", ["extra"], (given) => void (files(given)[`${token}.txt`] = text(token))],
  [
    "the archive has another name",
    ["missing"],
    (given) => {
      files(given)["kalfa-config-0.0.1.tgz"] = files(given)[ARCHIVE]!;
      delete files(given)[ARCHIVE];
    },
  ],
  ["the receipt is not JSON", ["unreadable"], (given) => void (files(given)["receipt.json"] = text(`{${token}`))],
  [
    "the archive bytes changed",
    ["digest"],
    (given) => void (files(given)[ARCHIVE] = text(`${new TextDecoder().decode(given.archive)}!`)),
  ],
  [
    "the receipt names another digest",
    ["digest"],
    (given) =>
      rewrite(given, (receipt) => void (receipt["sha256"] = hex(text(`${new TextDecoder().decode(given.archive)}?`)))),
  ],
  [
    "the receipt's source is not the commit checked out",
    ["source"],
    (given) => rewrite(given, (receipt) => void (receipt["source"] = other(given.head))),
  ],
  [
    "the receipt's requested head is not the run's commit",
    ["requested"],
    (given) => rewrite(given, (receipt) => void (receipt["requested"] = other(given.head))),
  ],
  [
    "source and requested are both another commit",
    ["source"],
    (given) =>
      rewrite(given, (receipt) => {
        receipt["source"] = other(given.head);
        receipt["requested"] = other(given.head);
      }),
  ],
  ...STAGES.flatMap((stage): Case[] => [
    [
      `the ${stage} stage failed`,
      ["stage", "unreadable"],
      (given) => rewrite(given, (receipt) => void (receipt["stages"][stage] = "failed")),
    ],
    [
      `the ${stage} stage is not recorded`,
      ["stage", "unreadable"],
      (given) => rewrite(given, (receipt) => void delete receipt["stages"][stage]),
    ],
  ]),
  [
    "a stage no one asked for is recorded",
    ["stage", "unreadable"],
    (given) => rewrite(given, (receipt) => void (receipt["stages"]["extra"] = "passed")),
  ],
  [
    "a refusal no one asked for is recorded",
    ["stage", "unreadable"],
    (given) => rewrite(given, (receipt) => void (receipt["negatives"]["extra"] = "refused")),
  ],
  ...REFUSALS.flatMap((name): Case[] => [
    [
      `the ${name} refusal did not happen`,
      ["stage", "unreadable"],
      (given) => rewrite(given, (receipt) => void (receipt["negatives"][name] = "accepted")),
    ],
    [
      `the ${name} refusal is not recorded`,
      ["stage", "unreadable"],
      (given) => rewrite(given, (receipt) => void delete receipt["negatives"][name]),
    ],
  ]),
  ...[".", "./App", "./Load", "./package.json"].map((key): Case => [
    `the export ${key} is gone`,
    ["exports", "unreadable"],
    (given) => rewrite(given, (receipt) => void delete receipt["exports"][key]),
  ]),
  [
    "an export the package does not publish is listed",
    ["exports", "unreadable"],
    (given) =>
      rewrite(
        given,
        (receipt) => void (receipt["exports"]["./Extra"] = { types: "./dist/Extra.d.ts", default: "./dist/Extra.js" }),
      ),
  ],
  [
    "P2 is not in the leg's report, though the folder is there",
    ["stray"],
    (given) => void (given.report["testResults"] = results(given).filter((entry) => !entry["name"].endsWith(PACKAGE))),
  ],
  ["P2 is in the report twice", ["result"], (given) => void results(given).push(structuredClone(p2(given)))],
  ...["failed", "skipped", "pending", "todo"].flatMap((status): Case[] => [
    [`P2's file result is ${status}`, ["result"], (given) => void (p2(given)["status"] = status)],
    [
      `one of P2's assertions is ${status}`,
      ["result"],
      (given) => void (p2(given)["assertionResults"][1]["status"] = status),
    ],
  ]),
  ["P2 ran no assertion", ["result"], (given) => void (p2(given)["assertionResults"] = [])],
];

/** What a leg that did not run P2 gets wrong. */
const absentRefusals = (token: string): Case[] => [
  [
    "a folder with the archive and receipt is there",
    ["stray"],
    (given) => void (given.folder = { [ARCHIVE]: text(token), "receipt.json": text("{}") }),
  ],
  ["an empty folder is there", ["stray"], (given) => void (given.folder = {})],
  ["a stray file is there", ["stray"], (given) => void (given.folder = { [`${token}.txt`]: text(token) })],
  [
    "P2 is in the report twice, with no folder",
    ["result"],
    (given) =>
      void (given.report["testResults"] = [
        ...results(given),
        ...Array.from({ length: 2 }, () => ({
          name: `/work/${PACKAGE}`,
          status: "passed",
          assertionResults: [{ status: "passed" }],
        })),
      ]),
  ],
  [
    "P2 failed in the report, with no folder",
    ["result"],
    (given) =>
      void (given.report["testResults"] = [
        ...results(given),
        { name: `/work/${PACKAGE}`, status: "failed", assertionResults: [{ status: "failed" }] },
      ]),
  ],
  [
    "P2 was skipped in the report, with no folder",
    ["result"],
    (given) =>
      void (given.report["testResults"] = [
        ...results(given),
        { name: `/work/${PACKAGE}`, status: "skipped", assertionResults: [{ status: "skipped" }] },
      ]),
  ],
];

const input = (given: Given) => ({
  ref: given.ref,
  event: given.event,
  head: given.head,
  listed: given.listed,
  folder: given.folder,
  report: given.report,
});

// Plants, each run once on receipt.ts and restored: accept a pull request or queue event (red), a branch
// ref (red), P2 missing from the listing (red); keep with a folder on a leg whose report has no P2, or
// keep with P2 in the report and no folder (red); a digest mismatch, `source` or `requested` other than the
// run's commit, a failed stage, a missing refusal, a skipped or duplicated P2 (each red); say `absent`
// for a leg with a folder, or without checking the listing (red).
it.prop(
  "D2 the receipt check keeps only on main's ref and a push, schedule or hand-start event, with P2 listed alone and passed once and a folder of exactly the archive and receipt whose digest and both commits agree; says absent only when the report holds no P2 and no folder is there; every other input is refused for a named reason",
  {
    head: sha,
    content: Schema.String,
    token: word,
    others: Schema.Array(word).check(Schema.isMaxLength(3)),
    event: Schema.Literals(KEEPING),
  },
  ({ head, content, token, others, event }) => {
    // Kept on every event of the full run, with `source` and `requested` both the run's commit.
    for (const each of KEEPING) {
      const good = goodDelivery(each, head, content, others);

      expect(checkDelivery(input(good))).toEqual({ _tag: "kept", sha256: hex(good.archive), source: head });

      expect(checkDelivery(input(goodAbsent(each, head, others)))).toEqual({ _tag: "absent" });
    }

    // The one thing wrong in each refused delivery is the only difference from the kept (or absent) one.
    const refuse = (good: Given, cases: readonly Case[]) => {
      for (const [name, allowed, mutate] of cases) {
        const given = structuredClone(good);

        mutate(given);

        const verdict = checkDelivery(input(given));

        expect(verdict._tag, name).toBe("refused");
        expect(allowed, name).toContain(verdict._tag === "refused" ? verdict.reason : undefined);
      }
    };

    refuse(goodDelivery(event, head, content, others), [...everyLeg(token), ...keeperRefusals(token)]);

    refuse(goodAbsent(event, head, others), [...everyLeg(token), ...absentRefusals(token)]);
  },
  options,
);

// The same check as the step runs it: `node receipt.ts` reads RUNNER_TEMP's folder and report,
// lists P2 through Vitest (the stand-in above) and reads the runner's own ref, event and commit. A decoy
// variable sits beside each, so a step that read a name a workflow could set would fail. Each run starts a
// process, so a handful of runs. Plants, each run once on receipt.ts and restored: read `process.env.HEAD`
// for the commit (red); read `process.env.EVENT` for the event (red); print kept=true for a leg with no
// folder (red).
// D2's receipt law took 22.9 s of CI's 60 s limit at 16 runs (each starts a process) over 8 legs it drew at random, so each leg is a law of its own with 2 runs: 16 in all, and every
// leg always checked.
const LEGS = ["keeper", "absent", "digest", "extra", "stray", "event", "ref", "discovery"] as const;

for (const leg of LEGS) {
  it.prop(
    "D2 the receipt step, run as a leg runs it, exits 0 and prints kept=true with the digest for the keeping leg, exits 0 and prints kept=false for another leg, and exits 1 printing no kept for any refusal" +
      ` (${leg})`,
    {
      head: sha,
      content: Schema.String,
      event: Schema.Literals(KEEPING),
      others: Schema.Array(word).check(Schema.isMaxLength(2)),
    },
    ({ head, content, event, others }) => {
      const given =
        leg === "absent" || leg === "stray"
          ? goodAbsent(event, head, others)
          : goodDelivery(event, head, content, others);

      const temp = mkdtempSync(join(tmpdir(), "receipt-"));

      const folder = join(temp, "kalfa-config-package");

      if (given.folder !== null || leg === "stray") {
        mkdirSync(folder);
      }

      if (given.folder !== null) {
        writeFileSync(join(folder, ARCHIVE), leg === "digest" ? text(`${content}!`) : given.archive);
        writeFileSync(join(folder, "receipt.json"), JSON.stringify(given.receipt));
      }

      if (leg === "extra" || leg === "stray") {
        writeFileSync(join(folder, "other.txt"), "x");
      }

      writeFileSync(join(temp, "results.json"), JSON.stringify(given.report));

      writeFileSync(
        join(temp, "model.json"),
        JSON.stringify({
          root: ROOT,
          universe: { "next-integration": leg === "discovery" ? [INTEGRATION_READER] : [PACKAGE, INTEGRATION_READER] },
          reach: [],
        }),
      );

      const out = join(temp, "out");

      const done = spawnSync(process.execPath, [fileURLToPath(new URL("./receipt.ts", import.meta.url))], {
        encoding: "utf8",
        env: {
          PATH: `${join(home, "bin")}:${process.env["PATH"]}`,
          HOME: temp,
          RUNNER_TEMP: temp,
          GITHUB_REF: leg === "ref" ? "refs/heads/other" : MAIN,
          GITHUB_EVENT_NAME: leg === "event" ? "pull_request" : event,
          GITHUB_SHA: head,
          GITHUB_OUTPUT: out,
          STAND_IN_MODEL: join(temp, "model.json"),
          // Names a workflow could set: the step reads the runner's own and none of these.
          EVENT: "pull_request",
          HEAD: other(head),
          REQUESTED: other(head),
        },
      });

      const printed = existsSync(out) ? readFileSync(out, "utf8").split("\n").filter(Boolean) : [];

      const kept = leg === "keeper";

      const passed = kept || leg === "absent";

      expect(done.status, done.stderr).toBe(passed ? 0 : 1);

      // The digest is printed for a kept delivery and for no other; the output says kept or not kept, and
      // a refusal prints none.
      expect(done.stdout.includes(hex(given.archive))).toBe(kept);
      expect(printed).toEqual(kept ? ["kept=true"] : leg === "absent" ? ["kept=false"] : []);
    },
    { arbitrary: { seed: 119120, runs: 2, size: 100 } },
  );
}

// D2's stage list is a second copy of what P2 writes. On 2026-11-23 P2 gained `edit` and 2026-11-24 `config`, the
// receipt check still asked for seven stages, and every full run on main failed its package receipt step with
// "refused: stage" while all its tests passed (issue 2007). This law reads P2's own source, the four stages it
// writes itself and the ones its consumer script must report, so the next stage added to P2 turns a plain tooling test
// red, with the stage named in its failure. Plants, each run once on this law and restored: add a stage to P2's consumer schema only (red);
// drop `edit` from the check's list only (red).
it("scenario: D2 the stages the receipt check asks for are exactly the stages P2 records, read from P2's own source", () => {
  const source = readFileSync(join(ROOT, PACKAGE), "utf8");

  const own = /stages: \{ ([^}]*) \}/.exec(source)?.[1] ?? "";

  const reported = /const runtime = [\s\S]*?Schema\.Struct\(\{([\s\S]*?)\}\),\s*\),\s*\)\(/.exec(source)?.[1] ?? "";

  const recorded = [
    ...own.matchAll(/(\w+): "passed"/g),
    ...reported.matchAll(/(\w+): Schema\.Literal\("passed"\)/g),
  ].map((found) => found[1]);

  // Both readings found something, and the spread of the consumer's stages sits where the check expects it.
  expect(own, "P2 writes its receipt's stages on one line").toContain("...runtime");
  expect(recorded.length, "P2's stages were read").toBeGreaterThan(4);
  expect([...recorded].sort()).toEqual([...STAGES].sort());
});
