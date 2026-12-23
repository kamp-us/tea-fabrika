import type { Program } from "@kalfa/program";
import { type Duration, Result, Schema, SchemaAST } from "effect";

import type { Selected } from "./Check.ts";
import { type Field, typeText, valueText } from "./internal/fields.ts";
import { fault } from "./internal/location.ts";
import { described, once } from "./internal/programs.ts";
import { fits } from "./internal/routes.ts";
import { type Purse, spend, uncounted } from "./internal/work.ts";
import type { Fault, Range, Start } from "./Syntax.ts";

/** One start on the way from the inspected program down to a leaf. */
export const Segment = Schema.Struct({
  /** The start's position among its script's starts. */
  slot: Schema.Natural,
  /** Its `as` name, if it has one. */
  step: Schema.optionalKey(Schema.NonEmptyString),
  /** The selected registration. */
  program: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
});
export type Segment = typeof Segment.Type;

const Requirement = Schema.TaggedUnion({
  /** From a leaf's `needs`: the role the leaf declared and its described contract. */
  operation: { role: Schema.NonEmptyString, contract: Schema.Json },
  /**
   * From a script's `use @role`, with the program it means: the project's for that role, or the one a caller's `with` chose. It asks for
   * no operation of its own. The steps' needs under the role are uses of their own. With neither, no program is named yet: a caller
   * further out still has to supply the role.
   */
  actor: {
    role: Schema.NonEmptyString,
    program: Schema.optionalKey(Schema.NonEmptyString),
    version: Schema.optionalKey(Schema.NonEmptyString),
  },
});

const Choice = Schema.TaggedUnion({
  /** The caller must supply the use's role. */
  outstanding: {},
  /** A step owned by the script at `at`, a path from the inspected program. */
  step: { at: Schema.Array(Segment), step: Schema.NonEmptyString },
});

/** One path's requirement and the binding chosen for it, as `deps` lists it. */
export const Use = Schema.Struct({
  path: Schema.Array(Segment),
  /** The role its caller sees, after renames. */
  role: Schema.NonEmptyString,
  requirement: Requirement,
  choice: Choice,
});
export type Use = typeof Use.Type;

type Need = Program.Declaration["needs"][number];

/** A use with the need it came from. Only an operation use has one, and only it is checked by its types. */
export type OperationUse = Use & {
  readonly requirement: Extract<Use["requirement"], { readonly _tag: "operation" }>;
  readonly need: Need;
};
export type Traced =
  | OperationUse
  | (Use & {
      readonly requirement: Extract<Use["requirement"], { readonly _tag: "actor" }>;
      /** What the script asks this role for when a start leaves an argument out. */
      readonly defaults?: ReadonlyArray<Default>;
      /** Nothing uses the role but defaults, so the script needs it only until they are read. */
      readonly once?: true;
    });

/** One argument a script asks an actor for when a start leaves it out. */
export interface Default {
  readonly arg: string;
  readonly role: string;
  readonly operation: string;
  /** The version of the role's program the script was checked with. */
  readonly version: string;
  /** The argument's own type, which the answer fits. */
  readonly answer: Field;
  /** In a caller's uses: the call gives a value, so nobody is asked. */
  readonly given?: true;
}

/** A called script's own defaults, with the ones its call gives a value for marked. */
const givenBy =
  ({ args }: Start) =>
  (use: Traced): Traced =>
    "need" in use || !use.defaults || use.path.length > 0
      ? use
      : {
          ...use,
          defaults: use.defaults.map((asked) =>
            args.some(({ name }) => name.text === asked.arg) ? { ...asked, given: true } : asked,
          ),
        };

/** An operation that takes nothing: a default asks with no input. */
const takesNothing = ({ ast }: Field) =>
  SchemaAST.isVoid(ast) ||
  (SchemaAST.isObjects(ast) &&
    ast.propertySignatures.length === 0 &&
    ast.indexSignatures.length === 0 &&
    !ast.checks);

/** Why this program cannot answer a default, or none when it can. `by` is the name a person knows it by. */
export function cannotAnswer(
  { arg, operation, answer }: Pick<Default, "arg" | "operation" | "answer">,
  by: string,
  declaration: Program.Declaration | undefined,
  work: Purse = uncounted(),
): string | undefined {
  const offers = (declaration?.provides ?? []).filter((o) => o.operation === operation);
  const [offer] = offers;
  if (!offer) return `@${by} does not answer ${operation}, so --${arg} cannot ask for it.`;
  if (offers.length > 1)
    return `@${by} answers ${operation} in more than one version, so --${arg} cannot choose one.`;
  if (!takesNothing(offer.input))
    return `${operation} of @${by} needs an input, so --${arg} cannot ask for it.`;
  if (Object.keys(offer.events).length > 0)
    return `${operation} of @${by} also sends events, so --${arg} cannot ask for it.`;
  if (fits(offer.answer, answer, work)) return undefined;
  const [has, needs] = [typeText(offer.answer), typeText(answer)];
  // One word for both would not say what differs.
  return has && needs && has !== needs
    ? `@${by} answers ${operation} with ${has}, and --${arg} needs ${needs}.`
    : `The answer of @${by} to ${operation} does not fit --${arg}.`;
}

export const outstanding = { _tag: "outstanding" } as const;
const plain = Schema.decodeUnknownSync(Schema.Json);

/** The uses of a leaf program: one outstanding use for each of its needs. */
export const needsOf = once((declaration: Program.Declaration): ReadonlyArray<Traced> => {
  const description = described(declaration);
  if (Result.isFailure(description)) return [];
  return declaration.needs.map((need, i) => ({
    path: [],
    role: need.contract.role,
    requirement: {
      _tag: "operation",
      role: need.contract.role,
      contract: plain(description.success.needs[i]),
    },
    need,
    choice: outstanding,
  }));
});

/** The plain row, without the need's schemas. */
export const rowOf = (use: Traced): Use => ({
  path: use.path,
  role: use.role,
  requirement: use.requirement,
  choice: use.choice,
});

export type Aspect = "operation" | "version" | "input" | "answer" | "events" | "program";

/** The selected program offered for a binding. */
export interface Provider {
  /** Its declaration, when known. An operation use is never served without one. */
  readonly declaration?: Program.Declaration | undefined;
  readonly registration: string;
  readonly version: string;
}

/** Whether the provider serves the requirement, with the first failed aspect. */
export function serves(
  use: Traced,
  provider: Provider,
  work: Purse = uncounted(),
): Result.Result<void, Aspect> {
  if (!("need" in use)) {
    const { program, version } = use.requirement;
    if (program === undefined) return Result.void;
    if (provider.registration !== program) return Result.fail("program");
    return provider.version === version ? Result.void : Result.fail("version");
  }
  const need = use.need.contract;
  const named = (provider.declaration?.provides ?? []).filter(
    (o) => o.operation === need.operation,
  );
  if (named.length === 0) return Result.fail("operation");
  const offer = named.find((o) => o.version === need.version);
  if (offer === undefined) return Result.fail("version");
  if (!fits(need.input, offer.input, work)) return Result.fail("input");
  if (!fits(offer.answer, need.answer, work)) return Result.fail("answer");
  const events = Object.entries(need.events).every(
    ([name, field]) => Object.hasOwn(offer.events, name) && fits(offer.events[name]!, field, work),
  );
  return events ? Result.void : Result.fail("events");
}

/** The steps down to the program that has the need, by the names a script gives them. */
const stepsOf = ({ path }: Traced) =>
  path.map((s) => s.step ?? s.program.slice(s.program.lastIndexOf("/") + 1)).join(" > ");

/** Why `by` cannot take a use's role: the role, the operation, the step that needs it and the aspect that did not fit. */
export function unserved(use: OperationUse, by: string, aspect: Aspect): string {
  const { operation, version } = use.need.contract;
  return `Step ${stepsOf(use)} needs operation "${operation}" version ${version} from role "${use.role}", and @${by} does not serve it. What differs: ${aspect}.`;
}

/**
 * Why the process behind a use's role cannot answer it as often as its step asks. `age` is none when it was given and cannot be read, and
 * `shortest` is how often that process checks at most, if it says.
 */
export function tooRare(
  use: OperationUse,
  age: Duration.Duration | undefined,
  shortest?: Duration.Duration,
): string {
  const by = `@${use.role}`;
  const needs = `Step ${stepsOf(use)} needs ${use.need.contract.operation} from ${by}`;
  if (age === undefined) return `${needs}, but the age it was started with cannot be read.`;
  const least = shortest && valueText(shortest);
  return (
    `${needs} checked every ${valueText(age)}, but ${by} ` +
    (least
      ? `checks no more often than every ${least}. Give ${least} or longer.`
      : "does not say how often it can check.")
  );
}

const refuse = (at: Range, explanation: string, expected?: Aspect) =>
  Result.fail(fault("binding", explanation, at, expected === undefined ? {} : { expected }));

interface Call {
  readonly start: Start;
  readonly selected: Selected & { readonly registration: string };
}

const within =
  (step: Segment) =>
  (use: Traced): Traced => ({
    ...use,
    path: [step, ...use.path],
    choice:
      use.choice._tag === "step" ? { ...use.choice, at: [step, ...use.choice.at] } : use.choice,
  });

/** What a script's `use @role` asks for, once its program is known. */
export const actorOf = (role: string, provider?: Provider) => ({
  _tag: "actor" as const,
  role,
  ...(provider && { program: provider.registration, version: provider.version }),
});

/** The use with its actor's program decided by the caller's explicit binding. An operation use names no program. */
const decidedBy = (use: Traced, provider?: Provider): Traced =>
  "need" in use ? use : { ...use, requirement: actorOf(use.requirement.role, provider) };

/**
 * Every use of a script: its own `use @role` lines, then each start's uses in slot order. A start's `with` reaches only
 * the uses its program leaves outstanding, and decides their program: the earlier step's, or that of the script's own
 * `use @x`, where the role stays outstanding as `x`. That program must serve every operation used under the role, with no
 * fallback. `actors` has every role of the script's own, also one the project names no program for: whoever supplies it is checked.
 */
export function usesOf(
  actors: ReadonlyMap<string, Provider | undefined>,
  calls: ReadonlyArray<Call>,
  work: Purse = uncounted(),
): Result.Result<ReadonlyArray<Traced>, Fault> {
  const uses: Traced[] = [...actors].map(([role, provider]) => ({
    path: [],
    role,
    requirement: actorOf(role, provider),
    choice: outstanding,
  }));
  for (const [slot, { start, selected }] of calls.entries()) {
    const step: Segment = {
      slot,
      ...(start.alias === undefined ? {} : { step: start.alias.text }),
      program: selected.registration,
      version: selected.version,
    };
    const given = selected.uses ?? needsOf(selected.declaration);
    for (const { path } of given) spend(work, 2 + path.length);
    const inner = given.map(givenBy(start)).map(within(step));
    const decided = new Map<string, (use: Traced) => Traced>();
    for (const { field, value } of start.bindings ?? []) {
      spend(work, inner.length + slot);
      const open = inner.filter((u) => u.choice._tag === "outstanding" && u.role === field.text);
      if (open.length === 0)
        return refuse(field.range, "The program leaves no use of this role to its caller.");
      const earlier = calls.slice(0, slot).find((c) => c.start.alias?.text === value.text);
      const provider = earlier?.selected ?? actors.get(value.text);
      if (!provider && !actors.has(value.text))
        return refuse(
          value.range,
          `Name an earlier step, or add "use @${value.text}" to this script.`,
        );
      for (const use of open) {
        if (!provider || !("need" in use)) continue;
        const served = serves(use, provider, work);
        if (Result.isFailure(served))
          return refuse(value.range, unserved(use, value.text, served.failure), served.failure);
      }
      for (const use of open)
        for (const asked of ("defaults" in use && use.defaults) || []) {
          const { arg, operation } = asked;
          if (earlier)
            return refuse(
              value.range,
              `@${value.text} is a step of this script, so --${arg} cannot ask it for the project's ${operation}.`,
            );
          const why = provider && cannotAnswer(asked, value.text, provider.declaration, work);
          if (why) return refuse(value.range, why);
        }
      const step = { choice: { _tag: "step", at: [], step: value.text } } as const;
      const chosen = earlier ? step : { role: value.text };
      decided.set(field.text, (use) => ({ ...decidedBy(use, provider), ...chosen }));
    }
    for (const use of inner)
      uses.push(use.choice._tag === "outstanding" ? (decided.get(use.role)?.(use) ?? use) : use);
  }
  const programs = new Map<string, Extract<Use["requirement"], { readonly _tag: "actor" }>>();
  for (const use of uses) {
    if (use.choice._tag !== "outstanding" || use.requirement._tag !== "actor") continue;
    if (use.requirement.program === undefined) continue;
    const prior = programs.get(use.role);
    if (
      prior &&
      (prior.program !== use.requirement.program || prior.version !== use.requirement.version)
    ) {
      const where = use.path[0] && calls[use.path[0].slot]?.start.range;
      return refuse(where ?? calls[0]!.start.range, "One role cannot name two programs.");
    }
    programs.set(use.role, use.requirement);
  }
  return Result.succeed(uses);
}
