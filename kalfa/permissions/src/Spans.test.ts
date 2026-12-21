// T1: the spans of a check and a guard. It runs in memory on every pull request. The spans are read from a tracer held in memory, which keeps every span
// whatever its name. A draw's model, seed and checks are plain data (`Check.test-support.ts`).
import { expect, it } from "@effect/vitest";
import { Effect, Exit } from "effect";

import { checkCase, checkTextures } from "./Check.test-support.ts";
import { denial, someFailure, unavailability } from "./Errors.test-support.ts";
import { SEED } from "./Generators.test-support.ts";
import { RelationshipStore } from "./index.ts";
import { classFor, oracle } from "./Permission.test-support.ts";
import { fact, graphs, secrets } from "./Rules.test-support.ts";
import { endedAs, parentId, traced } from "./Spans.test-support.ts";
import { failingStore, memory } from "./Store.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

// T1. Plant: have the guard call the traced check, so a `permissions.check` span is made under it: the one-span line is red; wrap the step in the guard's span:
// the sibling line is red; leave the object attribute out: the attribute line is red.
it.effect.prop(
  "T1 spans: a check makes one permissions.check span and a guard one permissions.guard span with no check under it, each with the four attributes, the step's span is the guard's sibling, and a denial or an unavailable store ends the span failed",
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
          expect(only !== undefined && endedAs(only), `${probe.id}: it ends as the check did`).toBe(
            ending,
          );

          const step = klass.pipe(Effect.withSpan("t2092.step"));

          const guarded = yield* traced(
            step.pipe(klass.guard(probe.subject, probe.object), Effect.withSpan("t2092.outer")),
          );
          const outer = named(guarded.spans, "t2092.outer");
          const guard = named(guarded.spans, "permissions.guard");
          const own = named(guarded.spans, "t2092.step");

          expect(outer.length, "the outer span the two begin under").toBe(1);
          expect(guard.length, `${probe.id}: a guard makes one guard span`).toBe(1);
          expect(named(guarded.spans, "permissions.check"), "and no check span under it").toEqual(
            [],
          );
          expect(own.length, "the step's own span is there when the step ran").toBe(holds ? 1 : 0);
          expect(
            guard[0] !== undefined && endedAs(guard[0]),
            "the guard's span ends as the check did",
          ).toBe(ending);

          for (const span of [only, guard[0]]) {
            expect(span?.attributes.get("kalfa.permissions.permission"), "the permission").toBe(
              probe.permission,
            );
            expect(span?.attributes.get("kalfa.permissions.object"), "the object").toBe(
              probe.object,
            );
            expect(span?.attributes.get("kalfa.permissions.subject"), "the subject").toBe(
              probe.subject,
            );
            expect(span?.attributes.get("kalfa.permissions.id"), "the class's id").toBe(klass.key);
          }

          for (const span of own) {
            expect(
              parentId(span),
              "the step's span is the guard's sibling: it begins under the outer span",
            ).toBe(outer[0]?.spanId);
            expect(guard.map(parentId), "and so does the guard's").toEqual([outer[0]?.spanId]);
          }
        }
      }).pipe(Effect.provide(memory(made.model, made.facts)));

      // A store that cannot answer ends the span failed, for a check and a guard.
      const klass = classFor(made.model, made.names.host, made.names.leaf);
      const down = failingStore(someFailure());
      const [subject, object] = [`${made.names.subject}:_down`, `${made.names.host}:_down`];
      const checked = yield* traced(klass.check(subject, object)).pipe(Effect.provide(down));
      const guarded = yield* traced(Effect.void.pipe(klass.guard(subject, object))).pipe(
        Effect.provide(down),
      );

      expect(
        checked.spans.map(endedAs),
        "an unavailable store ends the check's span failed",
      ).toEqual(["failure"]);
      expect(guarded.spans.map(endedAs), "and the guard's").toEqual(["failure"]);
    }),
  check(100),
);

it.effect.prop(
  "Check and guard read once and trace the original decision through an intersection and arrow",
  { graph: graphs },
  ({ graph: { id, subject, order, noise } }) =>
    Effect.gen(function* () {
      const { model } = secrets(true);
      const klass = classFor(model, "secret", "fetch");
      const object = `secret:${id}`;
      const project = `project:${id}`;
      const base = [
        fact(project, "project", object),
        fact(subject, "reviewer", object),
        ...noise("admin", "project"),
      ];
      const reason = someFailure();
      const cases = [];
      for (const outcome of ["pass", "denied", "down"]) {
        const facts = outcome === "pass" ? [...base, fact(subject, "admin", project)] : base;
        const layer = outcome === "down" ? failingStore(reason) : memory(model, order(facts));
        const store = yield* RelationshipStore.pipe(Effect.provide(layer));
        for (const call of ["check", "guard"]) {
          cases.push(`${call} ${outcome}`);
          let reads = 0;
          let steps = 0;
          const step = klass.pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                steps++;
              }),
            ),
          );
          const program =
            call === "check"
              ? klass.check(subject, object)
              : step.pipe(klass.guard(subject, object));
          const { exit, spans } = yield* traced(program).pipe(
            Effect.provideService(RelationshipStore, {
              ...store,
              read: Effect.suspend(() => {
                reads++;
                return store.read;
              }),
            }),
          );
          expect(reads).toBe(1);
          expect(steps).toBe(call === "guard" && outcome === "pass" ? 1 : 0);
          expect(spans.map((s) => s.name)).toEqual([`permissions.${call}`]);
          expect(spans.map(endedAs)).toEqual([outcome === "pass" ? "success" : "failure"]);
          const fields = { subject, object, permission: "fetch" };
          for (const [key, value] of Object.entries({ ...fields, id: klass.key })) {
            expect(spans[0]?.attributes.get(`kalfa.permissions.${key}`)).toBe(value);
          }
          if (outcome === "down") {
            expect(unavailability(exit)?.reason).toBe(reason);
          } else if (outcome === "denied") {
            expect(denial(exit)).toMatchObject(fields);
          } else {
            expect(Exit.isSuccess(exit) && exit.value).toEqual(fields);
          }
        }
      }
      expect(cases).toEqual([
        "check pass",
        "guard pass",
        "check denied",
        "guard denied",
        "check down",
        "guard down",
      ]);
    }),
  check(100),
);
