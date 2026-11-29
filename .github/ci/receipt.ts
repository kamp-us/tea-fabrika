// Today's CI, both versions. The kalfa-config package's tested archive (T1076). P2, the package's own integration law,
// builds, packs and installs the archive; main's full run keeps it, and this receipt check, run on each numbered leg of
// that run (scheduled.yaml's `package receipt` step), judges what the leg left: `kept`, `absent` (P2 ran on another
// leg) or `refused`, with the reason. It came out of related.ts when monorepo M8 deleted the merge line's custom
// selection, since it selects nothing: it judges a delivery.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Match, Result, Schema } from "effect";
import { list } from "./list.ts";

const KALFA = "kalfa/config";

const PACKAGE = `${KALFA}/src/Package.integration.test.ts`;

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
];

/**
 * The stages P2 records in its receipt: every one the installed archive passes, and no other. P2 adds one
 * when the package gains a proof (`edit`, `config`), so the law "the stages P2 writes are these" in
 * `receipt.test.ts` reads P2's own source and fails the tooling tests (main's full run) the day the two differ.
 */
export const STAGES = ["build", "pack", "install", "runtime", "imports", "private", "edit", "config", "types"];

const REFUSALS = ["source", "parser", "declarations", "workspace"];

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const sameKeys = (found: readonly string[], expected: readonly string[]) =>
  found.length === expected.length && expected.every((key) => found.includes(key));

const Receipt = Schema.Struct({
  source: Schema.String,
  requested: Schema.String,
  archive: Schema.Literal(ARCHIVE),
  sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  versions: Schema.Struct({
    node: Schema.String,
    pnpm: Schema.String,
    npm: Schema.String,
    compiler: Schema.String,
  }),
  exports: Schema.Record(Schema.String, Schema.Unknown),
  stages: Schema.Record(Schema.String, Schema.String),
  negatives: Schema.Record(Schema.String, Schema.String),
});

// A Vitest JSON report, as much of it as the two checks read.
const Suite = Schema.Struct({
  name: Schema.String,
  status: Schema.String,
  message: Schema.optionalKey(Schema.String),
  assertionResults: Schema.Array(
    Schema.Struct({
      status: Schema.String,
      failureMessages: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
});

const Report = Schema.Struct({
  success: Schema.Boolean,
  numFailedTests: Schema.Finite,
  numFailedTestSuites: Schema.Finite,
  testResults: Schema.Array(Suite),
});

const decodeReport = Schema.decodeUnknownResult(Report);

const decodeReceipt = Schema.decodeUnknownResult(Schema.fromJsonString(Receipt));

/** The suites of a report that ran this file, by the end of their path. */
const suitesOf = (report: typeof Report.Type, file: string) =>
  report.testResults.filter((suite) => suite.name.replaceAll("\\", "/").endsWith(`/${file}`) || suite.name === file);

/** Passed, with at least one assertion and none skipped, todo, pending or failed. */
const passedClean = (suite: typeof Suite.Type | undefined): boolean =>
  suite !== undefined &&
  suite.status === "passed" &&
  suite.assertionResults.length > 0 &&
  suite.assertionResults.every((assertion) => assertion.status === "passed");

export type Delivery =
  | { readonly _tag: "kept"; readonly sha256: string; readonly source: string }
  | { readonly _tag: "absent" }
  | {
      readonly _tag: "refused";
      readonly reason:
        | "event"
        | "discovery"
        | "stray"
        | "missing"
        | "extra"
        | "unreadable"
        | "digest"
        | "source"
        | "requested"
        | "stage"
        | "exports"
        | "result";
    };

const refused = (reason: Extract<Delivery, { _tag: "refused" }>["reason"]): Delivery => ({ _tag: "refused", reason });

/** The refs and events whose run is main's full run: a push, the hourly catch-up or a hand start on main. */
const KEEPS_ON = ["push", "schedule", "workflow_dispatch"];

/**
 * What the receipt step of one numbered leg of main's full run keeps, judged by that leg's own report.
 * `kept`: P2 ran here, passed once and unskipped, and the delivery folder holds exactly the archive and
 * its receipt, whose digest, tested commit, requested head (both the run's commit), stages, refusals and
 * export keys agree. `absent`: P2 ran on another leg, so this report holds no P2 and no folder is lying
 * about. Anything else is refused, with the reason. The receipt's strings are written whatever happened;
 * only P2's own passing result proves its four refusals and the restored positive.
 */
export const checkDelivery = (input: {
  /** `GITHUB_REF`, which the runner sets on every step. */
  readonly ref: string | undefined;
  /** `GITHUB_EVENT_NAME`. */
  readonly event: string | undefined;
  /** `GITHUB_SHA`, the commit the leg checked out. */
  readonly head: string;
  /** What `vitest list --project next-integration <P2>` named. */
  readonly listed: readonly string[];
  /** The delivery folder's files, or null when there is no folder. */
  readonly folder: Readonly<Record<string, Uint8Array>> | null;
  /** The leg's own Vitest report. */
  readonly report: unknown;
}): Delivery => {
  if (input.ref !== "refs/heads/main" || input.event === undefined || !KEEPS_ON.includes(input.event)) {
    return refused("event");
  }

  // Every leg proves P2 is a next-integration file: one leg cannot see the others, so a dropped or
  // renamed P2 turns every numbered leg red, not silently nothing.
  if (input.listed.length !== 1 || input.listed[0] !== PACKAGE) {
    return refused("discovery");
  }

  const report = decodeReport(input.report);

  if (
    Result.isFailure(report) ||
    !report.success.success ||
    report.success.numFailedTests !== 0 ||
    report.success.numFailedTestSuites !== 0
  ) {
    return refused("result");
  }

  const mine = suitesOf(report.success, PACKAGE);

  if (mine.length > 1 || (mine.length === 1 && !passedClean(mine[0]))) {
    return refused("result");
  }

  if (mine.length === 0) {
    return input.folder === null ? { _tag: "absent" } : refused("stray");
  }

  if (input.folder === null) {
    return refused("missing");
  }

  const names = Object.keys(input.folder);
  const archive = input.folder[ARCHIVE];
  const written = input.folder["receipt.json"];

  if (archive === undefined || written === undefined) {
    return refused("missing");
  }

  if (names.length !== 2) {
    return refused("extra");
  }

  const decoded = decodeReceipt(new TextDecoder().decode(written));

  if (Result.isFailure(decoded)) {
    return refused("unreadable");
  }

  const receipt = decoded.success;

  if (receipt.sha256 !== sha256(archive)) {
    return refused("digest");
  }

  // On main the run's commit is the only head: what P2 tested and what it was asked for are one.
  if (receipt.source !== input.head) {
    return refused("source");
  }

  if (receipt.requested !== input.head) {
    return refused("requested");
  }

  if (
    !sameKeys(Object.keys(receipt.stages), STAGES) ||
    !STAGES.every((stage) => receipt.stages[stage] === "passed") ||
    !sameKeys(Object.keys(receipt.negatives), REFUSALS) ||
    !REFUSALS.every((name) => receipt.negatives[name] === "refused")
  ) {
    return refused("stage");
  }

  if (!sameKeys(Object.keys(receipt.exports), [".", ...SUBPATHS.map((name) => `./${name}`), "./package.json"])) {
    return refused("exports");
  }

  return { _tag: "kept", sha256: receipt.sha256, source: receipt.source };
};

const readJson = (text: string): unknown => {
  const decoded = Schema.decodeUnknownResult(Schema.fromJsonString(Schema.Unknown))(text);

  return Result.isSuccess(decoded) ? decoded.success : null;
};

// Under Vitest `import.meta.main` is false, so a test that imports this file never lists or writes.
if (import.meta.main) {
  const root = fileURLToPath(new URL("../../", import.meta.url));

  const directory = process.env["RUNNER_TEMP"];

  if (!directory) {
    throw new Error("receipt: the receipt check requires RUNNER_TEMP");
  }

  const folder = join(directory, "kalfa-config-package");

  // A name that is not a file reads as empty, so a folder named like the archive is a digest fault.
  const files = existsSync(folder)
    ? Object.fromEntries(
        readdirSync(folder, { withFileTypes: true }).map((entry) => [
          entry.name,
          entry.isFile() ? new Uint8Array(readFileSync(join(folder, entry.name))) : new Uint8Array(),
        ]),
      )
    : null;

  const results = join(directory, "results.json");

  const verdict = checkDelivery({
    ref: process.env["GITHUB_REF"],
    event: process.env["GITHUB_EVENT_NAME"],
    head: process.env["GITHUB_SHA"] ?? "",
    listed: list(root, ["--project", "next-integration", PACKAGE]),
    folder: files,
    report: existsSync(results) ? readJson(readFileSync(results, "utf8")) : null,
  });

  const keep = (kept: boolean) => {
    const output = process.env["GITHUB_OUTPUT"];

    if (output) {
      appendFileSync(output, `kept=${kept}\n`);
    }
  };

  Match.valueTags(verdict, {
    kept: (found) => {
      console.log(`receipt: kept ${ARCHIVE} sha256 ${found.sha256} from ${found.source}`);
      keep(true);
    },
    absent: () => {
      console.log("receipt: no package archive on this leg: P2 ran elsewhere, and no delivery folder is here");
      keep(false);
    },
    refused: (found) => {
      console.error(`receipt: the package delivery is refused: ${found.reason}`);
      process.exitCode = 1;
    },
  });
}
