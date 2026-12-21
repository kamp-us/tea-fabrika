import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Effect, FileSystem, Path, Queue, Redacted, Stream, type Cause } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { server } from "../mcp/index.ts";
import { review, taken } from "../mcp/Server.test-support.ts";
import { open } from "./index.ts";
import { bytes, call, initialize, list, ready } from "./Serve.test-support.ts";

it.effect("S8 scenario: shipped command works from another directory once and drains on EOF", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const paths = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const cwd = yield* fs.makeTempDirectoryScoped();
    const socket = yield* Effect.gen(function* () {
      const bound = yield* server(review("review"), {
        sender: "local",
        check: () => Effect.succeed(true),
        send: () => Effect.void,
        read: () => Effect.succeed({ count: 7 }),
      });
      const { name, command, args, env } = Redacted.value(yield* open(bound, { version: "1" }));
      expect(name).toBe("review");
      expect(command).toBe(process.execPath);
      expect(args).toHaveLength(1);
      expect(paths.isAbsolute(args[0]!)).toBe(true);
      const vars: Record<string, string> = Object.fromEntries(env.map((v) => [v.name, v.value]));
      const socket = vars["KALFA_MCP_SOCKET"]!;
      const token = vars["KALFA_MCP_TOKEN"]!;
      expect(args.join(" ")).not.toContain(token);
      expect(yield* fs.exists(socket)).toBe(true);
      for (const mode of ["first", "again", "missing"]) {
        const input = yield* Queue.unbounded<Uint8Array, Cause.Done>();
        const child = yield* spawner.spawn(
          ChildProcess.make(command, args, {
            cwd,
            env: mode === "missing" ? {} : vars,
            stdin: Stream.fromQueue(input),
          }),
        );
        if (mode === "first") yield* Queue.offer(input, bytes(initialize));
        else yield* Queue.end(input);
        let index = 0;
        const output = child.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.tap(() =>
            Effect.gen(function* () {
              const i = index++;
              if (i === 0) yield* Queue.offer(input, bytes(ready + list));
              if (i === 1) {
                yield* Queue.offer(input, bytes(call(3, "note", { data: { line: "7" } })));
                yield* Queue.end(input);
              }
            }),
          ),
          Stream.runCollect,
        );
        const [out, err, code] = yield* Effect.all(
          [output, child.stderr.pipe(Stream.decodeText(), Stream.runCollect), child.exitCode],
          { concurrency: "unbounded" },
        );
        expect(err.join("")).not.toContain(token);
        if (mode === "first") {
          expect(code).toBe(0);
          expect(out.map((s) => JSON.parse(s))).toMatchObject([
            { id: 1, result: { serverInfo: { name } } },
            { id: 2, result: { tools: expect.any(Array) } },
            { id: 3, result: { structuredContent: taken } },
          ]);
        } else {
          expect(code).not.toBe(0);
          expect(out).toEqual([]);
        }
      }
      return socket;
    }).pipe(Effect.scoped);
    expect(yield* fs.exists(socket)).toBe(false);
    expect(yield* fs.exists(paths.dirname(socket))).toBe(false);
  }).pipe(Effect.provide(NodeServices.layer)),
);
