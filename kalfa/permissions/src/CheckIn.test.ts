import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Result } from "effect";

import { checkCase, checkTextures } from "./Check.test-support.ts";
import { defectMessage, failureFrom, failures, MESSAGES, refusal } from "./Errors.test-support.ts";
import { pick } from "./Generators.test-support.ts";
import {
  type Denied,
  Permission,
  type PermissionsUnavailable,
  Relationships,
  RelationshipStore,
} from "./index.ts";
import { type Fact, type Kept, Relationships as Index } from "./internal/walk.ts";
import * as Memory from "./MemoryStore.ts";
import { classFor, type Seal } from "./Permission.test-support.ts";
import { badReferences, goodReference } from "./Reference.test-support.ts";
import { books, Edit, library, model, options, Retitle } from "./Relationships.test-support.ts";
import { answersMatch, graphs } from "./Rules.test-support.ts";
import { traced } from "./Spans.test-support.ts";
import { failingStore } from "./Store.test-support.ts";

// Keep the expected holders as a list. An empty object or relation is observable too.
const membership = (facts: ReadonlyArray<Fact>) => {
  const expected = new Map<string, Map<string, Set<string>>>();
  for (const { object, relation, subject } of facts) {
    const relations = expected.get(object) ?? new Map<string, Set<string>>();
    relations.set(relation, (relations.get(relation) ?? new Set<string>()).add(subject));
    expected.set(object, relations);
  }
  return expected;
};

const suffix = Arbitrary.array(
  Arbitrary.all({
    operation: pick(["add", "remove"]),
    holder: pick(["a", "b", "c"]),
  }),
  { maxLength: 6 },
);

it.effect.prop(
  "I2 replay and memory agree at each prefix and preserve earlier reads",
  { books, graph: graphs, suffix },
  ({ books: refs, graph: { order }, suffix }) =>
    Effect.gen(function* () {
      const { object, other, a, b, c } = refs;
      const author = { object, relation: "author", subject: a } as const;
      const seeded = { ...author, object: other };
      const source = { ...author, relation: "source" } as const;
      const editor = (subject: typeof a | typeof b | typeof c) =>
        ({ object, relation: "editor", subject }) as const;
      const first = Relationships.first<typeof model>;
      for (const seed of [[], order([source, source, seeded])]) {
        const store = yield* RelationshipStore.pipe(Effect.provide(Memory.layer(model, seed)));
        const from = yield* store.read;
        const changes: Kept[] = [];
        const reads: Array<readonly [Index, ReturnType<typeof membership>]> = [];
        let expected: Fact[] = [...seed];
        const compare = Effect.fnUntraced(function* () {
          const live = yield* store.read;
          const bulk = Index.fold(changes, from);
          const split = Math.floor(changes.length / 2);
          const earlier = Index.fold(changes.slice(0, split), from);
          const resumed = Index.fold(changes.slice(split), earlier);
          const wanted = membership(expected);
          for (const current of [live, bulk, resumed]) {
            expect(current.index).toEqual(wanted);
            reads.push([current, wanted]);
          }
          for (const subject of [a, b]) {
            for (const [klass, permission, relation] of [
              [Retitle, "retitle", "author"],
              [Edit, "edit", "editor"],
            ] as const) {
              const call: Effect.Effect<Seal, Denied | PermissionsUnavailable, RelationshipStore> =
                klass.check(subject, object);
              const answer = yield* Effect.result(call);
              const allowed = expected.some(
                (f) => f.subject === subject && f.object === object && f.relation === relation,
              );
              answersMatch(
                klass.checkIn(bulk, subject, object),
                answer,
                { subject, permission, object },
                allowed,
              );
            }
          }
        });
        yield* Effect.gen(function* () {
          yield* compare();
          if (seed.length) {
            expect(failureFrom(yield* Effect.exit(first(other, "author", a)))?._tag).toBe(
              "NotFirst",
            );
            yield* compare();
          }
          yield* first(object, "author", a);
          changes.push({ _tag: "replace", fact: author });
          expected.push(author);
          yield* compare();
          const original = yield* Effect.fromResult(Retitle.checkIn(yield* store.read, a, object));
          const transfer = { ...author, subject: b };
          yield* Relationships.write(original, transfer);
          changes.push({ _tag: "replace", fact: transfer });
          expected = [...seed, transfer];
          yield* compare();
          const proof = yield* Retitle.check(b, object);
          yield* Relationships.write(proof, transfer);
          changes.push({ _tag: "replace", fact: transfer });
          yield* compare();
          yield* first(object, "author", a);
          yield* compare();
          expect(failureFrom(yield* Effect.exit(first(object, "author", b)))?._tag).toBe(
            "NotFirst",
          );
          yield* compare();
          expect(
            failureFrom(yield* Effect.exit(Relationships.write(original, editor(a))))?._tag,
          ).toBe("Denied");
          yield* compare();
          const moves = [
            ["add", a],
            ["add", b],
            ["add", a],
            ["remove", c],
            ["remove", a],
            ["remove", b],
            ["add", c],
            ["add", b],
            ["remove", b],
            ...suffix.map(({ operation, holder }) => [operation, refs[holder]] as const),
          ] as const;
          for (const [operation, subject] of moves) {
            const fact = editor(subject);
            if (operation === "add") {
              yield* Relationships.write(proof, fact);
              expected.push(fact);
            } else {
              yield* Relationships.delete(proof, fact);
              expected = expected.filter((f) => f.relation !== "editor" || f.subject !== subject);
            }
            changes.push({ _tag: operation, fact });
            yield* compare();
          }
          for (const [read, wanted] of reads) expect(read.index).toEqual(wanted);
        }).pipe(Effect.provideService(RelationshipStore, store));
      }
      // With no author on the object the last editor leaves the entire object empty.
      const lone = Index.fold([{ _tag: "add", fact: editor(a) }]);
      const remove = { _tag: "remove", fact: editor(a) } as const;
      const add = { _tag: "add", fact: editor(b) } as const;
      expect(Index.fold([remove], lone).index.size).toBe(0);
      expect(Index.fold([remove, add], lone).index).toEqual(membership([editor(b)]));
      const restore = { _tag: "add", fact: editor(a) } as const;
      expect(Index.fold([remove, restore], lone).index).toEqual(membership([editor(a)]));
      expect(Index.fold([restore, remove], lone).index.size).toBe(0);
      expect(lone.index).toEqual(membership([editor(a)]));
    }),
  options,
);

it.effect.prop(
  "I4 invalid references fail before a read and an unavailable read keeps its cause",
  { draw: checkTextures },
  ({ draw }) =>
    Effect.gen(function* () {
      const made = checkCase(draw);
      const klass = classFor(made.model, made.names.host, made.names.leaf);
      const kept = Index.fold([]);
      const good = goodReference(made, "subject");
      const target = goodReference(made, "object");
      for (const { failure } of failures(made.name)) {
        const reads = { count: 0 };
        const down = failingStore(failure, reads);
        yield* Effect.gen(function* () {
          for (const { slot, text } of badReferences(made)) {
            const subject = slot === "subject" ? text : good;
            const object = slot === "object" ? text : "";
            const message = MESSAGES.noReference(made.name, text);
            expect(() => klass.checkIn(kept, subject, object)).toThrow(refusal(message));
            expect(defectMessage(yield* Effect.exit(klass.check(subject, object)))).toBe(message);
          }
          expect(reads.count).toBe(0);
          const error = failureFrom(yield* Effect.exit(klass.check(good, target)));
          expect(error?.cause).toBe(failure);
          expect(reads.count).toBe(1);
        }).pipe(Effect.provide(down));
      }
    }),
  options,
);

class Other extends Permission<Other>()("t2096/Other", {
  model,
  on: "book",
  permission: "retitle",
}) {}
class Foreign extends Permission<Foreign>()("t2096/Foreign", {
  model: library(),
  on: "book",
  permission: "retitle",
}) {}

it.effect.prop(
  "I5 only the original proof serves its class and the store rechecks its model and authority",
  { books },
  ({ books: { object, a, b } }) =>
    Effect.gen(function* () {
      const store = yield* RelationshipStore;
      yield* Relationships.first<typeof model>(object, "author", a);
      const kept = yield* store.read;
      const proof = yield* Effect.fromResult(Retitle.checkIn(kept, a, object));
      const other = yield* Effect.fromResult(Other.checkIn(kept, a, object));
      const foreign = yield* Effect.fromResult(Foreign.checkIn(kept, a, object));
      const transfer = { object, relation: "author", subject: b } as const;
      let steps = 0;
      const step = Retitle.pipe(Effect.tap(() => Effect.sync(() => ++steps)));
      expect(Object.isFrozen(proof)).toBe(true);
      for (const bad of [{ ...proof }, other]) {
        const provide: ReturnType<typeof Retitle.provide> = Reflect.apply(
          Retitle.provide,
          undefined,
          [bad],
        );
        expect(defectMessage(yield* Effect.exit(step.pipe(provide)))).toBe(
          MESSAGES.forged(Retitle.key),
        );
      }
      expect(steps).toBe(0);
      const write = { _tag: "Write", fact: transfer } as const;
      for (const bad of [store.change({ ...proof }, write), store.change(foreign, write)]) {
        expect(defectMessage(yield* Effect.exit(bad))).toBeDefined();
        expect(yield* store.read).toBe(kept);
      }
      expect(yield* step.pipe(Retitle.provide(proof))).toBe(proof);
      expect(steps).toBe(1);
      yield* Relationships.write(proof, transfer);
      const current = yield* store.read;
      const delegate = { object, relation: "delegate", subject: a } as const;
      const contextual = yield* Effect.fromResult(
        Retitle.checkIn(current, a, object, { contextual: [delegate, delegate] }),
      );
      expect(yield* step.pipe(Retitle.provide(contextual))).toBe(contextual);
      expect(steps).toBe(2);
      expect(Result.isFailure(Retitle.checkIn(current, a, object))).toBe(true);
      expect(
        failureFrom(
          yield* Effect.exit(Relationships.write(contextual, { ...transfer, subject: a })),
        )?._tag,
      ).toBe("Denied");
      expect(yield* store.read).toBe(current);
    }).pipe(Effect.provide(Memory.layer(model, []))),
  options,
);

it.effect.prop(
  "I6 checkIn returns an untraced result on success and denial",
  { books },
  ({ books: { object, a, b } }) =>
    Effect.gen(function* () {
      const layer = Memory.layer(model, [{ object, relation: "author", subject: a }]);
      const store = yield* RelationshipStore.pipe(Effect.provide(layer));
      const kept = yield* store.read;
      for (const subject of [a, b]) {
        const { exit, spans } = yield* traced(
          Effect.sync(() => Retitle.checkIn(kept, subject, object)),
        );
        expect(spans).toHaveLength(0);
        expect(
          Exit.isSuccess(exit) &&
            Result.isResult(exit.value) &&
            (subject === a ? Result.isSuccess(exit.value) : Result.isFailure(exit.value)),
        ).toBe(true);
        const control = yield* traced(
          Retitle.check(subject, object).pipe(Effect.provideService(RelationshipStore, store)),
        );
        expect(control.spans.map((span) => span.name)).toEqual(["permissions.check"]);
      }
    }),
  options,
);
