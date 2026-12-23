/** The words the agents process says to the person who started it. They change here alone. */
import * as Mac from "@kalfa/agents/mac";
import { Refused } from "@kalfa/container";
import * as Worktree from "@kalfa/git/Worktree";
import type { Line } from "@kalfa/os/command";
import { Cause, Clock, Duration, Effect, Schema } from "effect";

/** What starts it. The last word is its key in `command.ts`. */
const serveAgents = "kalfa project serve agents";
const folders = Worktree.PATH.replaceAll(":", ", ");
const again = `Then run: ${serveAgents}`;

export const lines = {
  gitTooOld: (found: string, needs: string) =>
    `The agents process needs Git ${needs} or newer, and found Git ${found}. It looks for Git in these folders, in this order: ${folders}. Install a newer Git there. ${again}`,
  noGit: `The project's Git folder could not be read. Check that Git 2.39 or newer is in one of these folders: ${folders}. ${again}`,
  noBook: `The file agents.db in the project's folder cannot be used. Stop every other program that has it open, and check that this account may write it. ${again}`,
  noSocket: `The agents process could not open its socket agents.sock in the project's folder. Check that only this account may open that folder. ${again}`,
  away: "The project does not run, so no agent gets work. Start it with: kalfa project serve. The agents process goes on by itself once it is there.",
  other: `The project runs another version of kalfa, so no agent gets work. Stop both, and start them again from the same one: ${serveAgents}, and kalfa project serve.`,
  failed:
    "Something failed in the agents process. A prompt that waits is tried again by itself. If this line comes back, start the agents process again.",
} as const;

/** What is wrong with this computer, whichever agent asks. */
const TROUBLES: Partial<Record<Refused["reason"], string>> = {
  missing: "The container tool did not start. Check that it is installed.",
  service: "The container service on this computer is not running. Kalfa keeps trying to start it.",
  image:
    "The image in agents.image is not in the container service. If you built it before, the service may run over another data folder: check that first, as the README says. Else build it.",
  failed:
    "The container tool failed or took too long, or its answer was not understood. It is asked again by itself.",
};
const rebuild =
  "The image in agents.image was built without a part that keeps agents apart. Build it again as the README says.";
const troubleOf = ({ reason, rebuild: old }: Pick<Refused, "reason" | "rebuild">) =>
  old ? rebuild : (TROUBLES[reason] ?? Mac.words[reason]);

const isRefused = Schema.is(Refused);
/** A trouble that goes on comes back at least each minute. One that was gone for longer than this is a new one. */
const GONE = Duration.minutes(2);

/** The lines of one start of the process. What goes on is said once, however often it comes back. */
export const saying = (line: Line) => {
  const heard = new Map<string, number>();
  const wait = (say: string) => line("waiting", { say });
  const once = (say: string) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) => {
      const last = heard.get(say);
      heard.set(say, now);
      return last !== undefined && now - last < Duration.toMillis(GONE) ? Effect.void : wait(say);
    });
  const trouble = (refused: Parameters<typeof troubleOf>[0]) => once(troubleOf(refused));
  return {
    away: wait(lines.away),
    other: wait(lines.other),
    trouble,
    /** A cause may hold a prompt, so none of its text is said. */
    failure: (cause: Cause.Cause<unknown>) => {
      const [first] = cause.reasons.flatMap((reason) => {
        const error =
          reason._tag === "Fail" ? reason.error : reason._tag === "Die" ? reason.defect : undefined;
        return [error];
      });
      if (isRefused(first)) return trouble(first);
      return isAway(first) || Cause.hasInterruptsOnly(cause) ? Effect.void : once(lines.failed);
    },
  };
};
/** The project did not answer, and `away` or `other` says so already. */
const isAway = Schema.is(
  Schema.Struct({
    _tag: Schema.Literal("AgentsUnavailable"),
    reason: Schema.Struct({ _tag: Schema.Literal("Unreachable") }),
  }),
);
