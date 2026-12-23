// The two private sockets between real processes and over real socket files (ticket 4422). This process asks; the one that answers is
// killed with calls open.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { dial } from "@kalfa/os/socket";
import { Effect, Fiber, Result } from "effect";
import { Socket } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { ask, calls, sample, type Side } from "./AgentsSocket.test-support.ts";

const folder = Effect.acquireRelease(
  Effect.sync(() => {
    const path = mkdtempSync(join(tmpdir(), "way-"));
    chmodSync(path, 0o700);
    return path;
  }),
  (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
);

// Plants: send open calls again at a new connection; never connect again.
it.live.each(["project", "agents"] as const)(
  "W3 the %s side comes back after two kills: open calls are asked again by nobody but the caller, and the next ones work",
  (side: Side) =>
    Effect.gen(function* () {
      const at = yield* folder;
      const log = join(at, "log");
      writeFileSync(log, "");
      const arrived = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
      const count = (name: string) => arrived().filter((one) => one === name).length;
      /** The call that is always answered, which shows that both ends are connected. */
      const free = side === "project" ? "lookup" : "resume";
      const held = calls.filter((call) => call.side === side && call.name !== free);
      const start = Effect.fnUntraced(function* (round: string, holding: boolean) {
        const child = yield* Effect.acquireRelease(
          Effect.sync(() =>
            spawn(
              process.execPath,
              [
                join(import.meta.dirname, "AgentsSocket.process.test-support.ts"),
                at,
                side,
                log,
                round,
                ...(holding ? [free] : []),
              ],
              { stdio: ["ignore", "pipe", "inherit"] },
            ),
          ),
          (process) => Effect.sync(() => process.kill("SIGKILL")),
        );
        const ended = once(child, "close");
        yield* Effect.promise(() => once(child.stdout, "data"));
        return {
          kill: Effect.promise(() => {
            child.kill("SIGKILL");
            return ended;
          }),
        };
      });
      const until = Effect.fnUntraced(function* (what: string, is: Effect.Effect<boolean>) {
        for (let left = 400; left > 0; left--) {
          if (yield* is) return;
          yield* Effect.sleep("25 millis");
        }
        return yield* Effect.die(what + " never came");
      });

      const asks = yield* ask(side).pipe(
        Effect.provideServiceEffect(Socket.Socket, dial(at, sockets[side])),
      );
      const connected = (round: string) =>
        Effect.gen(function* () {
          const given = yield* sample(round);
          yield* until(
            "a connection",
            Effect.map(Effect.result(asks(free, given[free].input)), (got) => {
              if (Result.isFailure(got)) expect(got.failure._tag).toBe("AgentsUnavailable");
              else expect(got.success).toEqual(given[free].answer);
              return Result.isSuccess(got);
            }),
          );
        });
      const waiting: Array<Fiber.Fiber<unknown, unknown>> = [];
      for (const [i, round] of ["first", "second"].entries()) {
        const { kill } = yield* start(round, true);
        yield* connected(round);
        const given = yield* sample(round);
        // Only a call that waits for a change asks again by itself.
        for (const { name } of held)
          if (name !== "changed") expect(count(name), name + " after a restart").toBe(i);
        const open = yield* Effect.forEach(held, ({ name }) =>
          Effect.forkChild(Effect.result(asks(name, given[name].input))),
        );
        yield* until(
          "every call",
          Effect.sync(() => held.every(({ name }) => count(name) > i)),
        );
        yield* kill;
        for (const [n, { name }] of held.entries()) {
          if (name === "changed") {
            waiting.push(open[n]!);
            continue;
          }
          yield* until(
            "the end of " + name,
            Effect.sync(() => open[n]!.pollUnsafe() !== undefined),
          );
          const got = yield* Fiber.join(open[n]!);
          expect(Result.isFailure(got) && got.failure._tag, name).toBe("AgentsUnavailable");
        }
      }
      yield* start("third", false);
      yield* connected("third");
      const given = yield* sample("third");
      for (const { name } of held) {
        const got = yield* Effect.result(asks(name, given[name].input));
        expect(got, name).toEqual(Result.succeed(given[name].answer));
        if (name !== "changed") expect(count(name), name + " in all").toBe(3);
      }
      for (const one of waiting) expect(yield* Fiber.join(one)).toEqual(Result.succeed(undefined));
    }).pipe(Effect.scoped),
  60_000,
);
