// stepcommit.ts: commit and sign one pipeline step's work in one command. Today's lead tooling, run on our own laptop; it is not product.
//
//   node .agents/skills/step-commit/scripts/stepcommit.ts [--commit-only] [--empty] [--body-file <file>] <step> <ticket> <subject> <file>...
//
// --empty makes a commit with no files (name none), signed like any commit of its step. The lead step may, to open a slice's
// draft PR on a fresh branch. A tests, build or fix step may too, when its body holds Survivor: lines and nothing else: that
// is how it carries the answers to a guard check's survivors, never a code change made only to hold them. Each line's evidence
// names a plant:, rg: or law: proof (answer.ts's pattern says how). A 'Survivor-withdrawn: <file>:<line> <reason>' line takes an earlier row back. A tests commit that only carries those lines needs no plant record.
// A commit right after an empty one is refused: two empty links on one tree break the chain.
// --body-file puts the file's text in the commit body. A tests commit needs one with a plant line
// ("Plant: <law>: <what was broken>: <first red line>"; a fix commit needs it only when it names a
// *.test.ts or *.test-support.ts file), so a reviewer reads the plants in git log;
// a box's commit (STEPCOMMIT_BOX) is drive's, which holds the report, and needs none.
// <step> is tests, build, mutation, lead, or fix (a fix round: one agent writes the law and the
// fix, so it may hold exam paths and takes tests' and build's paths; it signs nothing).
// The unsigned route is for boxes; MAIN signs the saved run at fetch.
//
// A refusal is one line on stderr, `stepcommit: <reason>`, and an exit code the runbook sign-a-step-commit.md lists: 2 a call that
// is not well formed or a tool that did not run, 3 a build naming an exam path, 4 an index that is not empty or two empty commits in a row,
// 5 a lead link under no real ticket or one another branch's PR holds, 6 committed but not pushed, 7 no plant record, 8 a package that does
// not typecheck, 9 lint findings; any other refusal is 1. It leaves the index as it found it.
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Array as Arr, Cause, Console, Effect, FileSystem, Option, Path, Result, Schema, String as Str } from "effect";
import { Digest } from "effect/crypto";
import { notAnswers } from "../../mutation/scripts/answer.ts";
import { examHits, parseGlobs } from "./exam.ts";
import { dig, parseJson } from "./json.ts";
import { leadLink } from "./leadlink.ts";
import { attempt, blob, git, home, names, refuse, share, words } from "./run.ts";

const STEPS = ["tests", "build", "mutation", "lead", "fix"];

/** What was asked, read from the command line. */
type Asked = {
  readonly only: boolean;
  readonly empty: boolean;
  readonly bodyFile: string | null;
  readonly step: string;
  readonly ticket: string;
  readonly subject: string;
  readonly paths: ReadonlyArray<string>;
};

const asked = Effect.fn("stepcommit.asked")(function* (argv: ReadonlyArray<string>) {
  let args = argv;
  let only = false;
  let empty = false;
  let bodyFile: string | null = null;

  while (args[0] === "--commit-only" || args[0] === "--empty" || args[0] === "--body-file") {
    const flag = args[0];
    args = args.slice(1);

    if (flag === "--commit-only") {
      only = true;
    } else if (flag === "--empty") {
      empty = true;
    } else if (args.length > 0) {
      bodyFile = args[0] ?? null;
      args = args.slice(1);
    } else {
      return yield* refuse("--body-file needs a file", 2);
    }
  }

  if (args.length < (empty ? 3 : 4)) {
    return yield* refuse(`name step, ticket, subject${empty ? "" : " and named paths"}`, 2);
  }

  const [step = "", ticket = "", subject = "", ...paths] = args;

  if (empty && paths.length > 0) {
    return yield* refuse("--empty makes a commit with no files; name none", 2);
  }

  if (empty && !["lead", "tests", "build", "fix"].includes(step)) {
    return yield* refuse(
      `--empty is for the lead step (it opens a slice's pull request) and for a tests, build or fix commit of Survivor: lines; a ${step} commit holds its files`,
      2,
    );
  }

  if (!STEPS.includes(step)) {
    return yield* refuse(`unknown step ${step}`, 2);
  }

  return { only, empty, bodyFile, step, ticket, subject, paths } satisfies Asked;
});

/** The body file's text with its line ends as `\n`, trimmed; a refusal when the file cannot be read as text. */
const readBody = Effect.fn("stepcommit.readBody")(function* (bodyFile: string | null) {
  if (bodyFile === null) {
    return "";
  }

  const fs = yield* FileSystem.FileSystem;

  const bytes = yield* fs
    .readFile(bodyFile)
    .pipe(Effect.mapError((e) => refuse(`cannot read --body-file ${bodyFile}: ${e.message}`, 2)));

  const decoded = yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    catch: (e) =>
      refuse(`cannot read --body-file ${bodyFile}: ${e instanceof Error ? e.message : "not UTF-8 text"}`, 2),
  });

  return Str.trim(decoded.replace(/\r\n?/g, "\n"));
});

/** A test file or its support code. */
const TEST_FILE = /\.(?:test|test-support)\.ts$/;

/** A line of a tests commit's plant record. */
const PLANT = /^[ \t]*plant:[ \t]*\S/im;

const SOURCE = /\.(?:ts|tsx|mts|cts)$/;

const LINTABLE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** The refusals about the body: an empty commit's body holds Survivor: lines and nothing else, and a tests commit's holds its plants. */
const checkBody = Effect.fn("stepcommit.checkBody")(function* (a: Asked, body: string) {
  // An empty tests, build or fix commit exists only to carry Survivor: lines (the guard check reads them from commit bodies), so
  // its body is those lines and nothing else. Each line is read by the gate's own pattern (notAnswers in answer.ts, which survivors.ts reads too), so a line that
  // would answer nothing is refused here, before a commit the builder cannot take back.
  if (a.empty && a.step !== "lead") {
    const asking = `an empty ${a.step} commit carries Survivor: lines and nothing else: pass --body-file <file> holding one 'Survivor: <file>:<line> <reason> -- <evidence>' line per answer, its evidence naming a proof: 'plant: <command> => <result>', 'rg: <search> => <result>' or 'law: <id>' (or a 'Survivor-withdrawn: <file>:<line> <reason>' line to take an earlier row back)`;

    if (body === "") {
      return yield* refuse(asking, 2);
    }

    const [bad] = notAnswers(body);

    if (bad !== undefined) {
      return yield* refuse(
        `${asking}; this line answers or withdraws nothing (a Survivor: line needs a reason and evidence that names a plant:, rg: or law: proof; a Survivor-withdrawn: line needs a place and a reason): ${bad}`,
        2,
      );
    }
  }

  // The tests step's plant record lives only in its answer, which a reviewer never reads. A tests commit
  // (or a fix round that names a test file) carries it in the body: one "Plant: ..." line per new law (and, when the plan has a Generators
  // section, the reach table under it). A box's commit is drive's, and its report holds the record.
  // A fix round (one agent writes the law and the fix) owes it too, when a commit holds a test file.
  const owes = (a.step === "tests" && !a.empty) || (a.step === "fix" && Arr.some(a.paths, (p) => TEST_FILE.test(p)));

  if (owes && (process.env.STEPCOMMIT_BOX ?? "") === "" && !PLANT.test(body)) {
    return yield* refuse(
      "a tests commit needs its plant record in the body: pass --body-file <file> holding one line per new law, 'Plant: <law title>: <what you broke>: <the failure's first line>', and the reach table when the plan has a Generators section",
      7,
    );
  }
});

/** The index's names against `against` (the commit, when none is given). */
const stagedNames = (...against: ReadonlyArray<string>) =>
  Effect.map(git("diff", "--cached", "--name-only", "--no-renames", "-z", ...against), names);

/** Whether a path is a folder, and not a link to one. */
const isFolder = Effect.fn("stepcommit.isFolder")(function* (at: string) {
  const fs = yield* FileSystem.FileSystem;

  return Option.exists(yield* Effect.option(fs.lstat(at)), (info) => info.type === "Directory");
});

/** Whether a path is there at all, a link that points nowhere included. */
const lexists = Effect.fn("stepcommit.lexists")(function* (at: string) {
  const fs = yield* FileSystem.FileSystem;

  return Option.isSome(yield* Effect.option(fs.lstat(at)));
});

/** Whether a path is a file, or a link to one. */
const isFile = Effect.fn("stepcommit.isFile")(function* (at: string) {
  const fs = yield* FileSystem.FileSystem;

  return Option.exists(yield* Effect.option(fs.stat(at)), (info) => info.type === "File");
});

/** The cleaned path of each named file, or a refusal when one is a folder, a flag or outside the checkout. */
const namedPaths = Effect.fn("stepcommit.namedPaths")(function* (root: string, paths: ReadonlyArray<string>) {
  const path = yield* Path.Path;
  const named: Array<string> = [];

  for (const p of paths) {
    const n = path.normalize(p).replace(/(.)\/$/, "$1");
    // A link is one file to git, even when it points at a folder: a skill's .claude/skills/<name>.
    const folder = yield* isFolder(path.join(root, n));

    if (
      p.startsWith("-") ||
      n === "." ||
      n === ".." ||
      n.startsWith("../") ||
      path.isAbsolute(p) ||
      folder ||
      p.endsWith("/")
    ) {
      return yield* refuse(`named file paths required, no folders: ${p}`);
    }

    // A folder whose files were all deleted is gone from disk; git still knows it as a folder.
    const cached = yield* git("ls-files", "--cached", "--", `${n}/`);
    const tree = yield* git("ls-tree", "-r", "--name-only", "HEAD", "--", `${n}/`);

    if (cached.out !== "" || tree.out !== "") {
      return yield* refuse(`named file paths required, no folders: ${p}`);
    }

    named.push(n);
  }

  return named;
});

/** The facts of a box file: each line with a `: ` in it, split at the first. */
const parseFacts = (body: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Arr.filterMap(Str.split(body, /\r\n|\r|\n/), (line) => {
      const at = line.indexOf(": ");

      return at < 0 ? Result.failVoid : Result.succeed([line.slice(0, at), line.slice(at + 2)] as const);
    }),
  );

const Owners = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

/** What a plan says of a box's work: who owns which path. `null` outside a box. */
type Box = {
  readonly facts: Readonly<Record<string, string>>;
  readonly owners: Readonly<Record<string, string>>;
} | null;

/** The box this runs in: STEPCOMMIT_BOX (drive's detached sign worktree), else the checkout's own folder. Only outside a box, a live box on the branch (its folder still there); never a stale file. */
const boxState = Effect.fn("stepcommit.boxState")(function* (
  root: string,
  branch: string,
  ticket: string,
  namedBox: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  // A box tree sits in BOXES/box (lead/scripts/quest.ts boxTree); a sign worktree, and an older tree, in BOXES.
  const parent = path.dirname(root);
  const boxes = process.env.BOXES ?? (path.basename(parent) === "box" ? path.dirname(parent) : parent);
  const own = path.join(boxes, "state", `${namedBox === "" ? path.basename(root) : namedBox}.box`);

  const read = (file: string) =>
    fs.readFileString(file).pipe(
      Effect.map(parseFacts),
      Effect.mapError(() => refuse(`not_owner: cannot read the facts of a box (${file})`)),
    );

  const known = yield* fs.exists(own).pipe(Effect.orElseSucceed(() => false));

  if (namedBox !== "" && !known) {
    return yield* refuse(`not_owner: no facts for box ${namedBox}`);
  }

  let state: Readonly<Record<string, string>> | null = null;

  if (known) {
    state = yield* read(own);

    if (namedBox === "" && state.branch !== branch) {
      return yield* refuse("not_owner: branch differs from box");
    }
  } else {
    const listed = yield* fs.readDirectory(path.join(boxes, "state")).pipe(Effect.orElseSucceed(() => []));

    for (const file of Arr.sort(Arr.filter(listed, Str.endsWith(".box")), Str.Order)) {
      const found = yield* read(path.join(boxes, "state", file));
      const stem = file.slice(0, -".box".length);

      if (found.branch !== branch) {
        continue;
      }

      const live = yield* Effect.all([isFolder(path.join(boxes, "box", stem)), isFolder(path.join(boxes, stem))], {
        concurrency: 1,
      });

      if (live.includes(true)) {
        state = found;
        break;
      }
    }
  }

  if (state === null) {
    return null satisfies Box;
  }

  if (state.ticket !== ticket) {
    return yield* refuse("not_owner: ticket differs from box");
  }

  const plan = state.plan;
  const sum = state["plan-sha256"];

  const saved = plan === undefined ? Option.none() : yield* Effect.option(fs.readFile(plan));

  if (plan === undefined || sum === undefined || Option.isNone(saved)) {
    return yield* refuse("not_owner: cannot read plan");
  }

  // The plan is its approval line, its checker line and its body: split at the first two newlines.
  const first = saved.value.indexOf(10);
  const second = first < 0 ? -1 : saved.value.indexOf(10, first + 1);

  if (second < 0 || (yield* digest.digestHex(Digest.sha256, saved.value.subarray(second + 1))) !== sum) {
    return yield* refuse("plan approval body hash mismatch");
  }

  const line = new TextDecoder().decode(saved.value.subarray(0, first));
  const word = "[^ \\t\\n\\r\\f\\v]";

  if (
    !new RegExp(`^Approved by the lead agent, builds ${word}(?:[^\\n]*${word})?; body ${sum.slice(0, 12)}$`).test(line)
  ) {
    return yield* refuse("plan approval line mismatch");
  }

  // plancheck.sh runs the exam command with `node`: this process's own is named, so a PATH without node still works.
  const checker = yield* attempt(
    "sh",
    [path.join(import.meta.dirname, "..", "..", "plan/scripts/plancheck.sh"), "--owners-json", plan],
    { env: { FABRIKA_NODE: process.execPath } },
  );

  const owners = Option.flatMap(
    Option.filter(checker, (ran) => ran.code === 0),
    (ran) => Schema.decodeOption(Owners)(ran.out),
  );

  if (Option.isNone(owners)) {
    return yield* refuse("not_owner: cannot read plan");
  }

  return { facts: state, owners: owners.value } satisfies Box;
});

/** The owner a plan gives a path. A row ending in / owns every path under it; a plain prefix (owned.ts, owned.tsx) does not. */
const ownerFor = (owners: Readonly<Record<string, string>>, p: string): string | null => {
  const direct = Object.hasOwn(owners, p) ? owners[p] : undefined;

  if (direct !== undefined) {
    return direct;
  }

  const under = Arr.filter(Object.keys(owners), (k) => k.endsWith("/") && p.startsWith(k));
  const longest = Arr.reduce(under, "", (best, k) => (k.length > best.length ? k : best));

  return longest === "" ? null : (owners[longest] ?? null);
};

/** The checks a path set passes before it is staged and again as it is staged: the exam and the plan's owners. */
const check = Effect.fn("stepcommit.check")(function* (a: Asked, box: Box, paths: ReadonlyArray<string>) {
  if (a.step === "build") {
    const fs = yield* FileSystem.FileSystem;
    const list = yield* Effect.option(fs.readFileString("exam-paths.json"));
    const globs = Option.flatMap(list, (listed) => Option.fromNullishOr(parseGlobs(listed)));

    if (Option.isNone(globs) || examHits(globs.value, paths).length > 0) {
      return yield* refuse("a build may not commit exam paths; answer send to tests", 3);
    }
  }

  if (box === null) {
    return;
  }

  // The exam is the test writer's, so a tests commit may hold an exam path the plan gives to no step. The list is the box
  // base's, never the checkout's, so a step cannot widen the exam to take a path.
  const unlisted = Arr.filter(paths, (p) => ownerFor(box.owners, p) === null);
  let exam: ReadonlyArray<string> = [];

  if ((a.step === "tests" || a.step === "fix") && unlisted.length > 0) {
    const listed = yield* git("show", `${box.facts.base ?? ""}:exam-paths.json`);
    const globs = listed.code === 0 ? parseGlobs(listed.out) : null;

    exam = globs === null ? [] : Arr.map(examHits(globs, unlisted), ([p]) => p);
  }

  // mutation takes tests' paths too; a fix round is tests and build in one agent.
  const mine = a.step === "mutation" ? ["mutation", "tests"] : a.step === "fix" ? ["tests", "build"] : [a.step];

  for (const p of paths) {
    const owner = ownerFor(box.owners, p);

    if (!(owner !== null && mine.includes(owner)) && !exam.includes(p)) {
      return yield* refuse(`not_owner: ${p}`);
    }
  }
});

/** The formatter's own check of the index's bytes: it refuses a file that is not formatted. */
const formatted = Effect.fn("stepcommit.formatted")(function* (root: string, staged: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Check the index's bytes, not the working tree: a clean filter can change them.
  const tmp = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "stepfmt-" }));
  const config = path.join(root, ".oxfmtrc.json");
  const configArgs: Array<string> = [];

  if (yield* fs.exists(config)) {
    const pinned = path.join(tmp, ".stepfmt-config.json");
    yield* fs.writeFile(pinned, yield* fs.readFile(config));
    configArgs.push("--config", pinned);
  }

  const files: Array<string> = [];

  for (const p of staged) {
    const bytes = yield* blob(p);

    if (bytes === null) {
      continue;
    }

    const target = path.join(tmp, p);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFile(target, bytes);
    files.push(target);
  }

  // Keep the pinned config beside the staged copy, so exclusions have the same relative
  // paths as the checkout. Nested config is still disabled.
  if (files.length === 0) {
    return;
  }

  const bin = path.join(root, "node_modules/.bin");

  const ran = yield* attempt(
    path.join(bin, "oxfmt"),
    ["--check", "--disable-nested-config", "--no-error-on-unmatched-pattern", ...configArgs, ...files],
    { cwd: tmp, env: { PATH: `${bin}:${process.env.PATH ?? ""}` } },
  );

  if (Option.isNone(ran)) {
    return yield* refuse("formatter_failed: installed formatter could not start", 2);
  }

  if (ran.value.code === 1) {
    return yield* refuse("not_formatted: staged files need formatting");
  }

  if (ran.value.code !== 0) {
    return yield* refuse(`formatter_failed: installed formatter exited ${ran.value.code}`, 2);
  }
}, Effect.scoped);

/**
 * CI's lint job runs oxlint with the repo's .oxlintrc.json, and a rule such as fabrika/law-shape can fail a commit that
 * passes format and typecheck, which costs a CI round. Run the repo's own per-path lint (oxlint-plugins/lint.ts, the
 * one `pnpm lint` and `pnpm format` run: it prints every finding, and fails on all of them but advice and the
 * ledgers' waivers) on the committed files only, never the whole repo. A path run takes about a second. It reads
 * the working tree, which for a named path is the staged file. STEPCOMMIT_LINTER names another command (a test's stub).
 */
const linted = Effect.fn("stepcommit.linted")(function* (root: string, staged: ReadonlyArray<string>) {
  const path = yield* Path.Path;

  const lintable = yield* Effect.filter(
    Arr.filter(staged, (p) => LINTABLE.test(p)),
    (p) => isFile(path.join(root, p)),
  );

  if (lintable.length === 0) {
    return;
  }

  const stub = words(process.env.STEPCOMMIT_LINTER);
  const [program = "", ...rest] = stub.length > 0 ? stub : ["node", path.join(root, "oxlint-plugins/lint.ts")];
  const ran = yield* attempt(program, [...rest, ...lintable], { cwd: root });

  if (Option.isNone(ran)) {
    return yield* refuse("lint_failed: the linter could not start", 2);
  }

  const said = ran.value.out + ran.value.err;

  // Every file named is one the config ignores (a fixtures/ folder, vendor/): oxlint finds nothing to read, and nothing is wrong.
  if (ran.value.code !== 0 && !said.includes("No files found to lint")) {
    yield* Console.error(Str.endsWith("\n")(said) ? said.slice(0, -1) : said);

    return yield* refuse(
      "lint_failed: the staged files have lint findings above; CI would fail them. Fix them, then commit again",
      9,
    );
  }
});

/**
 * CI's typecheck job runs `typecheck` in every workspace package (scripts/typecheck.ts CHECK); a commit
 * that passes lint and tests can still fail it. Run that same script, with CHECK's incremental flags,
 * in each package that owns a committed .ts file, so the package list stays the packages' own
 * `typecheck` scripts and there is no second copy. A box's commit (STEPCOMMIT_BOX) skips it: drive's
 * host part checks there. A tests commit skips it too: its laws name exports the build has not
 * written yet, so it is red on types by design, and the build's commit is the first that must pass.
 * No .ts file, or no package with a typecheck script above it: nothing runs.
 */
const typechecked = Effect.fn("stepcommit.typechecked")(function* (root: string, staged: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const owners: Array<string> = [];

  for (const p of staged) {
    if (!SOURCE.test(p) || !(yield* fs.exists(path.join(root, p)).pipe(Effect.orElseSucceed(() => false)))) {
      continue;
    }

    for (let d = path.dirname(p); d !== "."; d = path.dirname(d)) {
      const pkg = path.join(root, d, "package.json");

      if (!(yield* isFile(pkg))) {
        continue;
      }

      const json = Option.flatMap(parseJson(yield* fs.readFileString(pkg).pipe(Effect.orElseSucceed(() => ""))), (j) =>
        dig(j, "scripts"),
      );

      if (
        Option.exists(
          json,
          (scripts) =>
            Schema.is(Schema.Record(Schema.String, Schema.Unknown))(scripts) && Object.hasOwn(scripts, "typecheck"),
        )
      ) {
        if (!owners.includes(d)) {
          owners.push(d);
        }

        break;
      }
    }
  }

  for (const d of owners) {
    const ran = yield* attempt(
      "nice",
      [
        "-n",
        "15",
        "pnpm",
        "--dir",
        path.join(root, d),
        "run",
        "typecheck",
        "--incremental",
        "--tsBuildInfoFile",
        "node_modules/.cache/tsc/typecheck.tsbuildinfo",
      ],
      { env: { CI: "1" } },
    );

    if (Option.isNone(ran) || ran.value.code !== 0) {
      if (Option.isSome(ran)) {
        yield* Console.error(ran.value.out + ran.value.err);
      }

      return yield* refuse(`typecheck_failed: ${d} does not typecheck; CI would fail it. Fix the errors above`, 8);
    }
  }
});

/** The co-author: FABRIKA_COAUTHOR (`Name <email>`), or the global git config. A box's own git config is never read. */
const coauthor = Effect.fn("stepcommit.coauthor")(function* () {
  const given = process.env.FABRIKA_COAUTHOR ?? "";

  if (given !== "") {
    return given;
  }

  const name = Str.trim((yield* git("config", "--global", "user.name")).out);
  const email = Str.trim((yield* git("config", "--global", "user.email")).out);

  return `${name} <${email}>`;
});

/** The index after the step's paths are staged: the case-only renames dropped, each named path added. */
const stage = Effect.fn("stepcommit.stage")(function* (named: ReadonlyArray<string>, already: ReadonlyArray<string>) {
  // A case-only rename on a disk that ignores case (id.ts to Id.ts): git keeps the index's old name
  // and stages nothing new under the new one, so the old entry goes first. Only a tracked path that
  // differs from a named one by case alone, and is not itself named, is dropped (ticket 573).
  const tracked = names(yield* git("ls-files", "--cached", "-z"));
  const exact = new Set(tracked);

  for (const n of Arr.filter(named, (p) => !exact.has(p))) {
    for (const t of tracked) {
      if (t !== n && t.toLowerCase() === n.toLowerCase() && !named.includes(t)) {
        if ((yield* git("--literal-pathspecs", "rm", "--cached", "-q", "--", t)).code !== 0) {
          return yield* refuse(`case rename could not be staged: ${t}`);
        }
      }
    }
  }

  const toAdd = Arr.filter(named, (n) => !already.includes(n));

  if (toAdd.length > 0 && (yield* git("--literal-pathspecs", "add", "--", ...toAdd)).code !== 0) {
    return yield* refuse("named path could not be staged");
  }
});

const main = Effect.fn("stepcommit.main")(function* (argv: ReadonlyArray<string>) {
  const path = yield* Path.Path;
  const a = yield* asked(argv);
  const { only, empty, step, ticket, subject } = a;
  const role = step === "mutation" ? "tests" : step;
  const body = yield* readBody(a.bodyFile);

  yield* checkBody(a, body);

  const root = Str.trim((yield* git("rev-parse", "--show-toplevel")).out);
  const named = yield* namedPaths(root, a.paths);

  // A merge in progress (a step ending a merge of origin/main) leaves the merged branch's files staged;
  // the commit that ends it is the step's own, so those files are read below, not refused here.
  const merging = (yield* git("rev-parse", "-q", "--verify", "MERGE_HEAD")).code === 0;
  // A path the step names that an agent already staged as a deletion (a `git rm`) is the step's own, so it is no occupied
  // index; any other staged change is. `git add` cannot stage a path that is gone from disk and index, so only a staged
  // deletion that is also missing from disk (`already`) skips it. One that exists on disk (a `git rm` then the file made
  // again, or a `git rm --cached`) is added like any named path, and commits its current content.
  const gone = names(yield* git("diff", "--cached", "--name-only", "--diff-filter=D", "--no-renames", "-z"));

  const already = yield* Effect.filter(
    Arr.filter(named, (p) => gone.includes(p)),
    (p) => Effect.map(lexists(path.join(root, p)), (there) => !there),
  );

  if (!merging && Arr.some(yield* stagedNames(), (p) => !gone.includes(p) || !named.includes(p))) {
    return yield* refuse("the index already holds staged changes; commit only your own paths", 4);
  }

  // Two empty links on one tree repeat a `from` and the commits check reads the chain as broken, and a rewrite is
  // never allowed, so the second one is refused here. All of a step's Survivor: lines go in one empty commit.
  if (empty && (yield* git("diff", "--quiet", "HEAD~1", "HEAD")).code === 0) {
    return yield* refuse(
      "the last commit is already empty; two empty commits in a row break the chain. Put every Survivor: line in one",
      4,
    );
  }

  // The staged paths a merge brought, unchanged: staged against HEAD, and not different from the merged
  // branch. The merge owns them, not the step, so owners and formatting do not read them. Any other staged
  // path the step does not name (a stray, or a conflict left unresolved) is the occupied index of before.
  let brought: ReadonlyArray<string> = [];

  if (merging) {
    const differs = yield* stagedNames("MERGE_HEAD");
    const here = yield* stagedNames();
    brought = Arr.filter(here, (p) => !differs.includes(p) && !named.includes(p));

    if (Arr.some(here, (p) => !brought.includes(p) && !named.includes(p))) {
      return yield* refuse(
        "the index already holds staged changes beyond the merge's; name each resolved conflict and commit only your own paths",
        4,
      );
    }
  }

  const branch = Str.trim((yield* git("branch", "--show-current")).out);

  if (step === "lead" && !only) {
    yield* leadLink(ticket, branch);
  }

  const namedBox = process.env.STEPCOMMIT_BOX ?? "";
  const box = yield* boxState(root, branch, ticket, namedBox);

  yield* check(a, box, named);
  yield* stage(named, already);

  // --no-renames lists both sides as add/delete, including a removed exam path.
  const staged = Arr.filter(yield* stagedNames(), (p) => !brought.includes(p));

  yield* Effect.gen(function* () {
    yield* check(a, box, staged);
    yield* formatted(root, staged);
    yield* linted(root, staged);

    if (namedBox === "" && step !== "tests") {
      yield* typechecked(root, staged);
    }
  }).pipe(
    // A refusal leaves the index as it found it.
    Effect.tapError(() => git("--literal-pathspecs", "restore", "--staged", "--", ...staged)),
  );

  const committed = yield* share("git", [
    "-c",
    "user.name=fabrikalfa[bot]",
    "-c",
    "user.email=353269643+fabrikalfa[bot]@users.noreply.github.com",
    "commit",
    "-q",
    ...(empty ? ["--allow-empty"] : []),
    "-m",
    subject,
    ...(body === "" ? [] : ["-m", body]),
    "-m",
    `Co-authored-by: ${yield* coauthor()}`,
  ]);

  if (committed !== 0) {
    return committed;
  }

  if (!only && step !== "fix") {
    // STEPCOMMIT_SIGNER: drive.ts names main's own signer when the tree holds an agent's edits.
    const stub = words(process.env.STEPCOMMIT_SIGNER);
    const [program = "", ...rest] = stub.length > 0 ? stub : ["pnpm", "commits"];

    const signed = yield* share(program, [
      ...rest,
      "sign",
      "--step",
      role,
      "--ticket",
      ticket,
      "--key",
      path.join(home, ".fabrika/step-keys", role),
    ]);

    if (signed !== 0) {
      return signed;
    }
  }

  yield* share("git", ["log", "--oneline", "-1"]);

  // A commit leaves the laptop now. A box's commit (STEPCOMMIT_BOX, a detached sign
  // worktree) is pushed by the quest's host part right after: drive.ts's pushing phase, the host step.
  if (!only && namedBox === "") {
    const stub = words(process.env.STEPCOMMIT_PUBLISHER);

    const [program = "", ...rest] =
      stub.length > 0 ? stub : ["node", path.join(import.meta.dirname, "..", "..", "lead/scripts/publish.ts")];

    if ((yield* share(program, [...rest, branch])) !== 0) {
      return yield* refuse(
        `committed${step === "fix" ? "" : " and signed"}, but not pushed (0134); run node .agents/skills/lead/scripts/publish.ts ${branch === "" ? "<branch>" : branch} where the push can run`,
        6,
      );
    }
  }

  return 0;
});

if (import.meta.main) {
  NodeRuntime.runMain(
    main(process.argv.slice(2)).pipe(
      Effect.catchTag("Refusal", (r) => Effect.as(Console.error(`stepcommit: ${r.reason}`), r.code)),
      // Anything else (a folder that cannot be made, a file that cannot be read) is one line too, never a silent exit.
      Effect.catchCause((cause) =>
        Effect.as(Console.error(`stepcommit: ${Str.split(Cause.pretty(cause), "\n")[0]}`), 1),
      ),
      Effect.tap((code) =>
        Effect.sync(() => {
          process.exitCode = code;
        }),
      ),
      Effect.provide([NodeServices.layer, Digest.layerWebCrypto]),
    ),
    { disableErrorReporting: true },
  );
}
