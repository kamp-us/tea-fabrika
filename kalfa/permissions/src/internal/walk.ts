/**
 * The index of relationships, and the walk over it.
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

/** One relationship, as text. */
export interface Fact {
  readonly subject: string;
  readonly relation: string;
  readonly object: string;
}

const checkHolder = (
  source: string,
  object: string,
  relation: string,
  holders: ReadonlySet<string>,
  subject: string,
) => {
  for (const first of holders) {
    if (first === subject) continue;
    throw new Error(`${source}: ${object} has two holders of ${relation}, ${first} and ${subject}`);
  }
};

/** Seeds, contextual relationships and changes accept the same references, relations and subject types. */
export const validate = (
  model: string,
  declared: Declared,
  fact: Fact,
  types = [...declared.keys()],
  source = "memory store",
) => {
  for (const text of [fact.subject, fact.object]) {
    if (!Reference.isReference(text, types)) {
      throw new Error(`${source}: ${Reference.refusal(model, text)}`);
    }
  }

  const type = Reference.typeOf(fact.object);
  const subjectType = Reference.typeOf(fact.subject);
  const relation = declared.get(type)?.relations.get(fact.relation);

  if (relation === undefined) {
    throw new Error(`${source}: ${type} has no relation ${fact.relation}`);
  }

  if (!relation.subjects.includes(subjectType)) {
    throw new Error(
      `${source}: ${fact.relation} of ${type} takes no subject of type ${subjectType}`,
    );
  }

  return relation;
};

type Index = ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>;

/** Relationships of a model, indexed for the walk. Only this package makes one. */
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
  static make(
    model: string,
    declared: Declared,
    facts: ReadonlyArray<Fact>,
    source = "memory store",
  ): Relationships {
    const types = [...declared.keys()];
    const index = new Map<string, Map<string, Set<string>>>();

    for (const { subject, relation: name, object } of facts) {
      const relation = validate(
        model,
        declared,
        { subject, relation: name, object },
        types,
        source,
      );

      const held = index.get(object) ?? new Map<string, Set<string>>();
      const subjects = held.get(name) ?? new Set<string>();
      if (relation.holds === "one") {
        checkHolder(source, object, name, subjects, subject);
      }

      subjects.add(subject);
      held.set(name, subjects);
      index.set(object, held);
    }

    return new Relationships(index);
  }
}

/** Combine just the touched pairs. Check all single holders, even on paths the walk will skip. */
const together = (declared: Declared, kept: Index, contextual: Index): Index => {
  const combined = new Map<string, Map<string, ReadonlySet<string>>>();
  for (const [object, relations] of contextual) {
    const type = declared.get(Reference.typeOf(object));
    const held = new Map<string, ReadonlySet<string>>();
    for (const [name, added] of relations) {
      const existing = kept.get(object)?.get(name);
      if (existing && type?.relations.get(name)?.holds === "one") {
        for (const subject of added) {
          checkHolder("contextual", object, name, existing, subject);
        }
      }
      held.set(name, existing ? new Set([...existing, ...added]) : added);
    }
    combined.set(object, held);
  }
  return combined;
};

/** Whether `subject` holds `permission` on `object`, an object of `type`, over what `declared` says and `relationships` keeps. */
export const holds = (
  declared: Declared,
  relationships: Relationships,
  subject: string,
  type: string,
  permission: string,
  object: string,
  contextual?: Relationships,
): boolean => {
  const combined = contextual && together(declared, relationships.index, contextual.index);
  const holders = (current: string, name: string) =>
    combined?.get(current)?.get(name) ?? relationships.index.get(current)?.get(name);
  const subjectType = Reference.typeOf(subject);
  const active = new Map<string, Set<string>>();

  const walk = (on: string, current: string, name: string): boolean => {
    const data = declared.get(on);
    const relation = data?.relations.get(name);
    if (relation !== undefined) {
      return (
        relation.subjects.includes(subjectType) && holders(current, name)?.has(subject) === true
      );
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
              for (const holder of holders(current, relation) ?? []) {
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
