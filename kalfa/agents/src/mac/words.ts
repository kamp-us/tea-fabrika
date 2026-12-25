/**
 * What a person reads when a container is refused, or a home stays. A refusal's own detail goes to the private log alone. An
 * installed project does not show the first kind to the asker yet: step 6 of https://github.com/kamp-us/tea-fabrika/issues/4422#issuecomment-7987439149.
 */
import type { Refused } from "@kalfa/container";
import { Schema } from "effect";

import type { Finished } from "./homes.ts";

const untested =
  "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.";

export const words = {
  missing:
    "The agent did not start: this computer cannot run the container tool that keeps agents apart. It tries again by itself.",
  service:
    "The agent did not start: the container service on this computer does not run. It tries again by itself.",
  image:
    "The agent did not start: the approved agent image is not in the container service, which may run over another data folder. It tries again by itself.",
  foreign:
    "The agent did not start: something else on this computer has its container's name. It tries again by itself.",
  lost: "The agent did not start: its files are gone from this computer. No empty ones were made. Stop the job to end it.",
  mounted: untested,
  rights: untested,
  unproven: untested,
  rules: untested,
  reachable: untested,
  failed:
    "The agent did not start: the container tool gave no usable answer. It tries again by itself.",
  /** The two that are no refusal of a container: the start check of a chat said no. */
  chat: "The agent did not start: its image is not the one for a chat, which keeps a login safe. Once this project's agents run in that image, it goes on by itself.",
  taken:
    "The agent did not start: its session held a chat with Claude, and it is not set to run Claude now. With Claude's command in its settings again, it goes on by itself.",
} as const satisfies Readonly<Record<Refused["reason"] | "chat" | "taken", string>>;
/** One of the sentences above, so nothing else can reach a person through it. */
export const Sentence = Schema.Literals([...new Set(Object.values(words))]);
export type Sentence = typeof Sentence.Type;

const unread = "Kept on this computer: its work could not be read.";

/** Why the home of a finished job stays, for whoever shows it. */
export const keptWords: Readonly<Record<Extract<Finished, { _tag: "kept" }>["why"], string>> = {
  commits: "Kept on this computer: commits that are not published.",
  changes: "Kept on this computer: changes that are in no commit.",
  branches: "Kept on this computer: work on another branch, a tag or a stash.",
  open: "Kept on this computer: its session is still open.",
  unread,
  missing: unread,
  service: unread,
  image:
    "Kept on this computer: the approved agent image is not in the container service, which may run over another data folder.",
  foreign: unread,
  lost: unread,
  mounted: unread,
  rights: unread,
  unproven: unread,
  rules: unread,
  reachable: unread,
  failed: unread,
};
