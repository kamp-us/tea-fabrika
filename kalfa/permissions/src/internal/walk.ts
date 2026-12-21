/**
 * The index of kept relationships, and the walk over it.
 *
 * **Details**
 *
 * The index is a map from object to relation to a set of subjects, so no text join makes two facts look alike and a fact seeded twice is kept once. `make`
 * refuses every fact a real store's admission would refuse (decision 1881). `holds` is a pure function: a relation holds when the index has the subject
 * under it on the object and the relation lists the subject's type, and a permission holds when its rule does. Each branch remembers the permissions it
 * is checking on each object, so a cycle alone holds nothing.
 */
import { Predicate } from "effect";

import * as Reference from "../Reference.ts";
import { type Declared, Rule } from "./declare.ts";

/** One kept relationship, as text. */
export interface Fact {
  readonly subject: string;
  readonly relation: string;
  readonly object: string;
}

/** Seeds and changes accept the same references, relations and subject types. */
export const validate = (
  model: string,
  declared: Declared,
  fact: Fact,
  types = [...declared.keys()],
) => {
  for (const text of [fact.subject, fact.object]) {
    if (!Reference.isReference(text, types)) {
      throw new Error(`memory store: ${Reference.refusal(model, text)}`);
    }
  }

  const type = Reference.typeOf(fact.object);
  const subjectType = Reference.typeOf(fact.subject);
  const relation = declared.get(type)?.relations.get(fact.relation);

  if (relation === undefined) {
    throw new Error(`memory store: ${type} has no relation ${fact.relation}`);
  }

  if (!relation.subjects.includes(subjectType)) {
    throw new Error(
      `memory store: ${fact.relation} of ${type} takes no subject of type ${subjectType}`,
    );
  }

  return relation;
};

type Index = ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>;

/** Every kept relationship of a model, indexed for the walk. Only this package makes one. */
export class Relationships {
  readonly index: Index;

  private constructor(index: Index) {
    this.index = index;
  }

  /** Replace just the path to this fact. Earlier reads stay unchanged. */
  static apply(
    current: Relationships,
    { object, relation, subject }: Fact,
    operation: "replace" | "add" | "remove",
  ): Relationships {
    const held = new Map(current.index.get(object));
    const subjects = new Set(operation === "replace" ? [] : held.get(relation));
    if (operation === "remove") {
      if (!subjects.delete(subject)) return current;
    } else {
      subjects.add(subject);
    }
    if (subjects.size === 0) held.delete(relation);
    else held.set(relation, subjects);
    const index = new Map(current.index);
    if (held.size === 0) index.delete(object);
    else index.set(object, held);
    return new Relationships(index);
  }

  /** Checks each fact against the model and indexes them. Throws, naming the model or the fact, on the first fact that is refused. */
  static make(model: string, declared: Declared, facts: ReadonlyArray<Fact>): Relationships {
    const types = [...declared.keys()];
    const index = new Map<string, Map<string, Set<string>>>();

    for (const fact of facts) {
      const relation = validate(model, declared, fact, types);

      const held = index.get(fact.object) ?? new Map<string, Set<string>>();
      const subjects = held.get(fact.relation) ?? new Set<string>();
      const [first] = subjects;

      if (relation.holds === "one" && first !== undefined && first !== fact.subject) {
        throw new Error(
          `memory store: ${fact.object} has two holders of ${fact.relation}, ${first} and ${fact.subject}`,
        );
      }

      subjects.add(fact.subject);
      held.set(fact.relation, subjects);
      index.set(fact.object, held);
    }

    return new Relationships(index);
  }
}

/** Whether `subject` holds `permission` on `object`, an object of `type`, over what `declared` says and `relationships` keeps. */
export const holds = (
  declared: Declared,
  relationships: Relationships,
  subject: string,
  type: string,
  permission: string,
  object: string,
): boolean => {
  const subjectType = Reference.typeOf(subject);
  const active = new Map<string, Set<string>>();

  const walk = (on: string, current: string, name: string): boolean => {
    const data = declared.get(on);
    const held = relationships.index.get(current);
    const relation = data?.relations.get(name);
    if (relation !== undefined) {
      return relation.subjects.includes(subjectType) && held?.get(name)?.has(subject) === true;
    }

    const rule = data?.permissions.get(name);
    const seen = active.get(current) ?? new Set<string>();
    if (rule === undefined || seen.has(name)) {
      return false;
    }

    const part = (value: string | Rule): boolean =>
      Predicate.isString(value)
        ? walk(on, current, value)
        : Rule.match(value, {
            union: ({ parts }) => parts.some(part),
            intersection: ({ parts }) => parts.every(part),
            arrow: ({ relation, name }) => {
              const allowed = data?.relations.get(relation)?.subjects;
              // The store may have been seeded under a wider model. Check every hop against this one.
              for (const holder of held?.get(relation) ?? []) {
                const linked = Reference.typeOf(holder);
                if (allowed?.includes(linked) && walk(linked, holder, name)) {
                  return true;
                }
              }
              return false;
            },
          });

    active.set(current, seen.add(name));
    const result = part(rule);
    seen.delete(name);
    return result;
  };

  return walk(type, object, permission);
};
