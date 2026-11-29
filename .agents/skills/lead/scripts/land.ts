// land.ts: the lead session lands pull requests. Today's lead tooling; it is not product (ticket 652).
//
// The commands below take a pull request that is already pushed and open. Each one runs the merge gate first (pr/Gate.ts).
//
//   land.ts queue <pr> [--wait-ci] [--wait-minutes <n>] [--every-seconds <n>]
//     the lead session, for any pull request whose steps passed (pr/Queue.ts, a pull request whose steps passed lands on green CI and a clean leak check alone): first the merge gate
//     below, which refuses one that is closed, not into main, in conflict with main, a `can/` branch or titled `Plan:`, that leaks (the
//     leak grep on its net change, each of its commits and its title and description, which become the squash commit's text), whose
//     body fails the pr skill's checks; then marks a draft ready for
//     review, as `admin` does, which starts its real `ci-required`; reads `ci-required` at its
//     head, once, or with --wait-ci again each minute for up to an hour, in the background (a draft just
//     marked ready has no `ci-required` yet, so give it --wait-ci; a pull request that conflicts with main, or turns to
//     conflict during the wait, exits 1 at once with the command that merges main in); then one
//     `gh pr merge --squash --match-head-commit <head>`, which adds it to GitHub's merge queue.
//     It prints `queued`, never `merged`: GitHub tests it on newest main and merges it later. No
//     --admin, no --auto, no other merge method. `--wait` is refused: it was renamed `--wait-ci`, which waits for
//     `ci-required` and returns at `queued`, never at the merge.
//
//   land.ts wait <pr> [--wait-minutes <n>] [--every-seconds <n>]
//     the one wait for CI, in place of a hand-written loop that picks a workflow run by head SHA (a ready
//     event starts a second run at one head, and the loop read the first). Reads `ci-required`, the check
//     `land.ts` itself reads, at the head the pull request holds on each read (default 60 minutes, every 60
//     seconds), until it has ended; a push or an update-branch moves the head and the next read follows it.
//     Prints the conclusion and exits 0 on success, 1 on any other (a cancelled one says so and names its
//     run, a pull request that turns to conflict with main ends it at once). `queue --wait-ci` and `admin
//     --wait` make this same wait before they act, and take the same two flags.
//
//   land.ts check <pr>
//     the lead session, after it writes a pull request's body and before `queue`: runs the merge gate (pr/Gate.ts) alone, the one
//     function that `queue`, `merge`, `merge --admin`, `admin` and `arm` run first, so `check` refuses exactly what each of them
//     refuses before it asks for CI or a merge. In order: not a `can/` branch; open, into main and not in conflict with main (a draft
//     passes: `queue` marks it ready); no `Plan:` title; the leak grep on the net change and each commit; the leak grep on the title and
//     description, the pr skill's sections and no draft placeholder, each new exported name named under `## New names`, and each
//     `fabrika close ticket` line naming an open tracker ticket; and, last, that a pull request that changes a path that
//     needs a review (next/, kalfa/, a root config file) holds a review record on its head (`land.ts review`). The first refusal is the one printed.
//     Changes nothing but the refs it fetches. Exits 1 on a refusal, naming what is wrong and the file it comes from; else prints
//     one line that lists the checks it passed and exits 0. `queue`, `merge`, `admin` and `arm` print that same line
//     first (pr/Gate.ts `line`), unless the pull request was found merged already.
//
//   land.ts review <pr> [--reviewed <sha> --reviewer <text> [--ticket <n>]]
//     the lead session, after a review said merge-ready: writes the review verdict as a record on the pull request's pushed head (pr/Review.ts,
//     decision 0093): one pull request comment that holds the facts, and one commit status with the context `review` that points at it,
//     both under the lead's own `gh` login. With `--reviewed` (the head the review report names) and `--reviewer` (who judged: tool, model,
//     session) it is a fresh record, written only when that head is the pushed head or its ancestor and both hold the same change (one
//     patch id of main..head). With neither it is a carry: after a merge of main moved the head (`gh pr update-branch`), it walks the
//     head's first parents, only through the commits the pull request adds to main, to the nearest approval and writes that approval's
//     `reviewed` on the new head, pointing at the first comment, and no new comment. A head that holds an approval already gets nothing.
//     The words go through the leak grep first. Reads the statuses back and refuses unless the head reads as approved. It prints one line.
//     The merge gate reads this record: a pull request that changes a path that needs a review (next/, kalfa/, a root config file) is refused
//     by every path until its head holds one, and a rebase drops the old head from the history, so a rebased pull request needs a fresh record
//     (a merge of main carries; a rebase that rewrites the reviewed head never carries).
//
//   land.ts arm <pr>
//     the lead session, the one way merge when ready is turned on (the lead turns on merge when ready once the steps passed, and GitHub queues it on green; a pull request that changes no path needing a review has merge when ready on, and main's full run catches what slips, while one that does is queued with `land.ts queue`, never armed; pr/Arm.ts): runs the merge gate
//     first, as `queue` does (so a `can/` branch, a `Plan:` title, a leak or a grep that could not run, a body the pr skill's checks
//     refuse, or a conflict with main refuses it; so does a pull request that changes a path that needs a review, record or
//     not: merge when ready merges whatever the head is later, so it is queued with `land.ts queue <pr> --wait-ci` instead); reads the proof run (scheduled.yaml) on its branch at its head, the
//     full set or, since the proof-run rule, the changed set, and refuses one that is red or not ended, printing
//     each job that is not green, its failed steps and its failing test lines. With no run at the
//     head it arms, as the rule that a pull request needing no review is armed with no full run first allows, and says so in one line, unless the branch's newest run at an
//     older head is not green or is a changed-set run, which proves only that head's change. Then
//     marks a draft ready and turns on merge when ready, a squash pinned to the head that was read.
//
//   land.ts merge <pr> [--admin [--override-review <reason>]]
//     the lead session, the only way it merges a pull request by hand (pr/Merge.ts); never a bare
//     `gh pr merge`. Without --admin, as `queue`. With --admin, an admin merge past the queue, which
//     skips the queue and never a green check: every one needs `ci-required` green at the head,
//     docs included. It lands a sev fix at either level (a sev fix is admin-merged one at a time on current main: the branch `sev.ts fix` named in a
//     sev1, or one `open --allow` or `next` named in a sev0), a ready pull request a sev0 `allow`ed
//     (no pull request is in a stack, and in a sev0 the lead admin-merges ready ones in order), or any other pull request the owner asked for. A fix also needs origin/main's head in
//     its history. Every one runs the merge gate first, which `queue` and `arm` run too: the leak gate on the change, each commit,
//     the title and the description (a refusal on any hit or on a grep that could not run), and the rest of its refusals. An admin merge of a pull request
//     that changes a path that needs a review and holds no record needs `--override-review <reason>` (one line, 128 characters at most): the reason is
//     written on the head as a review override, a comment and a `failure` status, right before the squash, so a merge that refused earlier writes none.
//
//   land.ts admin <pr> [--override-review <reason>] [--wait] [--wait-minutes <n>] [--every-seconds <n>] [--queue-minutes <n>] [--queue-every-seconds <n>]
//     the lead session, the one way it admin merges (a hand-written `gh pr checks --watch` chain once
//     merged while ci-required was still pending). As `merge --admin` (a branch starting
//     `can/` is refused by the gate, as it is on every path), and also: a draft is marked ready after the gate, then ci-required is given
//     --wait-minutes (default 30, read every --every-seconds, default 30) to appear and end, and only
//     once a CI run has started at its head, never in the seconds after a push (a ready event then
//     starts a second run on one commit, and the required check stays "expected"); it must be
//     completed and success at the head read last, which must not move while waiting; one pinned squash
//     with --admin; then it prints the pull request's state and merge commit. An admin merge moves main
//     and restarts the build of every entry in the merge queue, so a pull request that is no sev fix
//     and no ready pull request of a sev0 is refused while the queue holds an entry, naming it; with
//     --wait it reads the queue again every --queue-every-seconds (default 60) for up to
//     --queue-minutes (default 60), in the background, and merges once it is empty. A merge that happened exits 0, even
//     when the read of the pull request after it fails; only a refusal exits 1.
//
//   land.ts merged <pr>...
//     the lead session, later: one read of each pull request, no wait. Merged into main: closes
//     each ticket its description names on a line of its own, `fabrika close ticket <N>`, with a
//     comment naming the pull request and its merge commit (a merge closes only the tickets its pull request names with our own phrase).
//     Not merged: one line saying how it stands. Running it again closes nothing twice.
//
//   land.ts close-named <pr>...
//     the same as `merged`, under the name the after-fast-forward watcher uses.
//
//   land.ts last <pr | quest> [--attempts <n>]
//     the lead session, before it runs a command again, or later in a new session: what the record below says about the newest
//     attempts (default 3) of the commands that ran for a pull request (digits) or a quest (any other name). One plain line each:
//     it ended (done, with what it printed; refused, failed or interrupted), it is still running (its process exists), or it
//     died with no end line (its process does not). It reads one file, asks GitHub nothing and changes nothing; it exits 0 when it
//     can read the file, a dead attempt included, and 1 only when it cannot.
//
// Every command but `last` leaves its trail in `runs/land/<pr>.jsonl` of the main checkout (`merged` and `close-named` write to each pull request's file): a start line first, a
// heartbeat line every `LAND_LOG_MINUTES` minutes (default 5) while it lives, and one ending line saying how it ended. A command that
// dies with no chance to write, such as a killed shell or a sleeping laptop, leaves its start line and no ending, and `last` tells
// that apart from one still running by asking whether its process exists (pr/Recorded.ts). `queue --wait-ci` returns at `queued`: the
// merge after it is held by GitHub's queue, not by this process, so the record stops there and `merged` is the poll. The record
// changes no result, no exit code and no output; a record that cannot be written costs one line on stderr.
//
// Every refusal of any command exits 1, after one line on stderr that names the check; a caller's `&&`
// stops there.
//
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Array as Arr, Console, Effect, Layer, Option, Path, Predicate, Result, Schema, Stream } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { ChildProcess } from "effect/process";
import { Alerts } from "../../sev/scripts/Alerts.ts";
import * as AlertsGh from "../../sev/scripts/AlertsGh.ts";
import * as Level from "../../sev/scripts/Level.ts";
import * as ChecksGh from "./ci/ChecksGh.ts";
import * as RunsGh from "./ci/RunsGh.ts";
import * as Arm from "./pr/Arm.ts";
import * as BranchesGit from "./pr/BranchesGit.ts";
import * as ChangesGit from "./pr/ChangesGit.ts";
import * as ClosesFs from "./pr/ClosesFs.ts";
import * as Gate from "./pr/Gate.ts";
import { Key } from "./pr/LandLog.ts";
import * as LandLogFs from "./pr/LandLogFs.ts";
import * as Merge from "./pr/Merge.ts";
import { PullRequests } from "./pr/PullRequests.ts";
import * as PullRequestsGh from "./pr/PullRequestsGh.ts";
import { LeakGrepRefused } from "./pr/Pushes.ts";
import * as PushesProcess from "./pr/PushesProcess.ts";
import * as Queue from "./pr/Queue.ts";
import * as Recorded from "./pr/Recorded.ts";
import * as Review from "./pr/Review.ts";
import * as ReviewGit from "./pr/ReviewGit.ts";
import * as ReviewsGh from "./pr/ReviewsGh.ts";
import * as TicketsCli from "./pr/TicketsCli.ts";

const Check = Schema.Literals(["env", "check", "leak", "merge", "queue", "wait", "arm", "body", "review", "last"]);

class Refused extends Schema.TaggedError<Refused>()("Refused", {
  check: Check,
  reason: Schema.String,
  output: Schema.String,
}) {}

type Ran = { readonly code: number; readonly out: string; readonly err: string };

const text = (s: Stream.Stream<Uint8Array, unknown>) => Stream.mkString(Stream.decodeText(s));

/** One command, run to its end in `cwd`; `stdin` is fed to it when given. */
const sh = Effect.fn("land.sh")(
  function* (cwd: string, cmd: string, args: ReadonlyArray<string>, stdin?: string) {
    const ran = yield* ChildProcess.make(cmd, args, {
      cwd,
      ...(stdin === undefined ? {} : { stdin: Stream.make(new TextEncoder().encode(stdin)) }),
    });

    const [out, err, code] = yield* Effect.all([text(ran.stdout), text(ran.stderr), ran.exitCode], {
      concurrency: 3,
    });

    return { code: Number(code), out, err } satisfies Ran;
  },
  Effect.scoped,
  Effect.catch(() => Effect.succeed<Ran>({ code: 127, out: "", err: "the command could not start" })),
);

/** A command that must succeed; else the run is refused at `check`. */
const must = Effect.fnUntraced(function* (
  check: typeof Check.Type,
  reason: string,
  cwd: string,
  cmd: string,
  args: ReadonlyArray<string>,
  stdin?: string,
) {
  const ran = yield* sh(cwd, cmd, args, stdin);

  if (ran.code !== 0) {
    return yield* new Refused({ check, reason, output: `${ran.out}${ran.err}` });
  }

  return ran.out.trim();
});

const HERE = import.meta.dirname;

/**
 * The paths every command here reads. Each can be set from outside (`MAIN`, `BOXES`, `GH_REPO`, `FABRIKA_HOME`); else
 * MAIN is the main checkout this script's repo belongs to, BOXES the folder `boxes` beside it, GH_REPO the owner and
 * name in origin's URL, and TRACKER_HOME the tracker app's own folder.
 */
const loadEnv = Effect.gen(function* () {
  const path = yield* Path.Path;
  const given = (name: string) => ((process.env[name] ?? "") === "" ? undefined : process.env[name]);

  const MAIN =
    given("MAIN") ??
    path.dirname(
      yield* must("env", "git cannot find the main checkout", HERE, "git", [
        "rev-parse",
        "--path-format=absolute",
        "--git-common-dir",
      ]),
    );

  const GH_REPO =
    given("GH_REPO") ??
    (yield* must("env", "origin has no URL", MAIN, "git", ["remote", "get-url", "origin"]))
      .replace(/^(https:\/\/github\.com\/|git@github\.com:)/, "")
      .replace(/\.git$/, "");

  const HOME = process.env["HOME"] ?? "";

  return {
    MAIN,
    BOXES: given("BOXES") ?? `${path.dirname(MAIN)}/boxes`,
    GH_REPO,
    TRACKER_HOME: given("FABRIKA_HOME") ?? `${HOME}/Library/Application Support/@kampus/fabrika-app`,
  };
});

const lastLines = (output: string) => output.trimEnd().split("\n").slice(-30).join("\n");

/**
 * The record a command leaves under `runs/land` of the main checkout (pr/Recorded.ts): its start, a heartbeat each period and its
 * end, one record for each key. It is the last argument of a command's `Effect.fn`, so it wraps the handler as written. The
 * result, the failures and what the command prints pass through unchanged; a wrong `LAND_LOG_MINUTES` refuses the command at its
 * start. A refusal's `check` and `reason` are the only words the record keeps: what a child printed (`output`) goes to stderr as
 * before and nowhere else.
 */
const recorded =
  <In>(command: string, keys: (input: In) => ReadonlyArray<Key>) =>
  <A, E, R>(handler: Effect.Effect<A, E, R>, input: In) =>
    Effect.gen(function* () {
      const env = yield* loadEnv;

      const every = yield* Recorded.every.pipe(
        Effect.mapError((e) => new Refused({ check: "env", reason: e.message, output: "" })),
      );

      return yield* Recorded.around(
        {
          command,
          keys,
          argv: process.argv.slice(2),
          pid: process.pid,
          every,
          refusal: (e: E) =>
            Schema.is(Refused)(e) ? Option.some({ check: e.check, reason: e.reason }) : Option.none(),
        },
        () => handler,
      )(input).pipe(Effect.provide(LandLogFs.layer(`${env.MAIN}/runs/land`)));
    });

/** The record a pull request's commands write to. */
const forPr = (pr: number): Key => Key.cases.pr.make({ pr });

/** The record a quest's commands write to, before its pull request is known. A name that is no plain name is refused by the record, not here. */
const forQuest = (name: string): Key => Key.cases.quest.make({ name });

type Env = Effect.Success<typeof loadEnv>;

/** The services the queue's two acts run on: GitHub through `gh`, the repo's own scripts, the tracker. */
const queueServices = (env: Env) =>
  Layer.mergeAll(
    PullRequestsGh.layer(env.GH_REPO, env.MAIN),
    PushesProcess.layer(HERE),
    ChecksGh.layer(env.GH_REPO),
    TicketsCli.layer(env.MAIN, env.TRACKER_HOME),
    ClosesFs.layer(`${env.BOXES}/state`),
    ChangesGit.layer,
    ReviewsGh.layer(env.GH_REPO, env.MAIN),
  );

/**
 * The line every merge path prints before its own, the one `check` prints: the merge gate passed it (./pr/Gate.ts). None for a
 * pull request found merged already, which no gate read. A path that got past the gate held an open pull request.
 */
const gateLines = (pr: number, merged: boolean, overridden = false): ReadonlyArray<string> =>
  merged ? [] : [Gate.line({ number: pr, state: "OPEN" }, overridden)];

/**
 * Adds pull request `pr` to GitHub's merge queue (pr/Queue.ts): the leak checks, `ci-required`
 * green at its head, then one pinned squash. With `wait`, the check is given the quest's hour to end.
 * `dir` is the checkout the head is fetched into: the main checkout unless a quest names its tree.
 */
export const queue = Effect.fn("land.queue")(function* (
  env: Env,
  pr: number,
  wait: Queue.Wait | undefined,
  dir = env.MAIN,
) {
  return yield* Queue.add({ dir, pr, ...(wait ? { wait } : {}) }).pipe(
    Effect.provide(queueServices(env)),
    Effect.mapError(
      (e) => new Refused({ check: e._tag === "LeakGrepRefused" ? "leak" : "queue", reason: e.reason, output: "" }),
    ),
  );
});

const PrNumber = Argument.Int("pr");

/** The flags a wait takes: its limit in minutes and the seconds between two reads, each with the wait's default. */
const waitFlags = (fallback: Queue.Wait) => ({
  minutes: Flag.Int("wait-minutes").pipe(Flag.withDefault(fallback.minutes)),
  every: Flag.Int("every-seconds").pipe(Flag.withDefault(fallback.every)),
});

// `--wait` was renamed `--wait-ci`: it returns at "queued", not at the merge. The old flag stays only to refuse, by name.
const queueCommand = Command.make(
  "queue",
  {
    pr: PrNumber,
    waitCi: Flag.Boolean("wait-ci").pipe(Flag.withDefault(false)),
    wait: Flag.Boolean("wait").pipe(Flag.withDefault(false)),
    ...waitFlags(Queue.QUEST_WAIT),
  },
  Effect.fn("land.queueCommand")(
    function* ({ pr, waitCi, wait, minutes, every }) {
      if (wait) {
        return yield* new Refused({
          check: "queue",
          reason:
            "--wait is now --wait-ci. --wait-ci waits for ci-required and then says queued: it does not wait for the merge, which GitHub's queue does later.",
          output: "",
        });
      }

      const added = yield* queue(yield* loadEnv, pr, waitCi ? { minutes, every } : undefined);

      yield* Console.log(Arr.join([...gateLines(pr, added._tag === "merged"), Queue.line(added)], "\n"));
    },
    recorded("queue", ({ pr }) => [forPr(pr)]),
  ),
);

// The one wait for CI: reads `ci-required` at the pull request's head as it stands on each read (a push or an
// update-branch is followed), until it has ended, and says how. Exit 0 only on success. `queue --wait-ci` and
// `admin --wait` make the same wait; no hand-written loop picks a workflow run instead.
const waitCommand = Command.make(
  "wait",
  { pr: PrNumber, ...waitFlags(Queue.QUEST_WAIT) },
  Effect.fn("land.waitCommand")(
    function* ({ pr, minutes, every }) {
      const env = yield* loadEnv;

      const at = yield* Queue.required("", { minutes, every }, pr).pipe(
        Effect.provide(queueServices(env)),
        Effect.mapError((e) =>
          e._tag === "Conflicting"
            ? new Refused({ check: "wait", reason: `pr ${pr}: ${Gate.conflictLine(pr)}`, output: "" })
            : e._tag === "Gone"
              ? new Refused({ check: "wait", reason: `pr ${pr}: it is ${e.state}, not open`, output: "" })
              : new Refused({ check: "wait", reason: e.reason, output: "" }),
        ),
      );

      const said = Queue.verdict(env.GH_REPO, pr, at);

      if (!said.ok) {
        return yield* new Refused({ check: "wait", reason: said.text, output: "" });
      }

      yield* Console.log(said.text);
    },
    recorded("wait", ({ pr }) => [forPr(pr)]),
  ),
);

// The merge gate (pr/Gate.ts) alone: every check `queue` and the other merge paths run first, so a body and its commits are known good before
// the queue is asked. A lead runs it after writing a body and before `queue`; it asks GitHub for reads only and changes nothing.
const checkCommand = Command.make(
  "check",
  { pr: PrNumber },
  Effect.fn("land.checkCommand")(
    function* ({ pr }) {
      const env = yield* loadEnv;

      const checked = yield* Effect.gen(function* () {
        const found = yield* (yield* PullRequests).view(pr);

        return {
          found,
          refusal: yield* Gate.before({
            dir: env.MAIN,
            found,
            marksReady: true,
            way: Gate.Way.cases.queue.make({}),
          }),
        };
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            PullRequestsGh.layer(env.GH_REPO, env.MAIN),
            PushesProcess.layer(HERE),
            TicketsCli.layer(env.MAIN, env.TRACKER_HOME),
            ChangesGit.layer,
            ReviewsGh.layer(env.GH_REPO, env.MAIN),
          ),
        ),
        Effect.mapError(
          (e) =>
            new Refused({
              check:
                e._tag === "LeakGrepRefused"
                  ? "leak"
                  : e._tag === "ChangesError" || e._tag === "ReviewsError"
                    ? "review"
                    : "body",
              reason: e.reason,
              output: "",
            }),
        ),
      );

      if (checked.refusal !== null) {
        return yield* new Refused({ check: "body", reason: `pr ${pr}: ${checked.refusal}`, output: "" });
      }

      yield* Console.log(Gate.line(checked.found));
    },
    recorded("check", ({ pr }) => [forPr(pr)]),
  ),
);

/** The ask a `land.ts review` command line makes: a fresh record needs both words, a carry needs neither. */
const reviewAsk = Effect.fnUntraced(function* (
  reviewed: Option.Option<string>,
  reviewer: Option.Option<string>,
  ticket: Option.Option<number>,
) {
  const refused = (reason: string) => new Refused({ check: "review", reason, output: "" });

  if (Option.isNone(reviewed) && Option.isNone(reviewer) && Option.isNone(ticket)) {
    return Review.Ask.cases.carry.make({});
  }

  if (Option.isNone(reviewed) || Option.isNone(reviewer)) {
    return yield* refused(
      "--reviewed and --reviewer come together for a fresh record; a carry names neither (nor --ticket)",
    );
  }

  return yield* Review.Ask.cases.fresh
    .makeEffect({ reviewed: reviewed.value, reviewer: reviewer.value, ticket: Option.getOrNull(ticket) })
    .pipe(
      Effect.mapError(() =>
        refused(
          "--reviewed is a full 40-character lowercase sha, --reviewer is one line of 300 characters at most, and --ticket is a whole number",
        ),
      ),
    );
});

/** One line for what `Review.record` did. */
const recordedLine = (pr: number, done: Review.Recorded): string =>
  Review.Recorded.match(done, {
    fresh: (d) => `pr ${pr}: review recorded on ${d.head.slice(0, 12)} (reviewed ${d.reviewed.slice(0, 12)})`,
    kept: (d) =>
      `pr ${pr}: review carried to ${d.head.slice(0, 12)} from ${d.from.slice(0, 12)} (reviewed ${d.reviewed.slice(0, 12)}), kept`,
    already: (d) => `pr ${pr}: review already recorded on ${d.head.slice(0, 12)}`,
  });

/** Records the review of pull request `pr` (pr/Review.ts) in the main checkout; every refusal is the `review` check's. */
const recordReview = (env: Env, pr: number, ask: Review.Ask) =>
  Review.record({ dir: env.MAIN, pr, ask }).pipe(
    Effect.provide(
      Layer.mergeAll(
        PullRequestsGh.layer(env.GH_REPO, env.MAIN),
        BranchesGit.layer(env.MAIN),
        PushesProcess.layer(HERE),
        ReviewsGh.layer(env.GH_REPO, env.MAIN),
        ReviewGit.layer(env.MAIN),
      ),
    ),
    Effect.mapError(
      (e) =>
        new Refused({
          check: "review",
          reason:
            "reason" in e && Predicate.isString(e.reason)
              ? e.reason
              : `the checkout's git could not be opened (${e._tag})`,
          output: "",
        }),
    ),
  );

// The review record (pr/Review.ts): the one place the lead writes the verdict of a review on the pull request's head. A fresh record is
// `--reviewed <sha> --reviewer <text>`; with neither it carries the nearest earlier approval to the head as it stands.
const reviewCommand = Command.make(
  "review",
  {
    pr: PrNumber,
    reviewed: Flag.String("reviewed").pipe(Flag.optional),
    reviewer: Flag.String("reviewer").pipe(Flag.optional),
    ticket: Flag.Int("ticket").pipe(Flag.optional),
  },
  Effect.fn("land.reviewCommand")(
    function* ({ pr, reviewed, reviewer, ticket }) {
      const env = yield* loadEnv;
      const ask = yield* reviewAsk(reviewed, reviewer, ticket);

      const done = yield* recordReview(env, pr, ask);

      yield* Console.log(recordedLine(pr, done));
    },
    recorded("review", ({ pr }) => [forPr(pr)]),
  ),
);

/** A refusal from a merge path: a leak grep that refused or could not run is the `leak` check's. */
const refusedAt =
  (check: typeof Check.Type) =>
  (e: { readonly reason: string }): Refused =>
    new Refused({ check: e instanceof LeakGrepRefused ? "leak" : check, reason: e.reason, output: "" });

const armCommand = Command.make(
  "arm",
  { pr: PrNumber },
  Effect.fn("land.armCommand")(
    function* ({ pr }) {
      const env = yield* loadEnv;

      const armed = yield* Arm.arm({ repo: env.GH_REPO, dir: env.MAIN, pr }).pipe(
        Effect.provide(
          Layer.mergeAll(
            PullRequestsGh.layer(env.GH_REPO, env.MAIN),
            PushesProcess.layer(HERE),
            RunsGh.layer(env.GH_REPO, env.MAIN),
            ChecksGh.layer(env.GH_REPO),
            TicketsCli.layer(env.MAIN, env.TRACKER_HOME),
            ChangesGit.layer,
            ReviewsGh.layer(env.GH_REPO, env.MAIN),
          ),
        ),
        Effect.mapError(refusedAt("arm")),
      );

      yield* Console.log(Arr.join([...gateLines(pr, armed._tag === "merged"), Arm.line(armed)], "\n"));
    },
    recorded("arm", ({ pr }) => [forPr(pr)]),
  ),
);

/** The admin route the sev log gives, read in the main checkout (Level.routeFromLog builds it, a sev fix is admin-merged one at a time on current main). */
const adminRoute = Effect.fn("land.adminRoute")(function* (env: Env) {
  const unread = (reason: string) => new Refused({ check: "merge", reason, output: "" });

  const { entries, sev0 } = yield* Level.read(`${env.MAIN}/runs/sev`).pipe(
    Effect.mapError((e) => unread(`the sev log does not read: ${e._tag === "Refused" ? e.reason : e.message}`)),
  );

  // The issues are read only when a sev1 fix could be named: no open sev0, and a fix line in the log.
  const mayName = sev0._tag === "closed" && entries.some(Level.Entry.guards.fix);

  const issues: Result.Result<ReadonlyArray<Level.Alert>, string> = mayName
    ? yield* Effect.gen(function* () {
        return yield* (yield* Alerts).open;
      }).pipe(
        Effect.provide(AlertsGh.layer(env.GH_REPO, env.MAIN)),
        Effect.mapError((e) => e.reason),
        Effect.result,
      )
    : Result.succeed([]);

  if (Result.isFailure(issues)) {
    yield* Console.log(`land: the open ci-scheduled issues do not read (${issues.failure}), so no sev1 fix is named`);
  }

  return Merge.Route.cases.admin.make(Level.routeFromLog(entries, sev0, issues));
});

/** One merge by hand (pr/Merge.ts) on this route, with this wait for an admin merge; prints what it did. */
const mergeBy = Effect.fn("land.mergeBy")(function* (
  env: Env,
  pr: number,
  route: Merge.Route,
  wait?: Queue.Wait,
  queueWait?: Queue.Wait,
  override?: string,
) {
  const done = yield* Merge.merge({
    dir: env.MAIN,
    pr,
    route,
    ...(wait ? { wait } : {}),
    ...(queueWait ? { queueWait } : {}),
    ...(override === undefined ? {} : { override }),
  }).pipe(
    Effect.provide(Layer.merge(queueServices(env), BranchesGit.layer(env.MAIN))),
    Effect.mapError(refusedAt("merge")),
  );

  // An admin merge that went past a missing record on a reason says so, and not that a review is on the head.
  const overridden = done._tag === "admin" && done.override !== null;

  yield* Console.log(Arr.join([...gateLines(pr, done._tag === "merged", overridden), Merge.line(done)], "\n"));
});

const mergeCommand = Command.make(
  "merge",
  { pr: PrNumber, admin: Flag.Boolean("admin"), overrideReview: Flag.String("override-review").pipe(Flag.optional) },
  Effect.fn("land.mergeCommand")(
    function* ({ pr, admin, overrideReview }) {
      const env = yield* loadEnv;

      // A reason goes only with an admin merge: through the queue it would be dropped without a word.
      if (!admin && Option.isSome(overrideReview)) {
        return yield* new Refused({
          check: "merge",
          reason:
            "--override-review is for an admin merge; give --admin too, or leave it out to merge through the queue",
          output: "",
        });
      }

      yield* mergeBy(
        env,
        pr,
        admin ? yield* adminRoute(env) : Merge.Route.cases.queue.make({}),
        undefined,
        undefined,
        Option.getOrUndefined(overrideReview),
      );
    },
    recorded("merge", ({ pr }) => [forPr(pr)]),
  ),
);

// The one way the lead admin merges: marks a draft ready, waits for ci-required, merges, then reads the pull request once more.
const adminCommand = Command.make(
  "admin",
  {
    pr: PrNumber,
    ...waitFlags(Merge.ADMIN_WAIT),
    wait: Flag.Boolean("wait"),
    queueMinutes: Flag.Int("queue-minutes").pipe(Flag.withDefault(Queue.QUEST_WAIT.minutes)),
    queueEvery: Flag.Int("queue-every-seconds").pipe(Flag.withDefault(Queue.QUEST_WAIT.every)),
    overrideReview: Flag.String("override-review").pipe(Flag.optional),
  },
  Effect.fn("land.adminCommand")(
    function* ({ pr, minutes, every, wait, queueMinutes, queueEvery, overrideReview }) {
      const env = yield* loadEnv;

      yield* mergeBy(
        env,
        pr,
        yield* adminRoute(env),
        { minutes, every },
        wait ? { minutes: queueMinutes, every: queueEvery } : undefined,
        Option.getOrUndefined(overrideReview),
      );

      // The merge happened, so this read only reports: a read that fails says so and the command still succeeds.
      const found = yield* Effect.gen(function* () {
        return yield* (yield* PullRequests).view(pr);
      }).pipe(Effect.provide(PullRequestsGh.layer(env.GH_REPO, env.MAIN)), Effect.result);

      yield* Console.log(
        Result.isSuccess(found)
          ? `pr ${pr}: ${found.success.state}, merge commit ${found.success.mergeCommit ?? "none yet"}`
          : `pr ${pr}: merged, but its state could not be read afterward (${found.failure.reason})`,
      );
    },
    recorded("admin", ({ pr }) => [forPr(pr)]),
  ),
);

/** Reads each pull request once and closes the tickets a merged one names (pr/Queue.ts `closeOnly`). */
const closeMerged = (command: "merged" | "close-named") =>
  Command.make(
    command,
    { prs: PrNumber.pipe(Argument.atLeast(1)) },
    Effect.fn(`land.${command}`)(
      function* ({ prs }) {
        const env = yield* loadEnv;

        for (const pr of prs) {
          const settled = yield* Queue.closeOnly({ repo: env.GH_REPO, pr }).pipe(
            Effect.provide(queueServices(env)),
            Effect.mapError((e) => new Refused({ check: "queue", reason: e.reason, output: "" })),
          );

          yield* Console.log(settled.lines.join("\n"));
        }
      },
      recorded(command, ({ prs }) => prs.map(forPr)),
    ),
  );

// What the record (pr/Recorded.ts) says about the commands that ran for one pull request or quest: one plain line for each of the
// newest attempts. It reads one file, asks GitHub nothing and changes nothing; it is no recorded command itself, since a reader that
// wrote a line would hide the very thing it reads.
const lastCommand = Command.make(
  "last",
  { target: Argument.String("target"), attempts: Flag.Int("attempts").pipe(Flag.withDefault(3)) },
  Effect.fn("land.lastCommand")(function* ({ target, attempts }) {
    if (attempts < 1) {
      return yield* new Refused({ check: "last", reason: "--attempts is at least 1", output: "" });
    }

    const env = yield* loadEnv;

    const said = yield* Recorded.last({
      key: /^\d+$/.test(target) ? forPr(Number(target)) : forQuest(target),
      count: attempts,
      alive: Recorded.pidExists,
    }).pipe(
      Effect.provide(LandLogFs.layer(`${env.MAIN}/runs/land`)),
      Effect.mapError((e) => new Refused({ check: "last", reason: e.reason, output: "" })),
    );

    yield* Console.log(said.join("\n"));
  }),
);

const land = Command.make("land").pipe(
  Command.withSubcommands([
    queueCommand,
    waitCommand,
    checkCommand,
    reviewCommand,
    armCommand,
    mergeCommand,
    adminCommand,
    closeMerged("merged"),
    closeMerged("close-named"),
    lastCommand,
  ]),
);

if (import.meta.main) {
  NodeRuntime.runMain(
    Command.runWith(land, { version: "0.0.0" })(process.argv.slice(2)).pipe(
      Effect.tapError((e) =>
        e instanceof Refused
          ? Console.error(
              [lastLines(e.output), `land: refused at the ${e.check} check: ${e.reason}`].filter(Boolean).join("\n"),
            )
          : Effect.void,
      ),
      Effect.provide(NodeServices.layer),
    ),
    { disableErrorReporting: true },
  );
}
