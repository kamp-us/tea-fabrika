import { expect } from "@effect/vitest";
import { Arbitrary, Effect, Result, Schema } from "effect";

import { causeTexts, MESSAGES } from "./Errors.test-support.ts";
import { SEED } from "./Generators.test-support.ts";
import {
  type Denied,
  Model,
  type PermissionsUnavailable,
  Relation,
  RelationshipStore,
} from "./index.ts";
import { classFor, type Seal } from "./Permission.test-support.ts";
import { type Fact, memory } from "./Store.test-support.ts";

export const check = { arbitrary: { runs: 100, seed: SEED } };

export const graphs = Arbitrary.all({
  id: causeTexts,
  reverse: Arbitrary.schema(Schema.Boolean),
  extra: Arbitrary.array(causeTexts, { maxLength: 5 }),
}).pipe(
  Arbitrary.map(({ id, reverse, extra }) => ({
    id,
    subject: `human:${id}`,
    other: `other:${id}`,
    order: <T>(values: ReadonlyArray<T>) => (reverse ? values.toReversed() : values),
    noise: (relation: string, type: string, holder = "human") =>
      extra.map((word) => fact(`${holder}:_${word}`, relation, `${type}:_${word}`)),
  })),
);

export const fact = (subject: string, relation: string, object: string): Fact => ({
  subject,
  relation,
  object,
});

/** I3. Check the complete answer of each path against the same independent expectation. */
export const answersMatch = (
  plain: Result.Result<Seal, Denied>,
  live: Result.Result<Seal, Denied | PermissionsUnavailable>,
  fields: Seal,
  allowed: boolean,
  label?: string,
) => {
  for (const result of [plain, live]) {
    if (allowed) {
      expect(Result.isSuccess(result) && result.success, label).toEqual(fields);
    } else {
      expect(Result.isFailure(result) && result.failure, label).toMatchObject({
        ...fields,
        _tag: "Denied",
        message: MESSAGES.denied(fields.subject, fields.permission, fields.object),
      });
    }
  }
};

/** Run every case through a real permission and memory store. A defect or an unavailable store is never a denial. */
export const answers = (
  model: ReturnType<typeof Model.make>,
  on: string,
  subject: string,
  object: string,
  storeModel = model,
) => {
  const classes = new Map<string, ReturnType<typeof classFor>>();

  return Effect.fnUntraced(function* (
    facts: ReadonlyArray<Fact>,
    expected: Readonly<Record<string, boolean>>,
    label: string,
    checked = subject,
    target = object,
  ) {
    const store = yield* RelationshipStore.pipe(Effect.provide(memory(storeModel, facts)));
    const kept = yield* store.read;

    for (const [permission, allowed] of Object.entries(expected)) {
      const klass = classes.get(permission) ?? classFor(model, on, permission);
      classes.set(permission, klass);
      const result = yield* klass
        .check(checked, target)
        .pipe(Effect.provideService(RelationshipStore, store), Effect.result);
      answersMatch(
        klass.checkIn(kept, checked, target),
        result,
        { subject: checked, permission, object: target },
        allowed,
        `${label}: ${permission}`,
      );
    }
  });
};

export const secrets = (review: boolean) => {
  let calls = 0;
  const settings = { review };
  const model = Model.make("vault")
    .type("human", {})
    .type("project", {
      relations: { admin: Relation.many(["human"]) },
      permissions: { manageSecrets: (r) => r.union("admin") },
    })
    .type("secret", {
      relations: { project: Relation.one(["project"]), reviewer: Relation.many(["human"]) },
      permissions: {
        fetch: (r) => {
          calls++;
          const manage = r.arrow("project", "manageSecrets");
          return settings.review ? r.intersection("reviewer", manage) : manage;
        },
      },
    });

  settings.review = !review;
  return { model, calls: () => calls };
};

export const linked = (wide: boolean) =>
  Model.make("links")
    .type("human", {})
    .type("other", {})
    .type("book", {
      relations: {
        author: Relation.many(wide ? ["human", "other"] : ["human"]),
        editor: Relation.many(["human"]),
      },
      permissions: { read: (r) => r.union("author") },
    })
    .type("draft", { relations: { read: Relation.many(["human"]) } })
    .type("archive", { relations: { read: Relation.many(["human"]) } })
    .type("page", {
      relations: {
        source: Relation.many(wide ? ["book", "draft", "archive"] : ["book", "draft"]),
        copy: Relation.many(["book"]),
      },
      permissions: { view: (r) => r.arrow("source", "read") },
    });

/** A declaration that bypasses the compiler, as in M2. */
export const nested = (name: string, part: unknown) => {
  const start = Model.make(name)
    .type("human", {})
    .type("book", { relations: { read: Relation.many(["human"]), edit: Relation.one(["human"]) } })
    .type("draft", { relations: { read: Relation.many(["human"]) } });

  const shape = {
    relations: {
      source: Relation.many(["book", "draft"]),
      parent: Relation.one(["page"]),
      author: Relation.one(["human"]),
    },
    permissions: {
      view: (r: Model.Rules<"author">) => {
        expect(Object.keys(r).toSorted()).toEqual(["arrow", "intersection", "union"]);
        return Reflect.apply(r.intersection, r, ["author", part]);
      },
    },
  };
  return Reflect.apply(start.type, start, ["page", shape]);
};
