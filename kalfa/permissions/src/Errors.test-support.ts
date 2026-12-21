// Store failures, expected messages and the errors in a check's exit.
import { BadRow, type Failure, StorageFailed, Unreachable } from "@kalfa/ledger";
import { type Arbitrary, Cause, Exit, Predicate, Redacted, Result } from "effect";
import { expect } from "vitest";

import { word } from "./Generators.test-support.ts";
import type { Denied, PermissionsUnavailable } from "./index.ts";

/** What a throw must be: its message is this text, whatever kind of throw it is. */
export const refusal = (message: string) => expect.objectContaining({ message });

/** The messages a class's declaration, a check and a memory seed are refused with, written once so each law reads the same text. */
export const MESSAGES = {
  noModel: (id: string) => `permission ${id}: the model is no model Model.make made`,
  noType: (id: string, model: string, on: string) =>
    `permission ${id}: ${on} is no declared type of model ${model}`,
  noPermission: (id: string, on: string, permission: string) =>
    `permission ${id}: ${permission} is no permission of ${on}`,
  takenId: (id: string) => `permission ${id}: another permission class already has this id`,
  noReference: (model: string, text: string) => `"${text}" is no reference of model ${model}`,
  noRelation: (type: string, relation: string) =>
    `memory store: ${type} has no relation ${relation}`,
  noSubject: (type: string, relation: string, subject: string) =>
    `memory store: ${relation} of ${type} takes no subject of type ${subject}`,
  twoHolders: (object: string, relation: string, first: string, second: string) =>
    `memory store: ${object} has two holders of ${relation}, ${first} and ${second}`,
  badReference: (model: string, text: string) =>
    `memory store: "${text}" is no reference of model ${model}`,
  denied: (subject: string, permission: string, object: string) =>
    `${subject} lacks ${permission} on ${object}`,
  unavailable: (tag: string) => `permissions could not be read: ${tag}`,
  forged: (id: string) => `${id} was handed a proof no check of it made`,
  noStoreModel: "memory store: the model is no model Model.make made",
} as const;

/** The classes of failure the Ledger gives, in order: the plan's (p), (q) and (r). */
export const FAILURE_IDS: ReadonlyArray<string> = [
  "p: Unreachable",
  "q: StorageFailed",
  "r: BadRow",
];

/** One failure of each class, each with a cause made from a drawn text that is never shown. */
export const failures = (
  text: string,
): ReadonlyArray<{ readonly id: string; readonly tag: string; readonly failure: Failure }> => {
  const [p = "", q = "", r = ""] = FAILURE_IDS;

  return [
    {
      id: p,
      tag: "Unreachable",
      failure: new Unreachable({ cause: Redacted.make(new Error(text)) }),
    },
    {
      id: q,
      tag: "StorageFailed",
      failure: new StorageFailed({ cause: Redacted.make(new Error(text)) }),
    },
    { id: r, tag: "BadRow", failure: new BadRow({ cause: Redacted.make(new Error(text)) }) },
  ];
};

/** A drawn text for a failure's cause. */
export const causeTexts: Arbitrary.Arbitrary<string> = word;

/** The failure a law aims a store at when the reason does not matter: the first one. */
export const someFailure = (): Failure =>
  new Unreachable({ cause: Redacted.make(new Error("down")) });

// ---- what an exit says

/** The message of the one defect an exit failed with, or undefined when it did not fail with a defect alone. */
export const defectMessage = <E>(exit: Exit.Exit<unknown, E>): string | undefined => {
  if (Exit.isSuccess(exit) || Cause.hasFails(exit.cause)) {
    return undefined;
  }

  const found = Cause.findDefect(exit.cause);

  return Result.isSuccess(found) &&
    Predicate.hasProperty(found.success, "message") &&
    Predicate.isString(found.success.message)
    ? found.success.message
    : undefined;
};

/** What an exit says when it is printed: the pretty cause of a failure, and the empty text for a success. */
export const shown = <E>(exit: Exit.Exit<unknown, E>): string =>
  Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "";

/** The typed failure of an exit, or undefined. */
export const failureFrom = <E>(exit: Exit.Exit<unknown, E>): E | undefined =>
  Exit.isFailure(exit) ? Result.getOrUndefined(Cause.findError(exit.cause)) : undefined;

/** The denial an exit failed with, or undefined. */
export const denial = (
  exit: Exit.Exit<unknown, Denied | PermissionsUnavailable>,
): Denied | undefined => {
  const found = failureFrom(exit);

  return Predicate.isTagged(found, "Denied") ? found : undefined;
};

/** The unavailability an exit failed with, or undefined. */
export const unavailability = (
  exit: Exit.Exit<unknown, Denied | PermissionsUnavailable>,
): PermissionsUnavailable | undefined => {
  const found = failureFrom(exit);

  return Predicate.isTagged(found, "PermissionsUnavailable") ? found : undefined;
};
