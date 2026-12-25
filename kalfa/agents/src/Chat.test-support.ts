/** Test code only: both ways that start a chat, and what the chat image holds, by hand and by its own files. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { Effect } from "effect";

import type { Install } from "./Mac.test-support.ts";
import * as Mac from "./mac.ts";

/** The reviewed image, by hand. In memory any image can have this name. A real container gets a stand-in under it. */
export const REVIEW =
  "kalfa-chat:1@sha256:414174f81e7c7b34beec9858997b84740669c3dc19cd198711350c3e2fee4b57";

/** How the project begins each prompt of a mention, by hand. A chat is sent nothing that begins in another way. */
export const OPENING = "ada mentioned you in a room of a project. The message follows.\n";

/** `makeApart` as an installed project uses it, with the project's half beside it. The asker hears what it is told. */
const makeApart: Install = (book, host, { current, mayUse, ...local }, ...more) =>
  Effect.gen(function* () {
    const asked = new Map<string, Mac.Origin>();
    const side = yield* Mac.projectSide({
      current: ({ origin, action, reference }) => {
        if (reference !== null) asked.set(reference, origin);
        return Effect.map(current(origin, action), ({ senders, owner, payer }) => ({
          origin,
          senders,
          owner,
          payer,
        }));
      },
      mayUse,
    });
    const project: Mac.ProjectSide = {
      ...side,
      refuse: ({ reference, why }) =>
        current(asked.get(reference)!, "state").pipe(
          Effect.flatMap(({ refuse }) => refuse({ _tag: "separation", why })),
          Effect.orDie,
        ),
    };
    return yield* Mac.makeApart(book, host, local, project, ...more);
  });
/** What the package exports to run a chat: in the project's own process, and apart from it as every installed project does. */
export const ways: Readonly<Record<string, Install>> = {
  "in the project's process": Mac.make,
  "in a process apart": makeApart,
};

/** The person's one line. */
export const ASKER =
  "The agent did not start: its image is not the one for a chat, which keeps a login safe. Once this project's agents run in that image, it goes on by itself.";
export const WORK = "/opt/kalfa-chat/work";
export const ADAPTER = "/opt/claude-agent-acp/0.109.1/node_modules/.bin/claude-agent-acp";

const own = (name: string) => readFileSync(new URL(`../claude/${name}`, import.meta.url));
/** The four files that decide, by where the image has them and the file of this repo that is put there. */
const FILES = [
  ["/etc/claude-code/managed-settings.json", "chat/managed-settings.json"],
  ["/etc/claude-code/managed-mcp.json", "chat/managed-mcp.json"],
  ["/opt/kalfa-chat/claude", "chat/claude"],
  ["/opt/claude-agent-acp/0.109.1/package-lock.json", "package-lock.json"],
] as const;
export const SUMS = FILES.map(
  ([path, file]) => `${createHash("sha256").update(own(file)).digest("hex")}  ${path}`,
);
type Machine = "arm64" | "x64";
/** All that the `Containerfile` puts into the two folders. */
export const listed = (machine: Machine) => [
  "d 755 0:0 /etc/claude-code>",
  "d 755 0:0 /opt/kalfa-chat/home/.claude>",
  "d 755 0:0 /opt/kalfa-chat/home>",
  "d 755 0:0 /opt/kalfa-chat/no-profiles>",
  "d 755 0:0 /opt/kalfa-chat/work>",
  "d 755 0:0 /opt/kalfa-chat>",
  "f 644 0:0 /etc/claude-code/managed-mcp.json>",
  "f 644 0:0 /etc/claude-code/managed-settings.json>",
  "f 755 0:0 /opt/kalfa-chat/claude>",
  "l 777 0:0 /opt/kalfa-chat/home/.claude/projects>/session/claude/projects",
  `l 777 0:0 /opt/kalfa-chat/unchanged>/opt/claude-agent-acp/0.109.1/node_modules/@anthropic-ai/claude-agent-sdk-linux-${machine}/claude`,
];
export const LAST = "looked";
export const textOf = (lines: readonly string[]) => lines.join("\n") + "\n";
/** What the look prints in the chat image. */
export const right = (machine: Machine = "arm64") => [...listed(machine), ...SUMS, LAST];
