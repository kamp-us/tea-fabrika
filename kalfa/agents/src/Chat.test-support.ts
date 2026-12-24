/** Test code only: a chat whose image is not the reviewed one, and what the chat image holds, by hand and by its own files. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { Effect } from "effect";

import { checkOf } from "./internal/chat.ts";
import type * as Mac from "./mac.ts";
import { guard } from "./mac/guard.ts";
import { joined } from "./mac/joined.ts";
import { summonsHere } from "./program/host.ts";

/** `Mac.make`, for laws alone: it takes the image with this digest for the reviewed one. */
export const makeWith = (digest: string): typeof Mac.make =>
  Effect.fnUntraced(function* (book, host, sessions) {
    const summons = yield* summonsHere(book);
    return yield* joined(book, yield* guard(book, host, sessions, checkOf(digest)), summons);
  });

/** The person's one line. */
export const ASKER =
  "The agent did not start: its image is not the one for a chat, which keeps a login safe.";
export const WORK = "/opt/kalfa-chat/work";
export const ADAPTER = "/opt/claude-agent-acp/0.109.1/node_modules/.bin/claude-agent-acp";

const own = (name: string) => readFileSync(new URL(`../claude/${name}`, import.meta.url));
/** The four files that decide, by where the image has them and the file of this repo that is put there. */
export const FILES = [
  ["/etc/claude-code/managed-settings.json", "chat/managed-settings.json"],
  ["/etc/claude-code/managed-mcp.json", "chat/managed-mcp.json"],
  ["/opt/kalfa-chat/claude", "chat/claude"],
  ["/opt/claude-agent-acp/0.109.1/package-lock.json", "package-lock.json"],
] as const;
export const SUMS = FILES.map(
  ([path, file]) => `${createHash("sha256").update(own(file)).digest("hex")}  ${path}`,
);
export type Machine = "arm64" | "x64";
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
