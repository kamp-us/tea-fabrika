// P15 slice 1, fabrika/: swaps, installs across programs, reopens and broken homes. The harness is reload.test-support.ts.
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import * as fc from "fast-check";
import { vi } from "vitest";

import { lineFor } from "../ledger/Log.ts";
import { Start } from "../processes/Process.ts";
import { hash } from "../runtime/Built.ts";
import {
  baseFixture,
  BRAIN_BUILD,
  checkPolicies,
  code,
  fixtures,
  install,
  instance,
  law,
  origin,
  policyFixture,
  PROGRAM,
  sourceFor,
} from "./reload.test-support.ts";
import { ProjectService } from "./runtime.ts";

vi.mock("cloudflare:workers", () => ({ WorkerEntrypoint: class {}, DurableObject: class {} }));

describe("P15 slice 1: the brain installs and selects code", () => {
  it.live(
    "L9/L12: a swapped fact publishes the running build and policy before a delayed install reply or a later process write",
    () =>
      law(
        (g) =>
          Effect.gen(function* () {
            const i = yield* instance(baseFixture());
            const pid = i.descriptors.get("counter:1")!.id;
            let k = baseFixture().k;
            let personOnly = false;
            const facts: Array<{
              id: string;
              line: Parameters<ProjectService["Service"]["append"]>[2];
            }> = [];
            const steps = g(fc.integer, { min: 2, max: 5 });

            for (let n = 0; n < steps; n++) {
              const was = i.running.get(pid)!;
              k += g(fc.integer, { min: 1, max: 9 });
              personOnly = !personOnly;
              const current = policyFixture(k, personOnly);
              const digest = yield* hash(sourceFor(current));
              const published = yield* Deferred.make<void>();
              const reply = yield* Deferred.make<void>();
              const id = `code.swapped:publish_${n}`;

              const line = lineFor(
                { ...origin, build: digest },
                {
                  _tag: "code.swapped",
                  program: PROGRAM,
                  hash: digest,
                  was,
                },
              );

              i.swapReplies.set(
                digest,
                Effect.gen(function* () {
                  expect(yield* i.run(i.p.append(pid, id, line))).toMatchObject({ _tag: "placed" });
                  yield* Deferred.succeed(published, undefined);
                  yield* Deferred.await(reply);
                }),
              );
              const pending = yield* Effect.forkScoped(install(i, `publish_${n}`, current));
              yield* Deferred.await(published).pipe(Effect.timeout("2 seconds"));
              // The Process has changed code, but its swap RPC has not answered the Project yet.
              yield* checkPolicies(i, n, "before");

              if (facts.length > 0 && g(fc.boolean)) {
                const old = facts[g(fc.nat, { max: facts.length - 1 })]!;
                yield* i.run(i.p.append(pid, old.id, old.line));
                yield* checkPolicies(i, n, "after");
              }

              facts.push({ id, line });
              yield* Deferred.succeed(reply, undefined);
              expect((yield* Fiber.join(pending)).answer._tag).toBe("loaded");
              expect(i.entries().filter((e) => e.id === id)).toHaveLength(1);
              i.swapReplies.delete(digest);
            }
          }),
        100,
      ),
    300_000,
  );

  it.live(
    "L10: installing a program pushes only its live processes, leaving every other program's running hash alone",
    () =>
      law(
        (g) =>
          Effect.gen(function* () {
            const other = {
              ...baseFixture(),
              ...g(() => fixtures),
              name: `p15/${g(() => fc.stringMatching(/^[a-z]{1,8}$/))}`,
            };

            const i = yield* instance(baseFixture(), [other]);

            const variants = new Map([
              [PROGRAM, baseFixture()],
              [other.name, other],
            ]);

            const count = g(fc.integer, { min: 2, max: 4 });

            for (let n = 1; n < count; n++) {
              const program = [...variants.keys()][g(fc.nat, { max: variants.size - 1 })]!;
              const source = sourceFor(variants.get(program)!);
              yield* i.run(
                i.p.start(
                  Start.cases.first.make({
                    id: `sibling_${n}`,
                    name: `sibling:${n}`,
                    code: { program, hash: yield* hash(source) },
                  }),
                  {
                    by: "SHA256:brain",
                    for: "brain",
                    sentAt: "2026-11-11T00:00:00Z",
                    seen: 0,
                    parent: null,
                    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
                    build: BRAIN_BUILD,
                  },
                ),
              );
            }

            // Always give the second program a process too. The remaining generated names may use either.
            yield* i.run(
              i.p.start(
                Start.cases.first.make({
                  id: "other_boot",
                  name: "other:1",
                  code: { program: other.name, hash: yield* hash(sourceFor(other)) },
                }),
                {
                  by: "SHA256:brain",
                  for: "brain",
                  sentAt: "2026-11-11T00:00:00Z",
                  seen: 0,
                  parent: null,
                  traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
                  build: BRAIN_BUILD,
                },
              ),
            );
            const steps = g(fc.integer, { min: 1, max: 5 });

            for (let n = 0; n < steps; n++) {
              const program = [...variants.keys()][g(fc.nat, { max: variants.size - 1 })]!;
              const previous = variants.get(program)!;
              const next = { ...previous, k: previous.k + g(fc.integer, { min: 1, max: 9 }) };
              const source = sourceFor(next);
              const digest = yield* hash(source);
              i.sources.set(digest, source);
              const before = new Map(i.running);
              const pushes = i.pushed.length;

              const answer = yield* i.run(
                i.p.codeInstall({
                  id: `isolated_${n}`,
                  program,
                  hash: digest,
                  source,
                  from: "watch",
                }),
              );

              expect(answer._tag).toBe("loaded");
              const matching = [...i.descriptors.values()].filter((d) => d.program === program);
              expect(
                i.pushed
                  .slice(pushes)
                  .map((p) => p.name)
                  .toSorted(),
              ).toEqual(matching.map((d) => d.name).toSorted());

              for (const d of i.descriptors.values()) {
                expect(i.running.get(d.id)).toBe(d.program === program ? digest : before.get(d.id));
              }

              variants.set(program, next);
            }
          }),
        20,
      ),
    300_000,
  );

  it.live(
    "L3/L4: an install waiting for a process turn lets that turn finish its Project write, then both calls answer once",
    () =>
      law(
        (g) =>
          Effect.gen(function* () {
            const i = yield* instance(baseFixture());
            const pid = i.descriptors.get("counter:1")!.id;
            let k = baseFixture().k;
            const steps = g(fc.integer, { min: 1, max: 4 });

            for (let n = 0; n < steps; n++) {
              const was = i.running.get(pid)!;
              k += g(fc.integer, { min: 1, max: 9 });
              const current = { ...baseFixture(), k };
              const digest = yield* hash(sourceFor(current));
              const waiting = yield* Deferred.make<void>();
              const finished = yield* Deferred.make<void>();
              // A Process RPC waits for its in-flight turn. That turn must still call Project.own.
              i.swapGates.set(
                digest,
                Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Deferred.await(finished))),
              );
              const pending = yield* Effect.forkScoped(install(i, `concurrent_${n}`, current));
              yield* Deferred.await(waiting).pipe(Effect.timeout("2 seconds"));
              const id = `turn_finished_${n}`;

              const result = yield* i
                .run(i.p.own(pid, id, `app/${pid}`, { _tag: "changed", count: n }))
                .pipe(
                  Effect.ensuring(Deferred.succeed(finished, undefined)),
                  Effect.andThen(Fiber.join(pending)),
                  Effect.timeoutOption("1 second"),
                );

              expect(
                Option.isSome(result),
                "install must not hold the Project turn while awaiting a Process turn",
              ).toBe(true);

              if (Option.isNone(result)) {
                return;
              }

              expect(result.value.answer).toEqual({
                _tag: "loaded",
                processes: [{ name: "counter:1", outcome: { _tag: "swapped", was } }],
              });
              expect(i.entries().filter((e) => e.id === id)).toHaveLength(1);
              expect(code(i).filter((e) => e.id === `concurrent_${n}`)).toHaveLength(1);
              expect(i.running.get(pid)).toBe(digest);
              i.swapGates.delete(digest);
            }
          }),
        100,
      ),
    300_000,
  );

  it.live(
    "L6/L9: reopening with changed built-ins keeps every recorded hash readable, including an initial bundle a process refused to leave",
    () =>
      law(
        (g) =>
          Effect.gen(function* () {
            const i = yield* instance(baseFixture());
            let selected = i.builtHash;
            let k = baseFixture().k;
            const steps = g(fc.integer, { min: 1, max: 5 });

            for (let n = 0; n < steps; n++) {
              // Only hashes that this Project has loaded can be selected or kept by a Process.
              if (g(fc.boolean)) {
                i.refusing.add("counter:1");
                k += g(fc.integer, { min: 1, max: 9 });
                const next = yield* install(i, `before_reopen_${n}`, { ...baseFixture(), k });
                expect(next.answer._tag).toBe("loaded");
                selected = next.digest;
              }

              const replacement = { ...baseFixture(), k: k + g(fc.integer, { min: 10, max: 99 }) };
              const before = code(i);
              const pushes = i.pushed.length;
              const expected =
                i.running.get(i.descriptors.get("counter:1")!.id) === selected ? [] : [selected];
              // Check persistence before reopening too, so a missing bundle reports its cause.
              const recorded = new Set(
                before.filter((e) => e.tag === "code.loaded").map((e) => String(e.body.hash)),
              );

              for (const digest of recorded) {
                expect(
                  yield* i.run(i.p.code(digest)),
                  "every loaded bundle is kept by hash before the built-in table changes",
                ).toEqual({
                  hash: digest,
                  source: i.sources.get(digest),
                });
              }

              yield* i.reopen(replacement);
              expect(code(i)).toEqual(before);
              expect(i.pushed.slice(pushes).map((p) => p.hash)).toEqual(expected);

              for (const digest of recorded) {
                expect(yield* i.run(i.p.code(digest))).toEqual({
                  hash: digest,
                  source: i.sources.get(digest),
                });
              }

              const kept = i.running.get(i.descriptors.get("counter:1")!.id)!;
              expect(recorded.has(kept)).toBe(true);
              yield* checkPolicies(i, n, "after");
            }
          }),
        100,
      ),
    300_000,
  );

  // T833, the fix round's law 2. A home saved after the code store keeps every hash it ran, so a
  // process whose recorded build has no code is a broken home: its open fails loud, and never runs
  // that process on other code by its program's name. Only a home that predates the code store, an
  // empty `gateway/code` fold, loads by name (port-home.laws.test.ts holds that case).
  // Plant: on 8ba7894a5, `recorded` in index.ts loads by name on any no_program.
  it.live(
    "T833: a home saved after the code store whose process's recorded build lost its code row fails the open with ProgramDown no_program, never a load by name",
    () =>
      law(
        (g) =>
          Effect.gen(function* () {
            const i = yield* instance(baseFixture());
            // Each install is selected and pushed, and counter:1 refuses it, so it stays on its first code.
            i.refusing.add("counter:1");
            let k = baseFixture().k;
            const installs = g(fc.integer, { min: 1, max: 4 });

            for (let n = 0; n < installs; n++) {
              k += g(fc.integer, { min: 1, max: 9 });
              const next = yield* install(i, `refused_${n}`, { ...baseFixture(), k });
              expect(next.answer._tag).toBe("loaded");
            }

            const pid = i.descriptors.get("counter:1")!.id;
            const kept = i.running.get(pid)!;
            expect(kept, "counter:1 stays on the code it started on").toBe(i.builtHash);
            expect(
              code(i).some((e) => e.tag === "code.loaded"),
              "the home has its code store",
            ).toBe(true);
            // The broken home: the code counter:1 records is gone, and the next build's built-in differs.
            i.db.prepare("DELETE FROM code WHERE hash=?").run(kept);
            const replacement = { ...baseFixture(), k: k + g(fc.integer, { min: 10, max: 99 }) };
            const before = new Set(i.isolates.keys());
            const exit = yield* Effect.exit(i.reopen(replacement));
            expect(
              Exit.isFailure(exit)
                ? Cause.squash(exit.cause)
                : {
                    opened: [...i.isolates.keys()].filter(
                      (id) => !before.has(id) && Str.endsWith(`/${pid}`)(id),
                    ),
                  },
              "the open fails loud, and counter:1 runs no other code",
            ).toMatchObject({ _tag: "ProgramDown", reason: "no_program" });
          }),
        50,
      ),
    300_000,
  );
});
