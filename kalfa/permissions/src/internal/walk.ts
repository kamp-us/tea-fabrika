/**
 * The index of kept relationships, and the walk over it.
 *
 * **Details**
 *
 * The index is a map from object to relation to a set of subjects, so no text join makes two facts look alike and a fact seeded twice is kept once. `make`
 * refuses every fact a real store's admission would refuse (decision 1881). `holds` is a pure function: a relation holds when the index has the subject
 * under it on the object and the relation lists the subject's type, a permission holds when one name of its union holds, and the names already met are kept,
 * so a loop alone holds nothing.
 */
import * as Reference from "../Reference.ts";
import type { Declared } from "./declare.ts";

/** One kept relationship, as text. */
interface Fact {
  readonly subject: string;
  readonly relation: string;
  readonly object: string;
}

type Index = ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>;

/** Every kept relationship of a model, indexed for the walk. Only this package makes one. */
export class Relationships {
  readonly index: Index;

  private constructor(index: Index) {
    this.index = index;
  }

  /** Checks each fact against the model and indexes them. Throws, naming the model or the fact, on the first fact that is refused. */
  static make(model: string, declared: Declared, facts: ReadonlyArray<Fact>): Relationships {
    const types = [...declared.keys()];
    const index = new Map<string, Map<string, Set<string>>>();

    for (const fact of facts) {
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
  const data = declared.get(type);
  const held = relationships.index.get(object);
  const subjectType = Reference.typeOf(subject);

  const walk = (name: string, seen: ReadonlySet<string>): boolean => {
    const relation = data?.relations.get(name);

    if (relation !== undefined) {
      // A store read under another model may keep a subject whose type this model's relation does not list: it holds nothing here.
      return relation.subjects.includes(subjectType) && held?.get(name)?.has(subject) === true;
    }

    const rule = data?.permissions.get(name);

    if (rule === undefined || seen.has(name)) {
      return false;
    }

    const next = new Set(seen).add(name);

    return rule.names.some((each) => walk(each, next));
  };

  return walk(permission, new Set());
};
