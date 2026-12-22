import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Context, Effect, Exit, FileSystem, Schedule, Scope } from "effect";
import { vi } from "vitest";

import { disk, fileOf, seed } from "./node.test-support.ts";
import { Computer, openWith, prepare } from "./node.ts";
import { decisions, setup } from "./RoomFlow.test-support.ts";
import { shared } from "./RoomFlow.ts";
import { issue, place } from "./Routing.test-support.ts";
import { read } from "./Send.test-support.ts";
import { words } from "./Waiting.test-support.ts";

// Fixed: real files and real loopback connections. The orders are drawn in `Waiting.test.ts`.
// Plants: have the reconnect ignore the decision; keep the wait in the prompt's memory; send a launch whose version was not known.
it.live(
  "W14 scenario: launches typed offline outlive the prompt, a canceled one and one of an unknown version never leave, and the other leaves once on a real reconnect",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
        Effect.promise(() => realpath(path)),
      );
      const original = dns.lookup;
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
            if (host !== "mini.local" && host !== "127.0.0.1")
              throw new Error("unexpected network");
            Reflect.apply(original, dns, ["127.0.0.1", ...args]);
          }),
        ),
        (spy) => Effect.sync(() => spy.mockRestore()),
      );
      const f = yield* setup({ id: 5, word: 7, order: false }, Effect.void, shared, "kit");
      yield* Effect.forEach(["reader", "user"], (relation) => f.grant("kit", relation));
      const home = yield* scratch;
      const file = yield* fileOf;
      const project = openWith(
        {
          ...f.installed,
          file,
          authorityHome: yield* scratch,
          senders: [f.host],
          shell: f.options,
        },
        () => Effect.succeed(Context.empty()),
      );
      yield* Effect.scoped(project);
      yield* seed(file, f.ledger);
      const prepared = yield* prepare(f.project, f.member, f.laptopKey, home);
      const options = { name: "waiting", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
      const network = yield* Scope.fork(yield* Effect.scope);
      const service = (yield* Scope.provide(project, network)).gateway!;
      const binding = yield* service.register(prepared);
      const input = JSON.stringify(yield* Scope.provide(service.setup(options), network));
      const laptop = Effect.gen(function* () {
        const runner = yield* openWith(
          {
            computer: Computer.cases.personal.make({ project: f.project, place, owner: f.member }),
            file: join(home, "history.db"),
            programs: [],
            senders: [binding.sender],
          },
          () => Effect.succeed(Context.empty()),
        );
        const calls = yield* runner.attach(binding, []);
        const alone = (line: string) =>
          issue(calls, runner.fabsh({ requests: calls.requests }).exec(f.path, line));
        return { runner, calls, alone };
      });
      const launch = (n: number) => `ci --ticket ${n} as t${n}`;
      const waits = (label: string) => ({ request: { text: words.connection(label) } });

      yield* Effect.scoped(
        Effect.gen(function* () {
          const { runner, calls } = yield* laptop;
          const { remote } = yield* calls.connect(input);
          const open = Effect.map(
            issue(calls, runner.fabsh({ remote }).prompt(f.path)),
            (prompt) => (line: string) => issue(calls, prompt.line(line)),
          );
          const known = yield* open;
          const unknown = yield* open;
          expect(yield* known("from /public/kit use ci")).toEqual({ _tag: "local" });
          yield* Scope.close(network, Exit.void);
          expect(yield* known(launch(1))).toMatchObject(waits("r1"));
          expect(yield* known(launch(2))).toMatchObject(waits("r2"));
          yield* unknown("from /public/kit use ci");
          expect(yield* unknown(launch(3))).toMatchObject(waits("r3"));
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { alone } = yield* laptop;
          expect(yield* alone("stop --request r1")).toMatchObject({ text: words.canceled("r1") });
        }),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const service = (yield* project).gateway!;
          const again = JSON.stringify(yield* service.listen(options));
          const { calls, alone } = yield* laptop;
          const list = calls.requests.list.pipe(
            Effect.map((items) => items.map(({ ending }) => ending?._tag)),
          );
          expect(yield* list).toEqual(["canceled", undefined, undefined]);
          yield* Effect.forkScoped(calls.run(again, () => Effect.void));
          yield* Effect.repeat(list, {
            until: (endings) => !endings.includes(undefined),
            schedule: Schedule.spaced("10 millis"),
          });
          expect(yield* list).toEqual(["canceled", "dispatched", "uncertain"]);
          expect(yield* alone("stop --request r2")).toMatchObject({
            fault: { explanation: words.left("r2") },
          });
          yield* Effect.repeat(
            Effect.sync(() => f.starts.length),
            {
              until: (n) => n > 0,
              schedule: Schedule.spaced("10 millis"),
            },
          );
        }),
      );
      const ledger = yield* disk(file);
      expect(f.starts).toEqual([2]);
      expect(yield* read(ledger, "os/prepared")).toHaveLength(1);
      expect(yield* read(ledger, "os/sends")).toMatchObject([
        { metadata: { identity: { senders: [binding.sender] } } },
      ]);
      expect(yield* decisions(ledger, 1)).toMatchObject([{ result: { _tag: "started" } }]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
