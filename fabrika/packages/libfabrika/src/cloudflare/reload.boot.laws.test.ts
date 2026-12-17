// P15 slice 1, fabrika/: the Project's boot pushes and its pending starts. The harness is reload.test-support.ts.
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as fc from "fast-check";
import { vi } from "vitest";

import { Start } from "../processes/Process.ts";
import { hash } from "../runtime/Built.ts";
import {
  baseFixture,
  code,
  install,
  instance,
  law,
  origin,
  PROGRAM,
  sourceFor,
} from "./reload.test-support.ts";

vi.mock("cloudflare:workers", () => ({ WorkerEntrypoint: class {}, DurableObject: class {} }));

describe("P15 slice 1: the brain installs and selects code", () => {
  it.live(
    "L4/L9: boot pushes finish before a later install so a delayed old push cannot replace the newly selected code",
    () =>
      law(
        (g) =>
          Effect.gen(function* () {
            const i = yield* instance(baseFixture());
            const pid = i.descriptors.get("counter:1")!.id;
            let k = baseFixture().k;
            const rounds = g(fc.integer, { min: 1, max: 4 });

            for (let n = 0; n < rounds; n++) {
              // Keep the process behind the selection so boot has a real swap to push.
              k += g(fc.integer, { min: 1, max: 9 });
              i.refusing.add("counter:1");
              const { digest: was } = yield* install(i, `before_boot_order_${n}`, {
                ...baseFixture(),
                k,
              });
              i.refusing.delete("counter:1");
              const entered = yield* Deferred.make<void>();
              const release = yield* Deferred.make<void>();
              i.swapGates.set(
                was,
                Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
              );
              yield* i.restart;
              yield* Deferred.await(entered).pipe(Effect.timeout("1 second"));
              const before = i.completed.length;
              k += g(fc.integer, { min: 1, max: 9 });
              const current = { ...baseFixture(), k };
              const digest = yield* hash(sourceFor(current));
              const arrived = yield* Deferred.make<void>();
              i.swapGates.set(digest, Deferred.succeed(arrived, undefined).pipe(Effect.asVoid));
              const installing = yield* Effect.forkScoped(install(i, `boot_order_${n}`, current));
              const early = yield* Deferred.await(arrived).pipe(Effect.timeoutOption("30 millis"));
              expect(
                Option.isNone(early),
                "a later install cannot push while the boot push is held",
              ).toBe(true);
              yield* Deferred.succeed(release, undefined);
              const answer = yield* Fiber.join(installing);
              yield* Effect.suspend(() =>
                Effect.succeed(i.completed.slice(before).some((p) => p.hash === was)),
              ).pipe(
                Effect.repeat({ until: Boolean, schedule: Schedule.spaced("1 millis") }),
                Effect.timeout("1 second"),
              );
              expect(answer.answer._tag).toBe("loaded");
              expect(i.completed.slice(before).map((p) => p.hash)).toEqual([was, digest]);
              expect(
                i.running.get(pid),
                "the last installed build keeps running after boot's delayed push",
              ).toBe(digest);
              expect(code(i).at(-1)?.body.hash).toBe(digest);
              i.swapGates.delete(was);
              i.swapGates.delete(digest);
            }
          }),
        100,
      ),
    300_000,
  );

  // L4, lost push (A-Boot-Push), with ticket 762's pending starts. Plant: push the boot's swap to a
  // start before it is delivered; drop a failed boot swap without a log line.
  it.live(
    "L4: a start still pending at boot is delivered and then swapped to the selected code exactly once, and a swap that fails at boot is logged with its process and healed by the next boot",
    () =>
      law(
        (g) =>
          Effect.gen(function* () {
            const i = yield* instance(baseFixture());

            const start = (name: string) =>
              i.run(
                i.p.start(
                  Start.cases.first.make({
                    id: `start:${name}`,
                    name,
                    code: { program: PROGRAM, hash: i.builtHash },
                  }),
                  origin,
                ),
              );

            // Starts the Project saved while their objects could not be reached: each stays pending.
            const late = Array.from(
              { length: g(fc.integer, { min: 1, max: 3 }) },
              (_, n) => `late:${n}`,
            );

            for (const name of late) {
              i.unreachable.add(name);
              expect(
                Exit.isFailure(yield* Effect.exit(start(name))),
                `${name}'s start is not delivered`,
              ).toBe(true);
            }

            for (let n = g(fc.integer, { min: 0, max: 2 }); n > 0; n--) {
              yield* start(`ready:${n}`);
            }

            // Saves that land while those starts are pending. An install may fail on a pending
            // object; the selection it wrote is what every process must reach.
            let k = baseFixture().k;
            let selected = i.builtHash;

            for (let n = g(fc.integer, { min: 1, max: 3 }); n > 0; n--) {
              k += g(fc.integer, { min: 1, max: 9 });
              const current = { ...baseFixture(), k };
              yield* Effect.exit(install(i, `pending_save_${n}`, current));
              selected = yield* hash(sourceFor(current));
            }

            expect(code(i).at(-1)?.body.hash, "the last save is selected").toBe(selected);

            // Every process the Project holds, read from its own table: a pending start has no object yet.
            const held = () =>
              i.db
                .prepare("SELECT process, value FROM dev_descriptors")
                .all()
                .map((row) => ({
                  pid: String(row["process"]),
                  name: Schema.decodeUnknownSync(
                    Schema.fromJsonString(Schema.Struct({ name: Schema.String })),
                  )(row["value"]).name,
                }));

            const behind = () => held().filter(({ pid }) => i.running.get(pid) !== selected);

            const settled = (done: () => boolean, label: string) =>
              Effect.suspend(() => (done() ? Effect.void : Effect.fail(label))).pipe(
                Effect.retry(Schedule.spaced("5 millis")),
                Effect.timeoutOrElse({
                  duration: "5 seconds",
                  orElse: () => Effect.die(new Error(label)),
                }),
              );

            const lines: Array<string> = [];

            const logged = Logger.layer([
              Logger.make((options) => {
                lines.push(Logger.formatJson.log(options));
              }),
            ]);

            i.unreachable.clear();
            const left = behind();
            expect(
              left.map(({ name }) => name),
              "every pending start is behind the selection",
            ).toEqual(expect.arrayContaining(late));
            const down = g(fc.boolean);

            if (down) {
              // Every swap of this boot fails. Each process left behind is named in a log line.
              i.swapGates.set(selected, Effect.die("the swap did not arrive"));
            }

            // The boot's deliveries are held on their way, so its swaps have time to overtake them.
            const entered = yield* Deferred.make<void>();
            const release = yield* Deferred.make<void>();

            for (const name of late) {
              i.configureGates.set(
                name,
                Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
              );
            }

            const before = i.completed.length;
            const pushes = i.pushed.length;
            const restarting = yield* Effect.forkScoped(i.restart.pipe(Effect.provide(logged)));
            yield* Deferred.await(entered).pipe(
              Effect.timeoutOrElse({
                duration: "5 seconds",
                orElse: () =>
                  Effect.die(new Error("the boot never sent a pending start to its object")),
              }),
            );
            yield* Effect.sleep("30 millis");
            expect(
              i.pushed
                .slice(pushes)
                .filter((p) => late.includes(p.name))
                .map((p) => p.name),
              "no swap reaches a start before its delivery",
            ).toEqual([]);
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(restarting);
            i.configureGates.clear();

            if (down) {
              yield* settled(
                () => left.every(({ pid }) => lines.some((line) => Str.includes(pid)(line))),
                "a failed boot swap left no log line for its process",
              );
              expect(behind(), "a failed swap leaves each process on its old code").toEqual(left);
              i.swapGates.delete(selected);
              yield* i.restart;
            }

            yield* settled(
              () => behind().length === 0,
              "a process stayed on its old code after the boot",
            );
            expect(
              i.completed
                .slice(before)
                .map((p) => [p.name, p.hash])
                .toSorted(),
              "each process behind the selection is swapped once, a start pending at boot after its delivery",
            ).toEqual(left.map(({ name }) => [name, selected]).toSorted());
          }),
        50,
      ),
    300_000,
  );
});
