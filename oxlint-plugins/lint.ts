// `pnpm lint`'s first step: oxlint, with one difference. Oxlint has two levels, warn and error, and
// this repo needs a third: printed, and never failing. So oxlint reports everything as JSON here,
// and this prints all of it and fails on all of it but advice. Advice is a fire of the five old
// advice rules or the docs rule that a dirty folder's warn override grades a warning (advice.ts,
// a lint rule blocks wherever its code is clean): each of the six blocks in every folder at zero.
//
// Why one run and not two: an `oxlint-disable` that names a rule turned off counts as unused. A
// second run for the advice rules would turn their own disable comments into failures of the first.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { Array as Arr, pipe, Result } from "effect";
import { advises, stale, warnLines } from "./advice.ts";
import { audit, baseConfig } from "./anti-slop.ts";
import { configText } from "./config.ts";
import { checkConfigs, OXLINT, printFlat } from "./configs.ts";
import { checkTracked } from "./gitignore.mjs";
import { type Finding, fingerprint, LEDGERS, outside, settle } from "./ledger.ts";
import { load, scriptReads } from "./script-reads.mjs";
import { printed as hitLine, textOnly, trackedText } from "./tracked-text.ts";

interface Diagnostic {
  readonly code?: string;
  readonly message: string;
  readonly severity?: string;
  readonly help?: string;
  readonly filename?: string;
  readonly labels?: readonly { readonly span: { readonly line: number; readonly column: number } }[];
}

const ROOT = join(import.meta.dirname, "..");

// A run with no path is over the whole repo, as `pnpm lint` and `pnpm format` make it. Only it sees
// every finding, so only it prunes a ledger, and only it runs the check below.
const whole = Arr.every(process.argv.slice(2), (arg) => arg.startsWith("-"));

// What a lead-script test reads is derived for Vitest (script-reads.mjs). This fails on what the
// derivation cannot see, and on a test that declares by hand what is derived. It reads the whole
// scripts tree whatever the paths given, so a run on a folder or a file leaves it to the whole run:
// it took most of a one-file run's second, and a test that starts 32 of those timed out in CI.
if (whole) {
  const { tree, exists, prose } = load(ROOT);
  const { raw, unreached } = scriptReads(tree, exists, prose);

  for (const row of raw) {
    console.error(
      `${row.test}: delete the bare import of ${row.path}?raw. A script's reads are derived; one it reads through a built path is named in that script, in a comment`,
    );
  }

  for (const path of unreached) {
    console.error(
      `${path}: no test reaches it and its SKILL.md names no such tool. Name it in the script that reads it, give it a test, or delete it`,
    );
  }

  if (raw.length > 0 || unreached.length > 0) {
    process.exit(1);
  }
}

// A `.gitignore` hides a file from oxlint and oxfmt, and neither can be told to stop without also
// walking into `node_modules`. Git keeps a tracked file tracked under a new `.gitignore`, so one line
// in one could take a whole folder out of the checks. Only `.gitignore` files count here, not this
// machine's own ignore list.
const hidden = checkTracked();

if (!hidden.ok) {
  console.error(
    `Git failed or a .gitignore hides tracked files from the lint and format checks: ${pipe(
      hidden.files,
      Arr.map((file: string) => JSON.stringify(file)),
      Arr.join(", "),
    )}`,
  );
  process.exit(2);
}

// The root's config and each package's own (decision 0098), as one flat config (config.ts) that gives each file the
// rules the config nearest to it gives it, and that config alone, on purpose. On its own, oxlint obeys a config in
// any folder and a `.eslintignore` where it runs, and either could take a folder out of the checks. The flat config
// is written beside the root's for this run, since oxlint reads a config's globs and ignore patterns from its folder,
// and removed when the run ends. The configs' own `ignorePatterns` still apply, and those are read in review. A
// config that is not the root's or a package's built on the shared base blocks the run (configs.ts): oxlint alone
// and an editor would still obey it.
const FLAT = join(ROOT, `.oxlint-flat-${process.pid}.json`);

writeFileSync(FLAT, configText(ROOT));

process.on("exit", () => rmSync(FLAT, { force: true }));

const misconfigured = checkConfigs(ROOT, whole);

/**
 * A package's own `lint` task, started in a package folder of this repo, runs oxlint from the repo's top, with each
 * path given from there: a rule's options keyed by a file's path from the top (an `allow` of `fabrika/inner-cause`)
 * then read the same as in the whole run. Any other start (the top itself, or a law's stand-in tree, which holds no
 * package.json of its own at its top) runs where it was started, as before.
 */
const inside =
  process.cwd() !== ROOT &&
  !relative(ROOT, process.cwd()).startsWith("..") &&
  existsSync(join(process.cwd(), "package.json"));

const at = inside ? ROOT : process.cwd();

/** What oxlint said, or `null` when it did not finish and report: that must never read as clean. */
const lint = (args: readonly string[]): readonly Diagnostic[] | null => {
  const ran = spawnSync(
    join(ROOT, "node_modules", ".bin", "oxlint"),
    [
      `--config=${FLAT}`,
      "--disable-nested-config",
      ...OXLINT,
      ...Arr.map(args, (arg) =>
        arg.startsWith("-") || !inside ? arg : relative(at, resolve(process.cwd(), arg)) || ".",
      ),
    ],
    { cwd: at, encoding: "utf8", maxBuffer: 2 ** 30 },
  );

  const read = Result.getOrNull(
    Result.try((): readonly Diagnostic[] | null => {
      const report: {
        readonly diagnostics?: readonly Diagnostic[];
        readonly number_of_files?: number;
      } = JSON.parse(ran.stdout);

      return report.diagnostics !== undefined && report.number_of_files !== 0 ? report.diagnostics : null;
    }),
  );

  if (read !== null) {
    return read;
  }

  console.error(`oxlint did not finish: status ${ran.status}\n${ran.stdout}\n${ran.stderr}`);

  return null;
};

// Oxlint's fix report keeps positions from before its edits. Read fresh diagnostics against the
// rewritten files before fingerprinting lines or pruning entries. A plain lint run still runs once.
const FIXES = new Set(["--fix", "--fix-suggestions", "--fix-dangerously"]);

const args = process.argv.slice(2);

// The paths a run names, from the top of the repo.
const named = Arr.map(
  Arr.filter(args, (arg) => !arg.startsWith("-")),
  (arg) => relative(ROOT, resolve(process.cwd(), arg)),
);

// A run on files oxlint does not read (Markdown, JSON, a fixture) is the text pass's alone: oxlint would find no file
// to lint and fail before the pass ran.
const fixed = !whole && textOnly(ROOT, named) ? [] : lint(args);

const diagnostics =
  fixed === null || !Arr.some(args, (arg) => FIXES.has(arg)) ? fixed : lint(Arr.filter(args, (arg) => !FIXES.has(arg)));

if (diagnostics === null) {
  process.exit(2);
}

const where = ({ filename, labels }: Diagnostic) => {
  const at = labels?.[0]?.span;

  return at === undefined ? (filename ?? "") : `${filename}:${at.line}:${at.column}`;
};

// What a folder broke the day a rule joined it, which only shrinks (ledger.ts).
const ledgers = Arr.map(LEDGERS, (ledger) => {
  const path = join(ROOT, ledger.file);

  const read: { readonly entries: readonly Finding[] } = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : { entries: [] };

  return { ...ledger, path, entries: read.entries, refused: outside(read.entries, ledger.root) };
});

for (const { file, root, refused } of ledgers) {
  for (const entry of refused) {
    console.error(`${file}: ${entry.file} is outside ${root}, the one folder this ledger holds`);
  }
}

const lines = new Map<string, readonly string[]>();

/** A finding as the ledger keys it: its file from the repo's top, its rule and its line of code. */
const finding = (d: Diagnostic): Finding => {
  const file = relative(ROOT, resolve(at, d.filename ?? ""));

  if (!lines.has(file)) {
    lines.set(file, existsSync(join(ROOT, file)) ? readFileSync(join(ROOT, file), "utf8").split("\n") : []);
  }

  const line = d.labels?.[0]?.span.line;

  return {
    file,
    rule: d.code ?? "",
    code: fingerprint(line === undefined ? "" : (lines.get(file)?.[line - 1] ?? "")),
  };
};

const found = Arr.filter(diagnostics, (d) => !advises(d));

const findings = Arr.map(found, finding);

// Each ledger settles what the one before left blocking. A file sits in at most one ledger's folder,
// so the order changes nothing.
let open: readonly Finding[] = findings;

const settled = Arr.map(ledgers, (ledger) => {
  const result = settle(ledger.entries, open, ledger.root);
  open = result.blocks;

  return { ...ledger, ...result };
});

const waived = new Set(Arr.flatMap(settled, (ledger) => ledger.waived));

const blocks = Arr.filter(found, (_, i) => {
  const at = findings[i];

  return at === undefined || !waived.has(at);
});

const advised = Arr.filter(diagnostics, (d) => advises(d));

// The hint oxlint keeps apart from the message, such as the JSON.parse rule's Schema hint.
const text = (d: Diagnostic) => (d.help === undefined ? d.message : `${d.message} ${d.help}`);

for (const d of advised) {
  console.log(`${where(d)} ${d.code ?? ""} advice, this folder is not at zero yet: ${text(d)}`);
}

for (const d of blocks) {
  console.log(`${where(d)} ${d.code ?? ""} ${text(d)}`);
}

// Decision 0097's two text rules reach the tracked files oxlint does not parse (Markdown, JSON, fixtures, patches)
// through tracked-text.ts, with the same matchers and allow lists. A whole run reads every tracked file and names
// each stale allow entry; a run on paths reads the files under them.
const tracked = trackedText(ROOT, named);

if (Result.isFailure(tracked)) {
  console.error(`tracked-text: ${tracked.failure}`);
  process.exit(2);
}

for (const hit of tracked.success.hits) {
  console.log(hitLine(hit));
}

for (const line of tracked.success.stale) {
  console.error(line);
}

// Only a whole run sees every fire, so only it says which warn lines have no fire left (a lint rule blocks wherever its code is clean). The
// lines come from oxlint's own reading of the flat config, comments and overrides resolved.
const printed = whole ? printFlat(ROOT) : undefined;

if (printed !== undefined && printed.status !== 0) {
  console.error(`oxlint --print-config failed: status ${printed.status}\n${printed.stderr}`);
  process.exit(2);
}

const stuck =
  printed === undefined
    ? []
    : stale(
        warnLines(JSON.parse(printed.stdout)),
        Arr.map(advised, (d) => ({ ...d, filename: relative(ROOT, resolve(at, d.filename ?? "")) })),
      );

for (const { _tag, line } of stuck) {
  console.error(
    _tag === "zero"
      ? `.oxlintrc.json: ${line.rule} has no fire left in ${line.glob}: delete it from the rule's warn override, so it blocks there (a lint rule blocks wherever its code is clean)`
      : `.oxlintrc.json: ${line.rule}'s warn line ${line.glob} names a file; a warn line names a folder (a lint rule blocks wherever its code is clean)`,
  );
}

// The anti-slop plugin, taken as it ships (we use the anti-slop plugin as it ships, never our own copy of its rules). Only a whole run says whether vendor/anti-slop/ is
// still the pinned commit's code, and only it sees every folder, so only it runs the zero lock: a
// folder with no hit of a taken rule left comes off that rule's exclude list, and a list never names
// a folder its list at the merge base with origin/main does not (anti-slop.ts).
// The lock reads each config's blocks as it writes them (config.ts, `writtenText`).
const vendored = printed === undefined ? [] : audit(ROOT, printFlat(ROOT, false).stdout, baseConfig(ROOT));

for (const line of misconfigured) {
  console.error(line);
}

for (const line of vendored) {
  console.error(line);
}

// Only a whole run prunes. A run on a folder or a file leaves each ledger as it is.
for (const { file, path, entries, kept } of settled) {
  const pruned = entries.length - kept.length;

  if (whole && pruned > 0) {
    writeFileSync(path, `${JSON.stringify({ entries: kept }, null, "\t")}\n`);
    console.log(`${file}: pruned ${pruned} fixed entries; commit the file`);
  }
}

console.log(
  `oxlint: ${blocks.length} blocking, ${advised.length} advice, ${pipe(
    settled,
    Arr.map(({ file, waived }) => `${waived.length} in ${file}`),
    Arr.join(", "),
  )}`,
);

const clean =
  blocks.length === 0 &&
  tracked.success.hits.length === 0 &&
  tracked.success.stale.length === 0 &&
  stuck.length === 0 &&
  vendored.length === 0 &&
  misconfigured.length === 0 &&
  Arr.every(ledgers, ({ refused }) => refused.length === 0);

process.exitCode = clean ? 0 : 1;
