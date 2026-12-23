/**
 * `pnpm measure`: the command, and the one place that joins the Layers.
 *
 *   pnpm measure delivery --json              the answer from the saved file, and nothing else; no network
 *   pnpm measure delivery --json --refresh    reads GitHub first, within the budget of `[measure]`
 *
 * The answer goes to standard output, everything else to standard error. It ends 0 when it answered and 1 when not.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { SettingGroup } from "@kalfa/config";
import * as GitHub from "@kalfa/github";
import * as GitHubLive from "@kalfa/github/live";
import * as GitHubSettings from "@kalfa/github/Settings";
import {
  Config,
  Console,
  DateTime,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Logger,
  Option,
  Path,
  Predicate,
  Redacted,
  Schema,
} from "effect";
import { CliError, CliOutput, Command, Flag } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import pkg from "../package.json" with { type: "json" };
import { answer, DeliveryAnswer } from "./Delivery.ts";
import * as Jobs from "./Jobs.ts";
import { read } from "./Read.ts";
import { all } from "./Settings.ts";
import { type Saved, unknown } from "./Snapshot.ts";
import { load, save } from "./Store.ts";
import * as Window from "./Window.ts";

/** Why there is no answer, in one line. */
class Stop extends Schema.TaggedError<Stop>()("Stop", { message: Schema.String }) {}

const REFRESH = "pnpm measure delivery --json --refresh";

const NO_PAGE = `The page is not there yet. Run \`pnpm measure delivery --json\` for the answer, or \`${REFRESH}\` to read GitHub first.`;

const settings = SettingGroup.make("kalfa", ...all, ...GitHubSettings.all);

const root = `${import.meta.dirname}/../../..`;

const duration = Schema.decodeEffect(Schema.DurationFromString);
const milliseconds = (text: string) => Effect.map(duration(text), Duration.toMillis);

/** `gh`'s own login, held in memory only. */
const token = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const text = yield* spawner
    .string(ChildProcess.make("gh", ["auth", "token"]))
    .pipe(
      Effect.mapError(
        () =>
          new Stop({ message: "GitHub's `gh` did not run. Install it, then run `gh auth login`." }),
      ),
    );
  return text.trim() === ""
    ? yield* new Stop({ message: "GitHub's `gh` has no login here. Run `gh auth login`." })
    : Redacted.make(text.trim());
});

/** The jobs of this checkout's own workflow. Without them the machine wait is unknown, and all else stands. */
const graph = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.readFileString(`${root}/.github/workflows/check.yaml`).pipe(
    Effect.map(Jobs.parse),
    Effect.orElseSucceed(() => unknown("the workflow file is not there")),
  );
});

/** Reads GitHub into the file, and says on standard error what did not go as asked. */
const refresh = Effect.fnUntraced(function* (
  file: string,
  saved: Option.Option<Saved>,
  window: Window.Window,
) {
  const values = yield* settings;
  const live = GitHubLive.layer({
    login: new GitHub.Login.Token({ token: yield* token }),
    // A read never waits out a rate limit: the file says when it may go on.
    settings: { ...values, longestWait: GitHubSettings.LongestWait.make("0 seconds") },
  });
  const next = yield* read(saved, {
    repository: values.repository,
    window,
    limits: {
      mostPoints: values.mostPoints,
      mostPointsAnHour: values.mostPointsAnHour,
      keepFree: values.keepFree,
      shortestGap: yield* milliseconds(values.shortestGap),
      keep: yield* milliseconds(values.keep),
    },
    graph: yield* graph,
    save: (each) => save(file, each),
  }).pipe(Effect.provide(live));

  const failed = next.tries.at(-1)?.failed;
  if (typeof failed === "string") {
    yield* Console.error(`GitHub was not read to the end. ${failed}`);
  } else if (Option.isSome(saved) && next === saved.value) {
    yield* Console.error(
      `GitHub was read less than ${values.shortestGap} ago (measure.shortest-gap), so this answers from the file.`,
    );
  }
  return next;
});

const deliver = Effect.fnUntraced(function* (
  words: Window.Words,
  asked: { readonly json: boolean; readonly refresh: boolean },
) {
  const window = yield* Effect.fromResult(Window.parse(words));
  if (!asked.json) {
    return yield* new Stop({ message: NO_PAGE });
  }

  const path = yield* Path.Path;
  const { folder, repository, keep, shortestGap } = yield* settings;
  const home = yield* Config.String("HOME");
  const file = path.join(folder.replace(/^~(?=\/)/u, home), "delivery.json");

  const saved = Option.filter(yield* load(file), (each) => each.repository === repository);
  const now = asked.refresh ? yield* refresh(file, saved, window) : Option.getOrUndefined(saved);

  if (now?._tag !== "Snapshot") {
    const failed = asked.refresh ? undefined : now?.tries.at(-1)?.failed;
    return yield* new Stop({
      message:
        `Nothing is saved yet, so there is no answer. ${failed ?? ""} Run \`${REFRESH}\`.`.replace(
          "  ",
          " ",
        ),
    });
  }

  const found = answer(now, window);
  const lastTry = now.tries.at(-1);
  // A later read stopped before it reached the present, so the answer is still that of the one before.
  if (
    lastTry !== undefined &&
    DateTime.isGreaterThan(lastTry.at, now.at) &&
    (lastTry.failed !== null || Option.isSome(now.ahead))
  ) {
    const minutes = Duration.toMinutes(DateTime.distance(now.at, yield* DateTime.now));
    yield* Console.error(
      `This answer is from ${DateTime.formatIso(now.at)}, so it is ${Duration.format(Duration.minutes(Math.floor(minutes)))} old. What happened since then is missing.`,
    );
  }
  if (!found.window.covered) {
    const { from, to } = found.window;
    const clock = yield* DateTime.now;
    const kept = DateTime.subtractDuration(clock, yield* duration(keep));
    // A read goes back to the days that are kept, and on to the present. More than that it cannot give.
    const wouldHelp =
      !asked.refresh &&
      (DateTime.isGreaterThan(now.from, DateTime.max(from, kept)) ||
        (DateTime.isGreaterThan(to, now.at) &&
          DateTime.isLessThanOrEqualTo(
            DateTime.addDuration(now.at, yield* duration(shortestGap)),
            clock,
          )));
    yield* Console.error(
      [
        `The file holds ${DateTime.formatIso(now.from)} to ${DateTime.formatIso(now.at)}, not the whole window.`,
        ...(wouldHelp ? ["Add --refresh to read more."] : []),
        ...(DateTime.isLessThan(from, kept)
          ? [`Merges older than ${keep} are not kept (measure.keep).`]
          : []),
      ].join(" "),
    );
  }
  yield* Console.log(
    JSON.stringify(yield* Schema.encodeEffect(DeliveryAnswer)(found).pipe(Effect.orDie), null, 2),
  );
});

const text = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional);

const delivery = Command.make(
  "delivery",
  {
    json: Flag.Boolean("json").pipe(
      Flag.withDescription("Print the answer as JSON"),
      Flag.withDefault(false),
    ),
    refresh: Flag.Boolean("refresh").pipe(
      Flag.withDescription("Read GitHub first"),
      Flag.withDefault(false),
    ),
    window: text("window", "24h (the default) or 7d, ending when GitHub was read"),
    from: text("from", "The start of the window, as 2026-12-22T08:00:00Z or 2026-12-22, in UTC"),
    to: text("to", "The end of the window, not in it itself"),
  },
  ({ json, refresh: again, window, from, to }) =>
    deliver(
      {
        window: Option.getOrUndefined(window),
        from: Option.getOrUndefined(from),
        to: Option.getOrUndefined(to),
      },
      { json, refresh: again },
    ),
).pipe(Command.withDescription("How long merged work took, where it waited, and what waits now"));

const measure = Command.make("measure").pipe(
  Command.withDescription("How this repository's work moves"),
  Command.withSubcommands([delivery]),
);

/** A person who redirects the answer to a file must not find a mistyped flag's help in it. */
const presenter = CliOutput.layerPresenter({
  present: (event) =>
    event._tag === "InvalidInvocation"
      ? Console.error(
          `${event.errors.map(({ message }) => `${message}.`).join(" ")} Run \`pnpm measure delivery --help\` for the flags.`,
        )
      : CliOutput.defaultPresenter.present(event),
});

/** Runs the command. 0 when it answered, 1 when it could not. */
export const program = (args: ReadonlyArray<string>) =>
  Command.runWith(measure, { version: pkg.version })(args).pipe(
    Effect.provide(SettingGroup.layer(settings, { version: pkg.version, repo: root })),
    Effect.as(0),
    Effect.catch((error) =>
      // The presenter has told the command line's own errors already.
      CliError.isCliError(error)
        ? Effect.succeed(error._tag === "ShowHelp" && error.errors.length === 0 ? 0 : 1)
        : Effect.as(Console.error(error.message), 1),
    ),
    Effect.provide([presenter, Logger.layer([Logger.withConsoleError(Logger.formatLogFmt)])]),
  );

if (import.meta.main) {
  NodeRuntime.runMain(
    program(process.argv.slice(2)).pipe(
      Effect.provide([NodeServices.layer, FetchHttpClient.layer]),
    ),
    {
      // An empty write ends when all before it is written, so a pipe gets the whole answer.
      teardown: (exit, onExit) => {
        const code = Exit.isSuccess(exit) && Predicate.isNumber(exit.value) ? exit.value : 1;
        process.stdout.write("", () => process.stderr.write("", () => onExit(code)));
      },
    },
  );
}
