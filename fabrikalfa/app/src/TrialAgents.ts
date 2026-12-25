/**
 * The agents process of one disposable trial: every agent in one container, one conversation open at a time. Only `trial.ts` loads this,
 * so the installed `kalfa` has none of it. The page is `../TRIAL.md`.
 */
import { createHash } from "node:crypto";

import { type Trial, agentsProcessWith } from "./AgentsCommand.ts";

export const lines = {
  chatsOnly:
    "This is a trial, and it runs Claude as a chat alone. Let agents.harnesses name only Claude's own command, as the README does.",
  start: (name: string) =>
    `Trial: one conversation at a time, in one container. Throw this project away after it, with the container, the volume and the network named ${name}.`,
  waits: (who: string, holder: string) =>
    (who === holder
      ? `@${who} waits: its conversation in another room is the one that is open in this trial. It starts by itself`
      : `@${who} waits. @${holder} has the one open conversation of this trial. @${who} starts by itself`) +
    `, about a minute after the last answer there. An answer has no time limit. To cut a long one, type stop here and start the agents process again: both conversations stay.`,
};

const trial: Trial = {
  chatsOnly: lines.chatsOnly,
  open: (folder, say) => {
    const name = "kalfa-trial-" + createHash("sha256").update(folder).digest("hex").slice(0, 16);
    return {
      start: lines.start(name),
      local: { oneOpen: { name, waits: (who, holder) => say(lines.waits(who, holder)) } },
    };
  },
};
export const trialProcess = agentsProcessWith(trial);
