import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import cli from "@kalfa/cli/package.json" with { type: "json" };
import { Effect, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import os from "../package.json" with { type: "json" };

it.effect(
  "O8 scenario: OS runs the installed command once with its arguments, working folder and exit status",
  () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const bin = path.resolve(import.meta.dirname, "..", os.bin.kalfa);
      const cwd = path.resolve(import.meta.dirname, "../../../fabrikalfa/app");
      const run = Effect.fnUntraced(function* (arg: string) {
        const child = yield* spawner.spawn(
          ChildProcess.make(process.execPath, [bin, arg], {
            cwd,
            extendEnv: true,
            env: { KALFA_HERE: undefined, KALFA_SKIP_INFER: undefined },
          }),
        );
        const [out, code] = yield* Effect.all(
          [child.stdout.pipe(Stream.decodeText(), Stream.runCollect), child.exitCode],
          { concurrency: "unbounded" },
        );
        return { out: out.join(""), code };
      }, Effect.scoped);
      expect(yield* run("--version")).toEqual({ code: 0, out: `kalfa v${cli.version}\n` });
      expect((yield* run("--invalid")).code).toBe(2);
      const records = yield* run("records");
      expect(records.code).toBe(0);
      expect(records.out.match(/^decisions\t/gmu)).toHaveLength(1);
    }).pipe(Effect.provide(NodeServices.layer)),
);
