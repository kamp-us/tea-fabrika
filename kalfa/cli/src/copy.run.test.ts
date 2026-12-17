// Ticket 3504, kalfa/cli, fix round 1: `defer` (internal/copy.ts), the run handed to the copy the repo installed.
// What the code does, as these laws hold it to: the other copy runs as `node <bin>` with the same arguments, in the repo's
// root, with the run folder and the guard in its environment, sharing the three standard streams, and not detached, so a
// signal sent to our process group reaches it too; a run ends with its code (0 and 1 as they are, any other 2); a bin file
// that is not there, or a copy Node will not start, is one clean `kalfa:` line with no path and no stack, and ends 2.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { binOf, foundOf, Handoff, run } from "./copy.run.test-support.ts";
import { defer } from "./internal/copy.ts";

const check = { arbitrary: { seed: 119120, runs: 100 } };

// D2. Plants: spawn detached (Effect's own default on POSIX, the code before this round), so the child leaves our process
// group and a Ctrl-C reaches only us: red on `detached`; pass `cwd` as the run folder: red on `cwd`; end 0 whatever the child
// ends with: red on the code.
it.effect.prop(
  "D2: defer runs `node <bin> <args>` in the repo's root with the run folder and the guard in its environment, the three streams shared, not detached, and ends with the copy's code (0 and 1 as they are, any other 2)",
  { draw: Handoff },
  ({ draw }) =>
    Effect.gen(function* () {
      const ran = yield* run(defer(binOf(draw), draw.args, foundOf(draw)), {
        ...draw,
        there: true,
      });
      const found = foundOf(draw);

      if (draw.ending === "refused") {
        return;
      }

      expect(ran.spawned).toHaveLength(1);

      const [command] = ran.spawned;

      expect(command?._tag).toBe("StandardCommand");

      if (command?._tag === "StandardCommand") {
        expect(command.command).toBe(process.execPath);
        expect(command.args).toEqual([binOf(draw), ...draw.args]);
        expect(command.options.cwd).toBe(found.root);
        expect(command.options.env).toEqual({ KALFA_HERE: found.here, KALFA_SKIP_INFER: "1" });
        expect(command.options.stdin).toBe("inherit");
        expect(command.options.stdout).toBe("inherit");
        expect(command.options.stderr).toBe("inherit");
        expect(command.options.detached).toBe(false);
      }

      expect(ran.value).toBe(draw.ending === 0 ? 0 : draw.ending === 1 ? 1 : 2);
      expect(ran.stderr).toEqual([]);
      expect(ran.stdout).toEqual([]);
    }),
  check,
);

// D3. Plants: leave out the look for the bin file: the other copy is spawned though its file is not there, and Node prints
// its stack; put the bin's path in the line: red on the path.
it.effect.prop(
  "D3: a bin file that is not there is not spawned, and a copy Node will not start is not either: each is one `kalfa:` line with no path and no stack, and the run ends 2",
  { draw: Handoff },
  ({ draw }) =>
    Effect.gen(function* () {
      const ran = yield* run(defer(binOf(draw), draw.args, foundOf(draw)), draw);

      if (draw.there && draw.ending !== "refused") {
        return;
      }

      if (!draw.there) {
        expect(ran.spawned, "no process is started for a file that is not there").toEqual([]);
      }

      expect(ran.value).toBe(2);
      expect(ran.stdout).toEqual([]);
      expect(ran.stderr).toHaveLength(1);
      expect(ran.stderr[0]).toMatch(/^kalfa: [^\n]+$/u);
      expect(ran.stderr[0]).not.toContain(draw.folder);
      expect(ran.stderr[0]).not.toMatch(/^\s+at |node:internal/mu);
    }),
  check,
);
