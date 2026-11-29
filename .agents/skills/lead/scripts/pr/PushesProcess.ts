// PushesProcess.layer: the Pushes service on the repo's own scripts. A push is botpush.mjs, the bot's
// one atomic push of the branch and the step notes. A
// branch outside `fabrikalfa/` is the person's own: the bot sends the notes alone, and git pushes
// the branch on the person's own login, never forced.

import { String as Str, pipe, Effect, Layer } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { lastLine, run } from "./command.ts";
import { Pushes, PushRefused } from "./Pushes.ts";

/** Whether the bot pushes `branch` itself: it takes only `fabrikalfa/` branches. */
export const isBotBranch = (branch: string): boolean => pipe(branch, Str.startsWith("fabrikalfa/"));

/** `scripts` is the lead's scripts folder, where the bot's push sits. */
export const make = (
  scripts: string,
): Effect.Effect<Pushes["Service"], never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const ran = (cmd: string, args: ReadonlyArray<string>, cwd: string) =>
      run(cmd, args, cwd).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));

    const step = Effect.fn("PushesProcess.step")(function* (cmd: string, args: ReadonlyArray<string>, dir: string) {
      const pushed = yield* ran(cmd, args, dir);

      if (pushed.code !== 0) {
        return yield* PushRefused.make({ reason: `${cmd} exited ${pushed.code}: ${lastLine(pushed)}` });
      }
    });

    const push = Effect.fn("PushesProcess.push")(
      function* (dir: string, branch: string, head: string) {
        const botpush = `${scripts}/botpush.mjs`;

        if (isBotBranch(branch)) {
          return yield* step("node", [botpush, dir, branch, head], dir);
        }

        yield* step("node", [botpush, dir, "-"], dir);
        yield* step("git", ["-C", dir, "push", "-q", "origin", `${head}:refs/heads/${branch}`], dir);
      },
      Effect.catchTag("PlatformError", (e) =>
        Effect.fail(PushRefused.make({ reason: `the push could not start: ${e.message}` })),
      ),
    );

    return Pushes.of({ push });
  });

/** The service as a layer. */
export const layer = (scripts: string): Layer.Layer<Pushes, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Layer.effect(Pushes, make(scripts));
