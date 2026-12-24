/**
 * Brings up the container service where none runs. A service that runs is never started again, moved or stopped, and one
 * that hangs is only told. A wrong start could open a data folder that is not the one in use, so whatever is unclear
 * starts nothing.
 */
import { isAbsolute } from "node:path";

import { Clock, Duration, Effect, Exit, Option, Result, Semaphore } from "effect";

import { Refused } from "../values.ts";
import * as Answers from "./answers.ts";
import type { Computer } from "./computer.ts";
import type { Ended, Run } from "./tool.ts";

const STARTED = "The container service did not run, so it was started.";
const SLOW =
  "The container service did not run. A start was asked for and has not answered yet. It is asked again. If this goes on, run: container system start";
const NO_FOLDER =
  "The container service does not run, and its usual data folder is not there. If it never ran on this computer, run: container system start. If it keeps its data in another folder, run: container system start --app-root <folder>";
const FAILED =
  "The container service does not run and could not be started. Run: container system start";
const away = (data: string) =>
  `The data folder of the container service is not there: ${data}. Connect its disk, or correct the setting containers.data.`;
const stuck = (folder: string, more: string) =>
  `The container service does not run, and its data folder has not answered: ${folder}. It is asked again. If this goes on, check the disk it is on${more}.`;
/** A folder as a shell takes it, letter for letter. The build host prints JSON, which leaves single quotes as they are. */
const quoted = (folder: string) => `'${folder.replaceAll("'", String.raw`'\''`)}'`;

/** What the tool says where launchd knows no service. One that hangs says nothing, and one that crashed is back at once. */
const absent = ({ code, stderr }: Ended) => code !== 0 && stderr.includes("Connection invalid");

const failed = (detail: string) => new Refused({ reason: "failed", detail });
const down = (detail: string) => new Refused({ reason: "service", detail });

/**
 * Runs a list, which changes nothing. Where that finds no service it starts one and runs the list once more. Any other
 * command may have done its work before the service went, so none may be given here.
 */
export const service = ({
  run,
  ps,
  time,
  data,
  computer,
}: {
  readonly run: Run;
  readonly ps: Run;
  readonly time: Duration.Duration;
  readonly data: string | undefined;
  readonly computer: Computer;
}): ((list: Effect.Effect<Ended, Refused>) => Effect.Effect<Ended, Refused>) => {
  /** The last sentence about a service that stayed down, so that it is said once. */
  let said: string | undefined;
  let pausedUntil = 0;
  const stays = Effect.fnUntraced(function* (sentence: string, detail: string) {
    if (said !== sentence) yield* Effect.logWarning(sentence);
    said = sentence;
    return yield* down(detail);
  });
  /** The same, and nothing is tried again for a while. */
  const pauses = Effect.fnUntraced(function* (sentence: string, detail: string) {
    pausedUntil = (yield* Clock.currentTimeMillis) + Duration.toMillis(time);
    return yield* stays(sentence, detail);
  });

  /** One look at a service that a list did not find, and the start if it is truly absent. */
  const bring = Effect.gen(function* () {
    if ((yield* Clock.currentTimeMillis) < pausedUntil)
      return yield* down("the last try was a moment ago");
    const status = yield* Answers.status(
      (yield* run(["system", "status", "--format", "json"])).stdout,
    );
    if (status === "running") return;
    if (status !== "unregistered") return yield* failed(`its service is ${status}`);
    // `status` looks only where this login may register one. A service from another login is still a process of ours.
    const { code, stdout } = yield* ps(["-x", "-o", "comm="]).pipe(
      Effect.mapError(({ detail }) => failed(`ps: ${detail}`)),
    );
    const running = new TextDecoder().decode(stdout);
    if (code !== 0 || running.trim() === "") return yield* failed("ps did not say what runs");
    if (running.includes("container-apiserver"))
      return yield* failed("its service runs and does not answer");
    // The tool would make a missing folder, and then every container seems to be gone.
    const folder = data ?? computer.data;
    const there = isAbsolute(folder)
      ? yield* Effect.timeoutOption(computer.there(folder), time)
      : Option.some(false);
    // A disk of another computer may not answer. Each question to it holds a thread of this process, so few are asked.
    if (Option.isNone(there))
      return yield* pauses(
        stuck(folder, data === undefined ? "" : ", or correct containers.data"),
        "its data folder has not answered",
      );
    if (!there.value)
      return yield* stays(
        data === undefined ? NO_FOLDER : away(data),
        "its data folder is not there",
      );
    const named = data === undefined ? [] : ["--app-root", data];
    /** A sentence that ends with the start to type, over the same folder as ours. */
    const typed = (sentence: string) =>
      data === undefined ? sentence : `${sentence} --app-root ${quoted(data)}`;
    const start = yield* Effect.result(
      run(["system", "start", "--disable-kernel-install", ...named]),
    );
    if (Result.isSuccess(start) && start.success.code === 0) {
      said = undefined;
      return yield* Effect.logInfo(STARTED);
    }
    // One that we cut off may work yet, and then the next list finds the service. The tool itself waits for longer.
    if (Result.isFailure(start) && start.failure.reason === "failed")
      return yield* pauses(typed(SLOW), "the start has not answered yet");
    return yield* pauses(
      typed(FAILED),
      Result.isSuccess(start)
        ? `the start ended with ${start.success.code}: ${start.success.stderr}`
        : start.failure.detail,
    );
  });

  const lock = Semaphore.makeUnsafe(1);
  let rounds = 0;
  let last: Exit.Exit<void, Refused> = Exit.void;
  /** Whoever waited while another looked takes that answer, so nobody waits for more than one hang. */
  const up = Effect.suspend(() => {
    const asked = rounds;
    return Effect.suspend(() =>
      rounds !== asked
        ? last
        : bring.pipe(
            Effect.exit,
            Effect.tap((exit) =>
              Effect.sync(() => {
                rounds += 1;
                last = exit;
              }),
            ),
            Effect.flatten,
          ),
    ).pipe(Semaphore.withPermit(lock));
  });

  return Effect.fnUntraced(function* (list) {
    const first = yield* list;
    if (absent(first)) {
      yield* up;
      return yield* list;
    }
    // It runs, whoever started it, so the next time it is down is news.
    if (first.code === 0) said = undefined;
    return first;
  });
};
