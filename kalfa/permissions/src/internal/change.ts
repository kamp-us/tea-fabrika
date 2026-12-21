/** Admission and update are one synchronous step. A failed check leaves the old state in place. */
import { Result } from "effect";

import { Denied, NotFirst } from "../Errors.ts";
import { checkedModel, type Proof } from "../Proof.ts";
import { typeOf } from "../Reference.ts";
import type { Declared } from "./declare.ts";
import { accepted, type Fact, holds, Relationships, validate } from "./walk.ts";

export interface State {
  readonly kept: Relationships;
  readonly first: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

type Step<E> = readonly [Result.Result<void, E>, State];

type Request = { readonly _tag: "Write" | "Delete"; readonly fact: Fact };

export const checkedChange = <P>(
  model: { readonly name: string },
  declared: Declared,
  proof: Proof<P>,
  { _tag: operation, fact: { object, relation, subject } }: Request,
) => {
  const fact = { object, relation, subject };
  const rule = validate(model.name, declared, fact);
  if (operation !== "Write" && !(operation === "Delete" && rule.holds === "many")) {
    throw new Error(`Invalid operation for ${object}.${relation}`);
  }
  if (
    rule.change === undefined ||
    checkedModel(proof) !== model ||
    proof.permission !== rule.change ||
    proof.object !== object
  ) {
    throw new Error(`Expected a proof for changing ${object}.${relation}`);
  }

  return { operation, fact, rule };
};

export const change = <P>(
  model: { readonly name: string },
  declared: Declared,
  state: State,
  proof: Proof<P>,
  request: Request,
): Step<Denied> => {
  const { operation, fact, rule } = checkedChange(model, declared, proof, request);
  const { object } = fact;
  if (!holds(declared, state.kept, proof.subject, typeOf(object), proof.permission, object)) {
    return [
      Result.fail(new Denied({ subject: proof.subject, permission: proof.permission, object })),
      state,
    ];
  }

  const kept = Relationships.fold([accepted(operation, fact, rule.holds)], state.kept);
  return [Result.succeed(undefined), { ...state, kept }];
};

export const checkedFirst = (
  model: { readonly name: string },
  declared: Declared,
  { object, relation, subject }: Fact,
) => {
  const fact = { object, relation, subject };
  const rule = validate(model.name, declared, fact);
  if (rule.change === undefined || rule.holds !== "one") {
    throw new Error(`Cannot set a first holder for ${object}.${relation}`);
  }

  return fact;
};

export const first = (
  model: { readonly name: string },
  declared: Declared,
  state: State,
  input: Fact,
): Step<NotFirst> => {
  const fact = checkedFirst(model, declared, input);
  const { object, relation, subject } = fact;
  const answers = state.first.get(object);
  const original = answers?.get(relation);
  if (original === subject) return [Result.succeed(undefined), state];
  if (original !== undefined || state.kept.index.get(object)?.has(relation)) {
    return [Result.fail(new NotFirst({ object, relation })), state];
  }

  const recorded = new Map(state.first).set(object, new Map(answers).set(relation, subject));
  const kept = Relationships.fold([accepted("First", fact, "one")], state.kept);
  return [Result.succeed(undefined), { first: recorded, kept }];
};
