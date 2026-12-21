/**
 * The checks a declaration passes when it is made, and the declared data a model keeps.
 *
 * **Details**
 *
 * The types refuse every mistake a written declaration can hold. A value that got past them with a cast is refused here, at the call that
 * declares it, with a message that names the model and the place.
 */
import { Predicate, Schema } from "effect";

import type { Holds, Relation } from "../Relation.ts";

type IsUnion<U, Each = U> = [U] extends [never]
  ? false
  : U extends unknown
    ? [Each] extends [U]
      ? false
      : true
    : never;

/** A name written in code: one literal word, not a plain text, not a text pattern such as `x${string}` and not a union of words. */
export type Literal<N extends string> =
  Record<never, never> extends Record<N, 1> ? never : IsUnion<N> extends true ? never : N;

type Part<N extends string, L extends object> = N | Expression<N, L>;

type Parts<N extends string, L extends object> = readonly [
  first: Part<N, L>,
  ...rest: ReadonlyArray<Part<N, L>>,
];

type Pair<L extends object> = {
  [K in keyof L & string]: [relation: K, name: L[K] & string];
}[keyof L & string];

// Distribute over the pairs so a startup choice keeps each relation with its own target.
type Arrow<A> = A extends [infer Relation, infer Name]
  ? { readonly _tag: "arrow"; readonly relation: Relation; readonly name: Name }
  : never;

/** Even a rule returned directly must pair the relation with one of its targets. */
export type Expression<N extends string, L extends object> =
  | { readonly _tag: "union" | "intersection"; readonly parts: Parts<N, L> }
  | Arrow<Pair<L>>;

export interface Rules<N extends string, L extends object> {
  readonly union: <const A extends Parts<N, L>>(
    ...parts: A
  ) => { readonly _tag: "union"; readonly parts: A };
  readonly intersection: <const A extends Parts<N, L>>(
    ...parts: A
  ) => { readonly _tag: "intersection"; readonly parts: A };
  readonly arrow: <A extends Pair<L>>(...pair: A) => Arrow<A>;
}

const node = <S extends Schema.Constraint>(part: S) =>
  Schema.TaggedUnion({
    union: { parts: Schema.Array(part) },
    intersection: { parts: Schema.Array(part) },
    arrow: { relation: Schema.String, name: Schema.String },
  });

// Check one node at a time so a bad inner part gets its own refusal.
const Node = node(Schema.Unknown);
const isNode = Schema.is(Node);
export type Rule =
  | { readonly _tag: "union" | "intersection"; readonly parts: ReadonlyArray<string | Rule> }
  | { readonly _tag: "arrow"; readonly relation: string; readonly name: string };
export const Rule = node(
  Schema.Union([Schema.String, Schema.suspend((): Schema.Schema<Rule> => Rule)]),
);

/** One declared relation, as the walk reads it. */
interface RelationData {
  readonly holds: Holds;
  readonly subjects: ReadonlyArray<string>;
  readonly change: string | undefined;
}

/** One declared type: its relations and its permissions, each by name. */
interface TypeData {
  readonly relations: ReadonlyMap<string, RelationData>;
  readonly permissions: ReadonlyMap<string, Rule>;
}

/** Every declared type of a model, by name. */
export type Declared = ReadonlyMap<string, TypeData>;

function arrow<A extends [string, string]>(...pair: A): Arrow<A>;
function arrow(relation: string, name: string): Arrow<[string, string]> {
  return { _tag: "arrow", relation, name };
}

/** The same builders for every type. The declaration checks their output before keeping it. */
function builders<N extends string, L extends object>(): Rules<N, L> {
  return {
    union: (...parts) => ({ _tag: "union", parts }),
    intersection: (...parts) => ({ _tag: "intersection", parts }),
    arrow,
  };
}

const NAME_RULE = "a name starts with a lowercase letter and holds only letters, digits and _";

const isName = Schema.is(Schema.String.check(Schema.isPattern(/^[a-z][A-Za-z0-9_]*$/u)));

const refusal = (model: string, text: string): Error => new Error(`model ${model}: ${text}`);

const snapshot = (model: string, place: string, value: unknown): Rule => {
  if (!isNode(value)) {
    const kind = Predicate.hasProperty(value, "_tag") ? String(value._tag) : "undefined";
    if (Object.hasOwn(Node.cases, kind)) {
      throw refusal(model, `${place} has a malformed ${kind} rule`);
    }
    throw refusal(model, `${place} has a rule of kind "${kind}", which is no kind of rule`);
  }

  const group = ({ _tag, parts }: Exclude<typeof Node.Type, { _tag: "arrow" }>): Rule => {
    if (parts.length === 0) {
      throw refusal(model, `${place} names nothing`);
    }
    const copy = Array.from(parts, (part) =>
      Predicate.isString(part) ? part : snapshot(model, place, part),
    );
    return Object.freeze({ _tag, parts: Object.freeze(copy) });
  };
  return Node.match(value, {
    union: group,
    intersection: group,
    arrow: ({ _tag, relation, name }) => Object.freeze({ _tag, relation, name }),
  });
};

const validate = (
  model: string,
  declared: Declared,
  type: string,
  each: string,
  rule: Rule,
): void => {
  const place = `${type}.${each}`;
  const checkName = (on: string, name: string) => {
    const data = declared.get(on);
    if (!data?.relations.has(name) && !data?.permissions.has(name)) {
      throw refusal(model, `${place} names ${name}, which is no relation or permission of ${on}`);
    }
  };
  const group = ({ parts }: { readonly parts: ReadonlyArray<string | Rule> }) => {
    for (const part of parts) {
      if (Predicate.isString(part)) {
        checkName(type, part);
      } else {
        validate(model, declared, type, each, part);
      }
    }
  };
  Rule.match(rule, {
    union: group,
    intersection: group,
    arrow: ({ relation, name }) => {
      const link = declared.get(type)?.relations.get(relation);
      if (link === undefined) {
        throw refusal(model, `${place} names ${relation}, which is no relation of ${type}`);
      }
      for (const subject of link.subjects) {
        checkName(subject, name);
      }
    },
  });
};

/**
 * Adds one type to a model's declared types and gives the result, or throws at the first mistake.
 *
 * **Details**
 *
 * The earlier map is left as it was. The order of the checks is the order of the messages: names, a repeat, a name that is both a relation
 * and a permission, each relation, each permission read in full, the names each rule takes, then each `change`.
 */
export const declareType = <N extends string, L extends object, P extends string>(
  model: string,
  declared: Declared,
  name: string,
  relations: Readonly<Record<string, Relation<string, Holds, string>>>,
  permissions: Readonly<Record<P, (rules: Rules<N, L>) => unknown>> | undefined,
): Declared => {
  const relationNames = Object.keys(relations);
  const permissionNames = Object.keys(permissions ?? {});

  for (const each of [name, ...relationNames, ...permissionNames]) {
    if (!isName(each)) {
      throw refusal(model, `"${each}" is no name: ${NAME_RULE}`);
    }
  }

  if (declared.has(name)) {
    throw refusal(model, `type ${name} is declared twice`);
  }

  for (const each of permissionNames) {
    if (relationNames.includes(each)) {
      throw refusal(model, `${name}.${each} is both a relation and a permission`);
    }
  }

  const kept = new Map<string, RelationData>();

  // What the caller passed stays its own: each relation and each rule is read once, copied, and the copy is frozen, so a change the caller makes later
  // reaches nothing a check reads.
  for (const [each, relation] of Object.entries(relations)) {
    const { holds, change } = relation;
    const subjects = Object.freeze([...relation.subjects]);

    if (subjects.length === 0) {
      throw refusal(model, `${name}.${each} names nothing`);
    }

    const missing = subjects.find((subject) => subject !== name && !declared.has(subject));

    if (missing !== undefined) {
      throw refusal(model, `${name}.${each} names ${missing}, which is no declared type`);
    }

    kept.set(each, Object.freeze({ holds, subjects, change }));
  }

  const rules = new Map<string, Rule>();
  const helper = builders<N, L>();
  for (const [each, body] of Object.entries<(rules: Rules<N, L>) => unknown>(permissions ?? {})) {
    rules.set(each, snapshot(model, `${name}.${each}`, body(helper)));
  }
  const next = new Map([...declared, [name, { relations: kept, permissions: rules }] as const]);
  for (const [each, rule] of rules) {
    validate(model, next, name, each, rule);
  }

  for (const [each, relation] of kept) {
    if (relation.change !== undefined && !rules.has(relation.change)) {
      throw refusal(
        model,
        `${name}.${each} changes by ${relation.change}, which is no permission of ${name}`,
      );
    }
  }

  return next;
};

/** What each model has declared, kept beside the model where only this package reads it: the model itself holds no declared data a caller could reach. */
const models = new WeakMap<object, Declared>();

/** Keeps the data a model was made with. */
export const remember = (model: object, declared: Declared): void => {
  models.set(model, declared);
};

/** The data a model was made with, or undefined for a value `Model.make` never made. */
export const recall = (model: object): Declared | undefined => models.get(model);
