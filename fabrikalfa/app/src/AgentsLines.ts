/** The words the agents process says to the person who started it. They change here alone. */
import { UnknownTurn } from "@kalfa/agents/ledger";
import * as Mac from "@kalfa/agents/mac";
import { Refused } from "@kalfa/container";
import * as Worktree from "@kalfa/git/Worktree";
import type { Line } from "@kalfa/os/command";
import { Cause, Clock, Duration, Effect, Schema } from "effect";

/** What starts it. The last word is its key in `command.ts`. */
const serveAgents = "kalfa project serve agents";
const folders = Worktree.PATH.replaceAll(":", ", ");
const again = `Then run: ${serveAgents}`;

/** The container tool is not asked to start its service for a stop, so a person has to see to that. */
const still =
  "Nobody saw the older program of that agent stop, so it may still run. A question that waits tries the stop again by itself about once a minute, and the stop works only while the container service runs.";
/** A cut answer waits for a stop that is seen, or for an open that passes. */
const unlisted =
  "No container of that agent is listed in the container service, so nothing shows that its older program ended, and the answer that was cut stays open. The service may run over another data folder: check that first, as the README says. The wait ends once that container is listed again and stops. It also ends once the reviewed image is in the service and the agent's files are there. After a change of agents.image, start the agents process again.";
const unreviewed =
  "Claude does not start, since the image in agents.image is not the one that this kalfa was reviewed with.";

export const lines = {
  gitTooOld: (found: string, needs: string) =>
    `The agents process needs Git ${needs} or newer, and found Git ${found}. It looks for Git in these folders, in this order: ${folders}. Install a newer Git there. ${again}`,
  noGit: `The project's Git folder could not be read. Check that Git 2.39 or newer is in one of these folders: ${folders}. ${again}`,
  noBook: `The file agents.db in the project's folder cannot be used. Stop every other program that has it open, and check that this account may write it. ${again}`,
  noSocket: `The agents process could not open its socket agents.sock in the project's folder. Check that only this account may open that folder. ${again}`,
  away: "The project does not run, so no agent gets work. Start it with: kalfa project serve. The agents process goes on by itself once it is there.",
  other: `The project runs another version of kalfa, so no agent gets work. Stop both, and start them again from the same one: ${serveAgents}, and kalfa project serve.`,
  stuck:
    "The project runs, and for a minute it gave no answer that its agents can use, so some of their work waits. It is asked again by itself. If agents stay quiet, stop the project and start it again with: kalfa project serve.",
  claude:
    "agents.harnesses names Claude Code in a way that this kalfa does not start. Write its command exactly as the README does.",
  chat: "The image in agents.image is not the one that this kalfa was reviewed with, so Claude does not start in it. Another build of the same files is another image. Agents with other harnesses are not affected.",
  still,
  unlisted,
  taken:
    "A session of this agent held a chat with Claude, and its row in agents.harnesses is not Claude's command now, so nothing starts in it and its files stay. Put Claude's command back in that row, then configure the project and start it again, as the README says.",
  failed:
    "Something failed in the agents process. A prompt that waits is tried again by itself. If this line comes back, start the agents process again.",
} as const;

/** What is wrong with this computer, whichever agent asks. */
const TROUBLES: Partial<Record<Refused["reason"], string | null>> = {
  missing: "The container tool did not start. Check that it is installed.",
  // The container package says one line for each case where its service stays down, and it alone knows whether a start was tried.
  service: null,
  image:
    "The image in agents.image is not in the container service. If you built it before, the service may run over another data folder: check that first, as the README says. Else build it.",
  failed:
    "The container tool failed or took too long, or its answer was not understood. It is asked again by itself.",
};
const rebuild =
  "The image in agents.image was built without a part that keeps agents apart. Build it again as the README says.";
const troubleOf = ({ reason, rebuild: old }: Pick<Refused, "reason" | "rebuild">) =>
  old ? rebuild : reason in TROUBLES ? TROUBLES[reason] : Mac.words[reason];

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
  const trouble = (refused: Parameters<typeof troubleOf>[0]) => {
    const say = troubleOf(refused);
    return say ? once(say) : Effect.void;
  };
  return {
    away: wait(lines.away),
    other: wait(lines.other),
    stuck: wait(lines.stuck),
    trouble,
    /** A cause may hold a prompt, so none of its text is said. */
    failure: (cause: Cause.Cause<unknown>) => {
      const loud = cause.reasons
        .filter((reason) => !Cause.isInterruptReason(reason))
        .map((reason) => (reason._tag === "Fail" ? reason.error : reason.defect))
        .filter((error) => !isUnreachable(error) && !isUnknown(error));
      if (loud.length === 0) return Effect.void;
      const refused = loud.find(isRefused);
      if (refused) return trouble(refused);
      const unseen = loud.find(isNotStopped);
      if (unseen) {
        const left = unseen.unlisted ? lines.unlisted : lines.still;
        // Where the container package said no first, its own line says why, and nothing of the reviewed image is claimed.
        return isRefused(unseen.first)
          ? Effect.andThen(trouble(unseen.first), once(left))
          : once(`${isTaken(unseen.first) ? lines.taken : unreviewed} ${left}`);
      }
      if (loud.some(isTaken)) return once(lines.taken);
      return once(loud.some(isNotForChat) ? lines.chat : lines.failed);
    },
  };
};
/** The start check of a chat said no. */
const isNotForChat = Schema.is(Schema.Struct({ _tag: Schema.Literal("NotForChat") }));
/** A chat started in this home, and what should start in it now is no chat. */
const isTaken = Schema.is(
  Schema.Struct({ _tag: Schema.Literal("NotForChat"), part: Schema.Literal("home") }),
);
/** A chat's no by the image, and nobody saw what an earlier process left running there stop. `first` is that no. */
const isNotStopped = Schema.is(
  Schema.Struct({
    _tag: Schema.Literal("NotStopped"),
    first: Schema.optionalKey(Schema.Unknown),
    unlisted: Schema.optionalKey(Schema.Boolean),
  }),
);
/** The project did not answer, or an agent of it is not up yet. `away`, `other` and `stuck` say it when that is news: only the socket knows. */
const isUnreachable = Schema.is(
  Schema.Struct({
    _tag: Schema.Literal("AgentsUnavailable"),
    reason: Schema.Struct({ _tag: Schema.Literal("Unreachable") }),
  }),
);
/** The end of a turn that was cut is not known yet. It is held and looked at again by itself. */
const isUnknown = Schema.is(UnknownTurn);
