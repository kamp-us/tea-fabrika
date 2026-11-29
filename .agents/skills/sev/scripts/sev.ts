// sev.ts: the command line of a sev, the level CI is in (decision 0532 for sev0, 0542 for the two
// levels and sev1). Today's lead tooling, run on a laptop or in a cloud session; it is not product. Incident.ts
// says what each command does, Freeze.ts what the loop does, Level.ts what the levels are.
//
//   node sev.ts open 0 --reason <why> --allow <branch>...   a sev0, on the owner's call; runs the
//                                                         cancel loop until a close, so start it
//                                                         in the background
//   node sev.ts next <branch>                             that branch alone is allowed: the next fix
//   node sev.ts allow <branch>                            one more fix branch, while it runs
//   node sev.ts fix <branch>                              a sev1's one fix now landing; a second is
//                                                         refused until the first merged
//   node sev.ts fix --drop                                lets go of the named fix
//   node sev.ts close --by owner|lead                     ends the sev0: stops the loop, starts main's
//                                                         full run, prints the walk and the level
//   node sev.ts status                                    the level now, since when and why, and the
//                                                         loop's last heartbeat in a sev0
//   node sev.ts land <pr> <sha>                           the one admin merge of a sev, after code reads
//                                                         every check it needs (Land.ts)
//   node sev.ts loop                                      the cancel loop again, from any session; a
//                                                         loop running elsewhere ends on its next read
//
// A sev1 is never opened here: it is on while a `ci-scheduled` issue is open, and the script only
// reads those. Every call to GitHub is REST through `gh api`, never GraphQL, which a cloud session's
// proxy refuses. The log lives on the one open GitHub issue labeled `sev-log` (LogIssue.ts), so
// every session and checkout reads and writes the same log; SEV_LOG_ISSUE picks the issue by
// number. GH_REPO (owner/name) names the repo, else the checkout's origin. SEV_SECONDS sets the beat
// (0069: a choice is a setting), default 20; a close waits three beats.
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Config, Console, Duration, Effect, Layer, Option, Path, Predicate, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import * as BranchesGit from "../../lead/scripts/pr/BranchesGit.ts";
import { run } from "../../lead/scripts/pr/command.ts";
import * as PullRequestsGh from "../../lead/scripts/pr/PullRequestsGh.ts";
import * as AlertsGh from "./AlertsGh.ts";
import * as Freeze from "./Freeze.ts";
import * as Incident from "./Incident.ts";
import * as Land from "./Land.ts";
import { Refused } from "./Level.ts";
import * as LogIssue from "./LogIssue.ts";
import * as Rest from "./Rest.ts";
import * as WorkflowRunsGh from "./WorkflowRunsGh.ts";

/** Seconds between two beats of the cancel loop. */
const SECONDS = Config.schema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)), "SEV_SECONDS").pipe(
  Config.withDefault(20),
);

/** The repo to ask, when it is not the checkout's origin. */
const REPO = Config.option(Config.NonEmptyString("GH_REPO"));

/** The sev log issue's number, when the open one labeled `sev-log` is not the one meant. */
const LOG_ISSUE = Config.option(Config.schema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)), "SEV_LOG_ISSUE"));

/** A cloud session, as the cloud marks every session: its proxy refuses GraphQL. */
const CLOUD = Config.String("CLAUDE_CODE_REMOTE").pipe(
  Config.map((v) => v === "true"),
  Config.withDefault(false),
);

/** How long a read of the sev log issue is kept, so a loop that reads every second asks GitHub less. */
const FRESH = Duration.seconds(10);

/** The checkout this script sits in: `.agents/skills/sev/scripts/` is four folders down. */
const checkout = Effect.map(Path.Path, (path) => path.resolve(import.meta.dirname, "..", "..", "..", ".."));

/** Where everything the commands share is: the folder, the beat, how long a close waits, the services. */
const setup = Effect.gen(function* () {
  const path = yield* Path.Path;
  const dir = yield* checkout;
  const named = yield* REPO;

  const repo = Option.isSome(named)
    ? named.value
    : PullRequestsGh.repoFromUrl((yield* run("git", ["-C", dir, "remote", "get-url", "origin"], dir)).out);

  if (repo === null) {
    return yield* Refused.make({ reason: "no GH_REPO, and an origin that is not a GitHub repo" });
  }

  const every = Duration.seconds(yield* SECONDS);

  const services = Layer.mergeAll(
    WorkflowRunsGh.layer(repo, dir),
    PullRequestsGh.layer(repo, dir, yield* CLOUD),
    BranchesGit.layer(dir),
    AlertsGh.layer(repo),
    LogIssue.layer(repo, yield* LOG_ISSUE, FRESH),
  ).pipe(Layer.provideMerge(Rest.layer(dir)));

  return { home: path.join(dir, "runs", "sev"), repo, every, wait: Duration.times(every, 3), services };
});

/** The services of the commands that call GitHub, given to each with `Command.provide`. */
const services = Layer.unwrap(Effect.map(setup, (s) => s.services));

const openCommand = Command.make(
  "open",
  {
    level: Argument.Literals("level", ["0"]).pipe(
      Argument.withDescription("0, the one level opened here: a sev1 is an open ci-scheduled issue"),
    ),
    reason: Flag.String("reason").pipe(Flag.withDescription("Why the owner called it")),
    allow: Flag.String("allow").pipe(
      Flag.atLeast(0),
      Flag.withDescription("A branch that fixes the emergency, whose runs are kept; give it once per branch"),
    ),
  },
  Effect.fn(function* ({ reason, allow }) {
    const { home, every } = yield* setup;
    yield* Effect.andThen(Incident.open({ home, reason, allow }), Freeze.loop(home, every, process.pid));
  }),
).pipe(
  Command.provide(services),
  Command.withDescription("Open a sev0 on the owner's call, and cancel every other run until a close"),
);

const branchArgument = Argument.String("branch").pipe(Argument.withSchema(Schema.NonEmptyString));

const nextCommand = Command.make(
  "next",
  { branch: branchArgument },
  Effect.fn(function* ({ branch }) {
    yield* Incident.next((yield* setup).home, branch);
  }),
).pipe(
  Command.provide(services),
  Command.withDescription("Make one fix branch the whole allow list: the next fix to land"),
);

const allowCommand = Command.make(
  "allow",
  { branch: branchArgument },
  Effect.fn(function* ({ branch }) {
    yield* Incident.allow((yield* setup).home, branch);
  }),
).pipe(Command.provide(services), Command.withDescription("Keep one more fix branch's runs, while the sev0 is open"));

const fixCommand = Command.make(
  "fix",
  {
    branch: Argument.optional(branchArgument),
    drop: Flag.Boolean("drop").pipe(Flag.withDescription("Let go of the named fix, so another can be named")),
  },
  Effect.fn(function* ({ branch, drop }) {
    const { home } = yield* setup;

    if (drop) {
      return yield* Option.isSome(branch)
        ? Refused.make({ reason: "fix --drop takes no branch" })
        : Incident.drop(home);
    }

    return yield* Option.isSome(branch)
      ? Incident.fix(home, branch.value)
      : Refused.make({ reason: "fix takes a branch, or --drop" });
  }),
).pipe(
  Command.provide(services),
  Command.withDescription("Name a sev1's one fix now landing, or let it go with --drop"),
);

const closeCommand = Command.make(
  "close",
  {
    by: Flag.Literals("by", ["owner", "lead"]).pipe(
      Flag.withDescription("Who ended it: the lead once every fix merged, or the owner who called it off"),
    ),
  },
  Effect.fn(function* ({ by }) {
    const { home, wait } = yield* setup;
    yield* Incident.close(home, by, wait);
  }),
).pipe(
  Command.provide(services),
  Command.withDescription(
    "End the sev0: stop the loop, start main's full run, print what the lead does next and the level now",
  ),
);

const statusCommand = Command.make(
  "status",
  {},
  Effect.fn(function* () {
    const { home, every } = yield* setup;
    yield* Incident.status(home, every);
  }),
).pipe(
  Command.provide(services),
  Command.withDescription("Print the level now: sev0, sev1 or none, since when and why, and a sev0 loop's heartbeat"),
);

const loopCommand = Command.make(
  "loop",
  {},
  Effect.fn(function* () {
    const { home, every } = yield* setup;
    yield* Freeze.loop(home, every, process.pid);
  }),
).pipe(
  Command.provide(services),
  Command.withDescription("Run the cancel loop of the open sev0 again, from any session; the loop before it ends"),
);

const landCommand = Command.make(
  "land",
  {
    pr: Argument.Int("pr").pipe(Argument.withDescription("The pull request's number")),
    sha: Argument.String("sha").pipe(Argument.withDescription("The full head sha its owner's ready line names")),
  },
  Effect.fn(function* ({ pr, sha }) {
    const { home, repo } = yield* setup;
    yield* Land.land(repo, home, pr, sha);
  }),
).pipe(
  Command.provide(services),
  Command.withDescription(
    "Admin-merge one ready pull request in a sev, once code read every check: 0 behind main, CI green, reviewed done, named by the sev, no other land in flight",
  ),
);

const sev = Command.make("sev").pipe(
  Command.withSubcommands([
    openCommand,
    nextCommand,
    allowCommand,
    fixCommand,
    closeCommand,
    statusCommand,
    loopCommand,
    landCommand,
  ]),
);

/** A refusal or a failed GitHub call ends the command with its reason and exit 1. */
const told = (cause: unknown) =>
  Predicate.hasProperty(cause, "reason") && Predicate.isString(cause.reason)
    ? Effect.andThen(
        Console.error(`sev: ${cause.reason}`),
        Effect.sync(() => {
          process.exitCode = 1;
        }),
      )
    : Effect.void;

if (import.meta.main) {
  NodeRuntime.runMain(
    Command.runWith(sev, { version: "0.0.0" })(process.argv.slice(2)).pipe(
      Effect.tapError(told),
      Effect.provide(NodeServices.layer),
    ),
    { disableErrorReporting: true },
  );
}
