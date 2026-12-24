/**
 * The start check of a chat. Claude Code's own command starts in the one image that was reviewed, with that image's own files,
 * by one line, and in no other way.
 */
import { type Guest, Refused } from "@kalfa/container";
import { Duration, Effect, Schema, type Scope } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { row } from "../claude.ts";
import type { HarnessFailed } from "../values.ts";
import type { Streams } from "./client.ts";

/** The reviewed image. Another build of the same files has another digest, and nobody reviewed that one. */
const REVIEWED = "sha256:414174f81e7c7b34beec9858997b84740669c3dc19cd198711350c3e2fee4b57";

const MANAGED = "/etc/claude-code";
const OURS = "/opt/kalfa-chat";
const ADAPTER = "/opt/claude-agent-acp/0.109.1";
/** Where every chat starts, and where its session is opened. Only the image may write there. */
export const WORK = `${OURS}/work`;

/** SHA-256 of the files that decide what a chat may do. They are in `../../claude`, and a law holds the two together. */
const SUMS = {
  [`${MANAGED}/managed-settings.json`]:
    "d4be88d42fed82b9e71773045143daf72ed2d6a7be6b981821479a6bc6912b69",
  [`${MANAGED}/managed-mcp.json`]:
    "72dee0f049a568870d24803418d8d2ef69598c79cb670cb137e7bf91a6163a71",
  [`${OURS}/claude`]: "5af22e0de812136d84a067c46c4189da5cc1197ac6f2e127d145c85380e30922",
  [`${ADAPTER}/package-lock.json`]:
    "abf7a34751da954c782c590f614ff854ab5bb8b6cf7f94e86613a0280b31ed65",
};
/** All that is in the two folders, as `find` and `sort` print it: kind, mode, owner, path, and where a link leads. */
const files = (machine: "arm64" | "x64") => [
  `d 755 0:0 ${MANAGED}>`,
  `d 755 0:0 ${OURS}/home/.claude>`,
  `d 755 0:0 ${OURS}/home>`,
  `d 755 0:0 ${OURS}/no-profiles>`,
  `d 755 0:0 ${WORK}>`,
  `d 755 0:0 ${OURS}>`,
  `f 644 0:0 ${MANAGED}/managed-mcp.json>`,
  `f 644 0:0 ${MANAGED}/managed-settings.json>`,
  `f 755 0:0 ${OURS}/claude>`,
  `l 777 0:0 ${OURS}/home/.claude/projects>/session/claude/projects`,
  `l 777 0:0 ${OURS}/unchanged>${ADAPTER}/node_modules/@anthropic-ai/claude-agent-sdk-linux-${machine}/claude`,
];
/** What a file that is missing or closed says goes into the answer, so that it is another answer and not none. */
const LOOK = `export LC_ALL=C
/usr/bin/find ${MANAGED} ${OURS} -printf '%y %m %U:%G %p>%l\\n' 2>&1 | /usr/bin/sort
/usr/bin/sha256sum -- "$@" 2>&1
echo looked`;
const END = "\nlooked\n";
const answers = (["arm64", "x64"] as const).map(
  (machine) =>
    [...files(machine), ...Object.entries(SUMS).map(([path, sum]) => `${sum}  ${path}`)].join(
      "\n",
    ) + END,
);

/** The container is not the one for a chat. `part` says which look said so, and never what it saw. */
export class NotForChat extends Schema.TaggedError<NotForChat>()("NotForChat", {
  part: Schema.Literals(["image", "files"]),
}) {}

declare const checked: unique symbol;
/** A container that passed the check, for one start. Only `check` makes one. */
export interface ChatGuest {
  readonly [checked]: true;
  /** It takes nothing: the start is part of what was reviewed. */
  readonly start: Effect.Effect<Streams, HarnessFailed, Scope.Scope>;
}

/**
 * The check, for the image with this digest. It is exported for the laws of this package, which have no reviewed image. No
 * entry of the package leads here, and a law holds that.
 *
 * It takes `agents.image`, before anything of it is made or started. What it gives looks at the files of a container that was
 * made from that image, right after its start test and before any other program.
 */
export const checkOf = (digest: string) =>
  Effect.fnUntraced(function* (selected: string) {
    // The container package starts only what was made from the selected image. So this holds for the container as well.
    if (selected.split("@")[1] !== digest) return yield* new NotForChat({ part: "image" });
    return Effect.fnUntraced(function* (guest: Guest) {
      const said = new TextDecoder().decode(
        yield* guest.read(["/usr/bin/bash", "--norc", "-c", LOOK, "look", ...Object.keys(SUMS)], {
          bytes: 20_000,
          time: Duration.seconds(30),
        }),
      );
      if (!said.endsWith(END))
        return yield* new Refused({ reason: "failed", detail: "the look at the files was cut" });
      if (!answers.includes(said)) return yield* new NotForChat({ part: "files" });
      return {
        start: row()
          .start(WORK)
          .pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, guest.spawner)),
      } as ChatGuest;
    });
  });
export type Check = ReturnType<typeof checkOf>;
export const check: Check = checkOf(REVIEWED);
