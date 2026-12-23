import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { Duration, Effect, Fiber, Match, Queue, type Scope, Stream, Terminal } from "effect";

import type { roomAgents } from "./AgentLine.ts";
import type { Link } from "./Connection.ts";
import type { Fabsh } from "./Fabsh.ts";
import { access, type ConnectionFailed, failed } from "./ProjectFile.ts";
import type { roomRestarts } from "./RoomRestarts.ts";
import type { Prompt } from "./RoomSocket.ts";
import type { SendFailed } from "./Send.ts";
import { terminal } from "./Terminal.ts";
import { SendDoor } from "./Tree.ts";
import { diagnostic } from "./Up.ts";

/** The receiver's one connection, as its prompts see it. */
export type Line =
  | { readonly _tag: "away" }
  | { readonly _tag: "live"; readonly link: Link }
  | { readonly _tag: "ended"; readonly error: ConnectionFailed };

const temporary = failed("temporary");
const waits = (cause: SendFailed) =>
  cause.connection ? cause.connection.reason === "temporary" : cause.reason === "unavailable";
const explain = (cause: SendFailed, name: string, room: string) =>
  cause.connection
    ? diagnostic(cause.connection, name)
    : cause.reason === "unauthenticated"
      ? diagnostic(access(), name)
      : `Couldn’t open ${room}. Check the path and your access. [os.room]`;

interface Host {
  readonly line: () => Line;
  /** The open prompts. Each is told of every room a wake names, and with no room when the connection comes back. */
  readonly wakes: Set<(room?: string) => void>;
  /** The receiver's own scope, which outlives every prompt. */
  readonly scope: Scope.Scope;
  readonly name: string;
  readonly retry: Duration.Duration;
  readonly door: SendDoor["Service"];
  /** What a member may restart, where a person can approve that. */
  readonly restarts?: ReturnType<typeof roomRestarts>;
  /** The agents of the person this computer signs for. */
  readonly agents?: ReturnType<typeof roomAgents>;
  readonly remote: (link: Link) => NonNullable<Fabsh["remote"]>;
  readonly shell: (options: Fabsh) => Parameters<typeof terminal>[0];
}

/**
 * The receiver's connection for its prompts. Interrupting an exchange closes the connection.
 * Run each one in the receiver's scope, so a prompt cut off while it waits cannot do that.
 */
export const share =
  (line: Host["line"], scope: Scope.Scope): Link["exchange"] =>
  (op) =>
    Effect.suspend(() =>
      Match.valueTags(line(), {
        away: () => Effect.fail(temporary()),
        ended: ({ error }) => Effect.fail(error),
        live: ({ link }) =>
          // A canceled export must reach the connection, which gives up its turn and stays open.
          op._tag === "exportRoom"
            ? link.exchange(op)
            : link.exchange(op).pipe(Effect.forkIn(scope), Effect.flatMap(Fiber.join)),
      }),
    );

/** Opens room prompts on the receiver's connection. None of them dials. */
export const prompts = (host: Host): Prompt<Terminal.Terminal> => {
  const { line, name } = host;
  const exchange = share(line, host.scope);
  return Effect.fnUntraced(function* ({ room, folder }, say, gone) {
    // The receiver saves the file, but the name was typed in the person's own tab.
    const locate = (path: string) =>
      resolve(folder, /^~(?:\/|$)/u.test(path) ? join(homedir(), path.slice(1)) : path);
    const screen = yield* Terminal.Terminal;
    let started = false;
    // One slot: a wake that still waits covers every post before the read it causes.
    const woken = yield* Queue.sliding<Duration.Duration>(1);
    let pinned: string | undefined;
    const wake = (posted?: string) => {
      // After a lost connection every tab may have missed a post. They look one after the other.
      const turn = posted === undefined ? [...host.wakes].indexOf(wake) : 0;
      if (posted === undefined || posted === pinned)
        Queue.offerUnsafe(woken, Duration.millis(Math.min(turn * 200, 1000)));
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => host.wakes.add(wake)),
      () => Effect.sync(() => host.wakes.delete(wake)),
    );
    const watched = Terminal.make({
      ...screen,
      readInput: Effect.tap(screen.readInput, () =>
        Effect.sync(() => {
          started = true;
        }),
      ),
    });
    for (let told = false; ; told = true) {
      const state = line();
      if (state._tag === "ended") return diagnostic(state.error, name);
      if (state._tag === "live") {
        const link = { ...state.link, exchange };
        const told = () => wake(pinned);
        const own = host.remote(link);
        const restarts = host.restarts?.(state.link, link, own, told) ?? own;
        const remote = host.agents?.(state.link, link, restarts, told) ?? restarts;
        const shell = host.shell({ remote });
        const result = yield* terminal(
          {
            prompt: (path) =>
              Effect.map(shell.prompt(path), (prompt) => ({
                ...prompt,
                locate,
                display: Effect.tap(prompt.display, ({ pin }) =>
                  Effect.sync(() => {
                    pinned = pin.room;
                  }),
                ),
              })),
          },
          room,
          Stream.fromQueue(woken).pipe(Stream.mapEffect(Effect.sleep)),
        ).pipe(
          Effect.provideService(SendDoor, host.door),
          Effect.provideService(Terminal.Terminal, watched),
          // The receiver's end of the screen never fails: a command that is gone is not told.
          Effect.catchTag("PlatformError", Effect.die),
          Effect.result,
        );
        if (result._tag === "Success") return;
        const cause = result.failure;
        if (!waits(cause)) return explain(cause, name, room);
        // The person left while the project was away. There is nothing to wait for.
        if (started) return;
      }
      if (!told) yield* say(diagnostic(temporary(), name));
      const left = yield* Effect.raceFirst(
        Effect.as(Effect.sleep(host.retry), false),
        Effect.as(gone, true),
      );
      if (left) return;
    }
  }, Effect.scoped);
};
