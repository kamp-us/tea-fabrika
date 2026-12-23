/**
 * Brings up the container service where none runs. A service that runs is never started again, moved or stopped, and one
 * that hangs is only told. A wrong start could open a data folder that is not the one in use, so whatever is unclear
 * starts nothing.
 */
import { isAbsolute } from "node:path";

import { Clock, Duration, Effect, Exit, Semaphore } from "effect";

import { Refused } from "../values.ts";
import * as Answers from "./answers.ts";
import type { Computer } from "./computer.ts";
import type { Ended, Run } from "./tool.ts";

const STARTED = "The container service did not run, so it was started.";
const NEVER =
  "The container service was never started on this computer. Run: container system start";
const FAILED =
  "The container service does not run and could not be started. Run: container system start";
const away = (data: string) =>
  `The data folder of the container service is not there: ${data}. Connect its disk, or correct the setting containers.data.`;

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

  /** One look at a service that a list did not find, and the start if it is truly absent. */
  const bring = Effect.gen(function* () {
    if ((yield* Clock.currentTimeMillis) < pausedUntil)
      return yield* down("the last start failed a moment ago");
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
    const there = computer.there(folder).pipe(
      // A disk of another computer may not answer.
      Effect.timeoutOrElse({ duration: time, orElse: () => Effect.succeed(false) }),
    );
    if (!isAbsolute(folder) || !(yield* there))
      return yield* stays(data === undefined ? NEVER : away(data), "its data folder is not there");
    const named = data === undefined ? [] : ["--app-root", data];
    const start = yield* Effect.exit(
      run(["system", "start", "--disable-kernel-install", ...named]),
    );
    if (Exit.isSuccess(start) && start.value.code === 0) {
      said = undefined;
      return yield* Effect.logInfo(STARTED);
    }
    pausedUntil = (yield* Clock.currentTimeMillis) + Duration.toMillis(time);
    return yield* stays(
      data === undefined ? FAILED : `${FAILED} --app-root "${data}"`,
      Exit.isSuccess(start)
        ? `the start ended with ${start.value.code}: ${start.value.stderr}`
        : "the start gave no answer",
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
