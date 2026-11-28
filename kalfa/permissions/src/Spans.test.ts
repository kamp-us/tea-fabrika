// T1: the spans of a check and a guard. It runs in memory on every pull request. The spans are read from a tracer held in memory, which keeps every span
// whatever its name. A draw's model, seed and checks are plain data (`Permissions.test-support.ts`).
import { expect, it } from "@effect/vitest";
import { Effect, type Layer } from "effect";
import type { RelationshipStore } from "./index.ts";
import * as PermissionsMemory from "./MemoryStore.ts";
import {
  checkCase,
  checkTextures,
  classFor,
  endedAs,
  type Fact,
  failingStore,
  failures,
  type Loose,
  oracle,
  parentId,
  SEED,
  traced,
} from "./Permissions.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The memory store over a loosely typed seed, as a value past the types reaches it. */
const memory = (model: Loose, facts: ReadonlyArray<Fact>): Layer.Layer<RelationshipStore> =>
  Reflect.apply(PermissionsMemory.layer, undefined, [model, facts]);

// T1. Plant: have the guard call the traced check, so a `permissions.check` span is made under it: the one-span line is red; wrap the step in the guard's span:
// the child line is red; leave the object attribute out: the attribute line is red.
it.effect.prop(
  "T1 spans: a check makes one permissions.check span and a guard one permissions.guard span with no check under it, each with the four attributes, and the step is no child of the guard's",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);

      const named = <S extends { readonly name: string }>(spans: ReadonlyArray<S>, name: string) =>
        spans.filter((span) => span.name === name);

      yield* Effect.gen(function* () {
        for (const probe of made.probes) {
          const klass = classFor(made.model, probe.objectType, probe.permission);
          const holds = oracle(made.types, made.facts, probe);
          const ending = holds ? "success" : "failure";

          const checked = yield* traced(klass.check(probe.subject, probe.object));
          const [only, ...more] = checked.spans;

          expect(
            checked.spans.map((span) => span.name),
            `${probe.id}: a check makes the one span`,
          ).toEqual(["permissions.check"]);
          expect(more, "and no other").toEqual([]);
          expect(only !== undefined && endedAs(only), `${probe.id}: it ends as the check did`).toBe(ending);

          const step = klass.pipe(Effect.withSpan("t2092.step"));

          const guarded = yield* traced(step.pipe(klass.guard(probe.subject, probe.object)));
          const guard = named(guarded.spans, "permissions.guard");
          const own = named(guarded.spans, "t2092.step");

          expect(guard.length, `${probe.id}: a guard makes one guard span`).toBe(1);
          expect(named(guarded.spans, "permissions.check"), "and no check span under it").toEqual([]);
          expect(own.length, "the step's own span is there when the step ran").toBe(holds ? 1 : 0);
          expect(guard[0] !== undefined && endedAs(guard[0]), "the guard's span ends as the check did").toBe(ending);

          for (const span of [only, guard[0]]) {
            expect(span?.attributes.get("kalfa.permissions.permission"), "the permission").toBe(probe.permission);
            expect(span?.attributes.get("kalfa.permissions.object"), "the object").toBe(probe.object);
            expect(span?.attributes.get("kalfa.permissions.subject"), "the subject").toBe(probe.subject);
            expect(span?.attributes.get("kalfa.permissions.id"), "the class's id").toBe(klass.key);
          }

          for (const span of own) {
            expect(parentId(span), "the step's span is no child of the guard's").not.toBe(guard[0]?.spanId);
          }
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));

      // A store that cannot answer ends the span failed, for a check and a guard.
      const klass = classFor(made.model, made.names.host, made.names.leaf);
      const down = failingStore(failures("x")[0]!.failure);

      const checked = yield* traced(klass.check(made.probes[0]!.subject, made.probes[0]!.object)).pipe(
        Effect.provide(down),
      );

      const guarded = yield* traced(
        Effect.void.pipe(klass.guard(made.probes[0]!.subject, made.probes[0]!.object)),
      ).pipe(Effect.provide(down));

      expect(checked.spans.map(endedAs), "an unavailable store ends the check's span failed").toEqual(["failure"]);
      expect(guarded.spans.map(endedAs), "and the guard's").toEqual(["failure"]);
    }),
  check(100),
);
