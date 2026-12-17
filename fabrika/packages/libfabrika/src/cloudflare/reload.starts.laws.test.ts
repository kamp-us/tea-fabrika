// P15 slice 1, fabrika/: first starts choose the current selection. The harness is reload.test-support.ts.
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as fc from "fast-check";
import { vi } from "vitest";

import { Start } from "../processes/Process.ts";
import {
  baseFixture,
  checkPolicies,
  code,
  install,
  instance,
  law,
  origin,
  policyFixture,
  PROGRAM,
} from "./reload.test-support.ts";
import { ProjectService } from "./runtime.ts";

vi.mock("cloudflare:workers", () => ({ WorkerEntrypoint: class {}, DurableObject: class {} }));

describe("P15 slice 1: the brain installs and selects code", () => {
  it.live(
    "L9/L12: first starts choose the current selection and retries keep their first answer and current policy across installs and reopens",
    () =>
      law(
        (g) =>
          Effect.gen(function* () {
            expect.hasAssertions();
            const i = yield* instance(baseFixture());
            let selected = i.builtHash;
            let k = baseFixture().k;
            let personOnly = false;

            const starts = new Map<
              string,
              {
                request: typeof Start.cases.first.Type;
                answer: Effect.Success<ReturnType<ProjectService["Service"]["start"]>>;
              }
            >();

            const steps = g(fc.integer, { min: 8, max: 20 });

            for (let n = 0; n < steps; n++) {
              const moves = [
                "install",
                "start",
                ...(starts.size > 0 ? ["retry", "reused", "reopen"] : []),
              ];
              const move = moves[g(fc.nat, { max: moves.length - 1 })]!;

              if (move === "install") {
                k += g(fc.integer, { min: 1, max: 9 });
                personOnly = !personOnly;
                selected = (yield* install(i, `start_install_${n}`, policyFixture(k, personOnly)))
                  .digest;
              } else if (move === "start") {
                const name = `fresh:${n}`;

                // A client still knows the built-in hash. The brain chooses the selection in its turn.
                const request = Start.cases.first.make({
                  id: `first_${n}`,
                  name,
                  code: { program: PROGRAM, hash: i.builtHash },
                });

                const answer = yield* i.run(i.p.start(request, origin));
                starts.set(name, { request, answer });
                expect(i.descriptors.get(name)?.build).toBe(selected);
                const entry = i.entries().find((e) => e.rev === answer.rev)!;
                expect(entry).toMatchObject({
                  tag: "started",
                  body: { program: PROGRAM, hash: selected },
                });
                expect(code(i).some((e) => e.body.hash === selected && e.rev < answer.rev)).toBe(
                  true,
                );
              } else if (move === "reopen") {
                yield* i.restart;
              } else {
                const { request, answer } = [...starts.values()][
                  g(fc.nat, { max: starts.size - 1 })
                ]!;
                const before = i.entries();

                if (move === "retry") {
                  expect(yield* i.run(i.p.start(request, origin))).toEqual(answer);
                } else {
                  // Reusing the id with a different valid request must still be refused after selection changes.
                  const changed = Start.cases.first.make({
                    ...request,
                    name: `${request.name}-other`,
                  });
                  expect(yield* i.run(i.p.start(changed, origin)).pipe(Effect.flip)).toMatchObject({
                    reason: "id_reused",
                  });
                }

                expect(i.entries()).toEqual(before);
              }

              yield* checkPolicies(i, n, "after");
            }
          }),
        100,
      ),
    300_000,
  );
});
