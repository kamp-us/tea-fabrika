// P15 slice 1, fabrika/: walks of installs, failures, starts and restarts. The harness is reload.test-support.ts.
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Str from "effect/String";
import * as fc from "fast-check";
import { vi } from "vitest";

import { Start } from "../processes/Process.ts";
import { hash } from "../runtime/Built.ts";
import { control } from "./control.ts";
import * as DispatcherLive from "./DispatcherLive.ts";
import {
  baseFixture,
  BRAIN_BUILD,
  checkPolicies,
  code,
  fixtures,
  install,
  instance,
  json,
  law,
  PROGRAM,
  readFixture,
  sourceFor,
  TOKEN,
  walk,
} from "./reload.test-support.ts";

vi.mock("cloudflare:workers", () => ({ WorkerEntrypoint: class {}, DurableObject: class {} }));

describe("P15 slice 1: the brain installs and selects code", () => {
  // L8, p75. Plant: select before describe; call init on the candidate; keep a failed hash after a reopen.
  it.live(
    "L8: each of the five failures writes one code.failed with its closed reason and is never selected, pushed or started on, also after a restart; the check calls only describe()",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        yield* law(
          (g) =>
            Effect.gen(function* () {
              const { seen: reached } = yield* walk(g, g(fc.integer, { min: 1, max: 10 }), false);

              for (const move of reached) {
                seen.add(move);
              }
            }),
          50,
        );

        for (const move of [
          "good",
          "same",
          "bundle",
          "compiler",
          "load",
          "name",
          "too_large",
          "restart",
        ]) {
          expect(seen.has(move), `the walk reaches ${move}`).toBe(true);
        }
      }),
    300_000,
  );

  // L9, p76. Plant: step before code.loaded is appended; stamp the brain's build on a process record.
  it.live(
    "L9: every build a process starts on or is pushed has an earlier code.loaded, from boot or watch; the brain's own entries keep the brain's build",
    () =>
      law(
        (g) =>
          Effect.gen(function* () {
            const { i } = yield* walk(g, g(fc.integer, { min: 1, max: 10 }), true);

            const entries = i.entries();
            const loaded = entries.filter(
              (e) => e.stream === "gateway/code" && e.tag === "code.loaded",
            );

            for (const e of loaded) {
              expect(["boot", "watch"]).toContain(e.body.from);
            }

            const earlier = (digest: string, rev: number) =>
              loaded.some((l) => l.body.hash === digest && l.rev < rev);

            // The built-in program's first load is from the boot, with nothing before it.
            expect(loaded[0]?.body).toMatchObject({
              program: PROGRAM,
              hash: i.builtHash,
              was: null,
              from: "boot",
            });

            for (const e of entries) {
              // SAFETY: a start entry's body may carry the `code` it starts on, an object with its `hash`, or none; `typeof` below checks it.
              const start = e.body.code as { readonly hash?: string } | undefined;

              if (Str.startsWith("processes/")(e.stream) && Predicate.isString(start?.hash)) {
                expect(
                  earlier(start.hash, e.rev),
                  `${e.stream} ${e.id} starts on ${start.hash}`,
                ).toBe(true);
              }

              if (Str.startsWith("gateway/")(e.stream)) {
                expect(e.build, `${e.stream} ${e.id} is the brain's own entry`).toBe(BRAIN_BUILD);
              } else if (Str.startsWith("app/")(e.stream)) {
                expect(earlier(e.build, e.rev), "a process record's build was loaded first").toBe(
                  true,
                );
              }
            }

            for (const [index, p] of i.pushed.entries()) {
              expect(
                i.loadedAtPush[index],
                `pushed ${p.hash} already has a code.loaded when the Process receives it`,
              ).toContain(p.hash);
            }
          }),
        50,
      ),
    300_000,
  );

  // L12. Plant: trust the caller's hash; route `codeInstall` through the door.
  it.live(
    "L12: install and failed answer only on the control socket's project target; a source that does not hash to its name stores nothing; a program's gateway write is refused; a repeated install id appends once and policies follow each process's checkpoint after a restart",
    () =>
      Effect.gen(function* () {
        const seen = new Set<string>();
        yield* law(
          (g) =>
            Effect.gen(function* () {
              const builtIn = baseFixture();
              const i = yield* instance(builtIn);

              const steps = g(fc.integer, { min: 1, max: 8 });

              for (let n = 0; n < steps; n++) {
                const moves = [
                  "control",
                  "wrong_target",
                  "no_token",
                  "mismatch",
                  "gateway_write",
                  "repeat",
                  "policy",
                ];
                const move = moves[g(fc.nat, { max: moves.length - 1 })]!;
                seen.add(move);
                const fixture = { ...builtIn, ...g(() => fixtures) };
                const source = sourceFor(fixture);
                const digest = yield* hash(source);
                i.sources.set(digest, source);
                const before = code(i).length;
                const body = {
                  id: `install_${n}`,
                  program: PROGRAM,
                  hash: digest,
                  source,
                  from: "watch",
                };

                const ask = (target: string, method: string, bearer: string | null) =>
                  control(
                    new Request("http://127.0.0.1/control", {
                      method: "POST",
                      headers: bearer === null ? {} : { authorization: `Bearer ${bearer}` },
                      body: JSON.stringify({
                        target,
                        project: "project-test",
                        name: "",
                        method,
                        args: [body],
                      }),
                    }),
                    i.env,
                    Redacted.make(TOKEN),
                    {},
                  ).pipe(Effect.provide(DispatcherLive.layer));

                if (move === "control") {
                  const response = yield* ask("project", "codeInstall", TOKEN);
                  expect(response.status).toBe(200);
                  // SAFETY: a 200 from codeInstall carries the installed answer under `value`, tagged loaded or same.
                  const answer = ((yield* json(response)) as { value: { _tag: string } }).value;
                  expect(["loaded", "same"]).toContain(answer._tag);
                } else if (move === "wrong_target") {
                  const target = g(() => fc.constantFrom("process", "record"));
                  const method = g(() => fc.constantFrom("codeInstall", "codeFailed"));
                  const response = yield* ask(target, method, TOKEN);
                  expect(yield* json(response)).toEqual({ error: { reason: "unknown_method" } });
                  expect(code(i)).toHaveLength(before);
                } else if (move === "no_token") {
                  // A header value a client can send: printable token characters, or no header at all.
                  const bearer = g(() =>
                    fc.option(
                      fc.stringMatching(/^[A-Za-z0-9._~-]{1,40}$/).filter((s) => s !== TOKEN),
                      { nil: null },
                    ),
                  );

                  expect((yield* ask("project", "codeInstall", bearer)).status).toBe(403);
                  expect(code(i)).toHaveLength(before);
                } else if (move === "mismatch") {
                  // A real hash from another source: the bytes do not hash to the name they carry.
                  const other = yield* hash(sourceFor({ ...fixture, k: fixture.k + 100 }));
                  const exit = yield* i.run(
                    Effect.exit(i.p.codeInstall({ ...body, hash: other, from: "watch" })),
                  );
                  expect(Exit.isFailure(exit), "the install is refused").toBe(true);
                  expect(yield* i.run(i.p.code(other)), "nothing stored").toBeNull();
                  expect(code(i), "no fact").toHaveLength(before);
                } else if (move === "gateway_write") {
                  const info = yield* i.run(i.p.info);
                  const pid = info[0]!.process;
                  const stream = g(() =>
                    fc.constantFrom("gateway/code", "gateway/brain", "gateway/x"),
                  );

                  const exit = yield* i.run(
                    Effect.exit(
                      i.p.own(pid, `own_${n}`, stream, {
                        _tag: "code.loaded",
                        program: PROGRAM,
                        hash: digest,
                      }),
                    ),
                  );

                  expect(Exit.isFailure(exit), `a program's write to ${stream}`).toBe(true);
                  expect(code(i)).toHaveLength(before);
                } else if (move === "policy") {
                  // Two names can keep different code for one program: one accepts and one refuses.
                  if (i.descriptors.size < 2) {
                    yield* i.run(
                      i.p.start(
                        Start.cases.first.make({
                          id: "policy_sibling",
                          name: "counter:2",
                          code: { program: PROGRAM, hash: i.builtHash },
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

                  const names = [...i.descriptors.keys()];
                  const refuses = names[g(fc.nat, { max: names.length - 1 })]!;
                  const previous = new Map(i.running);
                  i.refusing.add(refuses);
                  const refusedId = i.descriptors.get(refuses)!.id;
                  const kept = readFixture(i.sources.get(i.running.get(refusedId)!)!);

                  const next = {
                    ...fixture,
                    k: n + 100,
                    inputPersonOnly: !kept.inputPersonOnly,
                    eventPersonOnly: !kept.eventPersonOnly,
                  };

                  const installed = yield* install(i, `policy_${n}`, next);
                  expect(installed.answer._tag).toBe("loaded");

                  for (const [name, descriptor] of i.descriptors) {
                    expect(i.running.get(descriptor.id)).toBe(
                      name === refuses ? previous.get(descriptor.id) : installed.digest,
                    );
                  }

                  yield* checkPolicies(i, n, "before");
                  yield* i.restart;
                  yield* checkPolicies(i, n, "after");
                  i.refusing.clear();
                  seen.add("policy_reopen");
                } else {
                  const id = `install_again_${n}`;
                  yield* i.run(i.p.codeInstall({ ...body, id, from: "watch" }));
                  const after = code(i).length;
                  expect(yield* i.run(i.p.codeInstall({ ...body, id, from: "watch" }))).toEqual({
                    _tag: "same",
                  });
                  expect(code(i)).toHaveLength(after);
                }

                // Whoever called, every entry on gateway/code is the brain's own.
                expect(code(i).filter((e) => e.build !== BRAIN_BUILD)).toEqual([]);
              }
            }),
          100,
        );

        for (const move of [
          "control",
          "wrong_target",
          "no_token",
          "mismatch",
          "gateway_write",
          "repeat",
          "policy_reopen",
        ]) {
          expect(seen.has(move), `the walk reaches ${move}`).toBe(true);
        }
      }),
    300_000,
  );
});
