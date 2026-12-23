import { Context, Duration, type Effect, Option, Result, Schema, SchemaAST } from "effect";

import type { RetryServices } from "./deferred.ts";

type Field = Schema.Codec<unknown, unknown>;
export type Fields = Readonly<Record<string, Field>>;
export type Values<F extends Fields> = { readonly [K in keyof F]: F[K]["Type"] };
export type Cases<F extends Fields> = {
  [K in keyof F & string]: { readonly _tag: K; readonly data: F[K]["Type"] };
}[keyof F & string];

type Age =
  | { readonly _tag: "argument"; readonly name: string }
  | { readonly _tag: "fixed"; readonly value: Duration.Duration };

/** The public contract for one operation a program asks its host to supply. */
export interface Operation {
  readonly role: string;
  readonly path: ReadonlyArray<string>;
  readonly operation: string;
  readonly version: string;
  readonly input: Field;
  readonly answer: Field;
  readonly events: Fields;
  readonly age?: Age;
}

/** What the host supplies for the same operation contract the program declares. */
export interface Provider<C extends Operation> {
  readonly contract: C;
  readonly call: (input: C["input"]["Type"]) => Effect.Effect<C["answer"]["Type"]>;
}

/** One operation a program can serve to a role's users. A need's own contract object fits here as it is. */
export interface Offer {
  readonly operation: string;
  readonly version: string;
  readonly input: Field;
  readonly answer: Field;
  readonly events: Fields;
  /** The duration argument that says how often the program checks at most. Absent means that it promises no age. */
  readonly minimum?: { readonly argument: string };
}

interface Requirement {
  readonly service: Context.Key<unknown, unknown>;
  readonly contract: Operation;
  /** The members its service may have beside `contract` and `call`, each by its own contract. A host may offer some, all or none. */
  readonly optional?: Readonly<Record<string, Operation>>;
}

export interface Options {
  readonly args: Fields;
  readonly inputs: Fields;
  readonly events: Fields;
  readonly outputs: Fields;
  readonly startup: { readonly actions: ReadonlyArray<string> };
  readonly needs: ReadonlyArray<Requirement>;
  /** What the program serves. Absent means it serves nothing, so no binding can choose it. */
  readonly provides?: ReadonlyArray<Offer>;
}

/** The members of a service that a host may leave out, absent or undefined, in any of its shapes (`& string` keeps a union whole). */
type OptionalOf<S> = {
  readonly [K in keyof S & string as undefined extends S[K] ? K : never]?: Exclude<S[K], undefined>;
};
type KeysOfAny<S> = S extends unknown ? keyof S : never;
/** Whether a need lists each optional member of its service, with that member's contract, and no other: an unlisted one would be lost in silence. */
type Lists<N, S> = N extends { readonly optional: infer O extends Record<string, Operation> }
  ? [keyof OptionalOf<S>, keyof O] extends [keyof O, keyof OptionalOf<S>]
    ? [OptionalOf<S>] extends [{ readonly [K in keyof O]?: Provider<O[K]> }]
      ? true
      : false
    : false
  : [keyof OptionalOf<S>] extends [never]
    ? true
    : false;

/** The need itself when its service takes its contracts, or never. Over a union each need is judged alone. */
type Served<N> = N extends {
  readonly service: Context.Key<infer I, infer S>;
  readonly contract: infer C extends Operation;
}
  ? [I] extends [never]
    ? never
    : [S] extends [Provider<C>]
      ? // (a member only some shapes of a service have cannot be listed)
        [KeysOfAny<S>, Lists<N, S>] extends [keyof S, true]
        ? N
        : never
      : never
  : never;

type Providers<N extends Options["needs"]> = { readonly [K in keyof N]: Served<N[K]> };

type Identifier<Key> = Key extends Context.Key<infer I, unknown> ? I : never;
export type Needs<D extends Options> = Identifier<D["needs"][number]["service"]>;

/** An empty wake can retry any named answer. Its receivers must already be visible to inspection. */
export type MatchingNeeds<D extends Options> = [
  RetryServices<D["inputs"][keyof D["inputs"]]>,
] extends [Needs<D>]
  ? Providers<D["needs"]>
  : never;

/** The schemas, actions and service requirements of a program, before it has handlers. */
export type Declaration<Name extends string = string, Spec extends Options = Options> = {
  readonly name: Name;
  readonly provides?: ReadonlyArray<Offer>;
} & Readonly<Pick<Spec, Exclude<keyof Options, "provides">>>;

/** A public refusal, with only the reason and the path of the rejected item. */
export class InvalidProgram extends Schema.TaggedError<InvalidProgram>()("InvalidProgram", {
  reason: Schema.Literals([
    "declaration",
    "actions",
    "implementation",
    "handler",
    "args",
    "service",
  ]),
  path: Schema.Array(Schema.String),
}) {}

interface DescribedType {
  readonly type: string;
  readonly fields?: Readonly<Record<string, DescribedType>>;
}

interface DescribedOffer {
  readonly operation: string;
  readonly version: string;
  readonly input: DescribedType;
  readonly answer: DescribedType;
  readonly events: Readonly<Record<string, DescribedType>>;
  readonly minimum?: { readonly argument: string };
}

interface DescribedOperation {
  readonly role: string;
  readonly path: ReadonlyArray<string>;
  readonly operation: string;
  readonly version: string;
  readonly input: DescribedType;
  readonly answer: DescribedType;
  readonly events: Readonly<Record<string, DescribedType>>;
  readonly age?:
    | { readonly _tag: "argument"; readonly name: string }
    | { readonly _tag: "fixed"; readonly value: string };
}

/** Public names, types, actions and service requirements, with no author or host values. */
export interface Description {
  readonly name: string;
  readonly args: Readonly<Record<string, DescribedType>>;
  readonly inputs: Readonly<
    Record<string, DescribedType & { readonly actions: ReadonlyArray<string> }>
  >;
  readonly events: Readonly<Record<string, DescribedType & { readonly final?: true }>>;
  readonly outputs: Readonly<Record<string, DescribedType>>;
  readonly startup: { readonly actions: ReadonlyArray<string> };
  readonly needs: ReadonlyArray<
    DescribedOperation & { readonly optional?: Readonly<Record<string, DescribedOperation>> }
  >;
  /** Left out when the author listed none. */
  readonly provides?: ReadonlyArray<DescribedOffer>;
}

interface CheckedNeed extends Requirement {
  readonly original: Operation;
  /** The optional members as they were checked. */
  readonly members: Readonly<Record<string, Operation>>;
}

interface CheckedDeclaration {
  readonly declaration: Declaration;
  readonly description: Description;
  readonly needs: ReadonlyArray<CheckedNeed>;
}

export const invalid = (reason: InvalidProgram["reason"], ...path: ReadonlyArray<string>) =>
  new InvalidProgram({ reason, path });

export const own = (value: unknown, key: PropertyKey): unknown =>
  typeof value === "object" && value !== null
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;

const keys = (value: unknown) => {
  if (typeof value !== "object" || value === null) return undefined;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? Reflect.ownKeys(value) : undefined;
};

const fieldsOf = (value: unknown): Fields | undefined => {
  const names = keys(value);
  if (names === undefined) return undefined;

  const entries: Array<[string, Field]> = [];
  for (const name of names) {
    const field = own(value, name);
    if (typeof name !== "string" || !Schema.isSchema(field)) return undefined;
    // Erased entries have only the schema value. The declaration's type requires service-free codecs.
    entries.push([name, field as Field]);
  }
  return Object.freeze(Object.fromEntries(entries));
};

const actionsOf = Schema.decodeUnknownOption(Schema.Array(Schema.NonEmptyString));
const isName = Schema.is(Schema.NonEmptyString);

const isDuration = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isDeclaration(ast) && ast.run === Schema.Duration.ast.run;

const isInteger = (check: SchemaAST.Check<unknown>): boolean =>
  check.annotations?.representation?.id === "effect/schema/isInt" ||
  ("checks" in check && check.checks.some(isInteger));

const describeType = (ast: SchemaAST.AST): DescribedType => {
  const id = SchemaAST.resolveAt<unknown>("identifier")(ast) ?? ast.annotations?.identifier;
  const kind = isDuration(ast)
    ? "Duration"
    : SchemaAST.isNumber(ast) && ast.checks?.some(isInteger)
      ? "Int"
      : SchemaAST.isObjects(ast) && ast.indexSignatures.length === 0
        ? "Struct"
        : ast._tag;
  const type = isName(id) ? id : kind;

  return SchemaAST.isObjects(ast) && ast.indexSignatures.length === 0
    ? {
        type,
        fields: Object.fromEntries(
          ast.propertySignatures.flatMap(({ name, type }) =>
            typeof name === "string" ? [[name, describeType(type)]] : [],
          ),
        ),
      }
    : { type };
};

const describeFields = (fields: Fields): Readonly<Record<string, DescribedType>> =>
  Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, describeType(field.ast)]),
  );

/** Whether a name is one of the program's own arguments that takes a duration. */
const namesDuration = (args: Fields, name: unknown): name is string =>
  isName(name) && Object.hasOwn(args, name) && isDuration(args[name]!.ast);

const checkContract = (
  contract: unknown,
  args: Fields,
  path: ReadonlyArray<string>,
): Result.Result<Operation, InvalidProgram> => {
  const role = own(contract, "role");
  const route = own(contract, "path");
  const operation = own(contract, "operation");
  const version = own(contract, "version");
  const input = own(contract, "input");
  const answer = own(contract, "answer");
  const events = fieldsOf(own(contract, "events"));
  const segments = actionsOf(route);
  if (!isName(role)) return Result.fail(invalid("declaration", ...path, "role"));
  if (Option.isNone(segments)) return Result.fail(invalid("declaration", ...path, "path"));
  if (!isName(operation)) return Result.fail(invalid("declaration", ...path, "operation"));
  if (!isName(version)) return Result.fail(invalid("declaration", ...path, "version"));
  if (!Schema.isSchema(input)) return Result.fail(invalid("declaration", ...path, "input"));
  if (!Schema.isSchema(answer)) return Result.fail(invalid("declaration", ...path, "answer"));
  if (events === undefined) return Result.fail(invalid("declaration", ...path, "events"));

  const age = own(contract, "age");
  let source: Age | undefined;
  if (age !== undefined) {
    const tag = own(age, "_tag");
    if (tag === "argument") {
      const name = own(age, "name");
      if (!namesDuration(args, name)) {
        return Result.fail(invalid("declaration", ...path, "age", "name"));
      }
      source = Object.freeze({ _tag: "argument", name });
    } else if (tag === "fixed") {
      const value = own(age, "value");
      if (!Duration.isDuration(value))
        return Result.fail(invalid("declaration", ...path, "age", "value"));
      source = Object.freeze({ _tag: "fixed", value });
    } else {
      return Result.fail(invalid("declaration", ...path, "age"));
    }
  }

  return Result.succeed(
    Object.freeze({
      role,
      path: Object.freeze([...segments.value]),
      operation,
      version,
      input: input as Field,
      answer: answer as Field,
      events,
      ...(source === undefined ? {} : { age: source }),
    }),
  );
};

const checkNeed = (
  need: unknown,
  args: Fields,
  index: number,
): Result.Result<CheckedNeed, InvalidProgram> => {
  const path = ["needs", String(index)];
  const service = own(need, "service");
  if (!Context.isKey(service) || Context.isReference(service))
    return Result.fail(invalid("declaration", ...path, "service"));
  const original = own(need, "contract");
  const contract = checkContract(original, args, path);
  if (Result.isFailure(contract)) return Result.fail(contract.failure);

  const listed = own(need, "optional");
  const names = listed === undefined ? [] : keys(listed);
  if (names === undefined) return Result.fail(invalid("declaration", ...path, "optional"));
  const optional: Array<[string, Operation]> = [];
  const members: Array<[string, Operation]> = [];
  for (const name of names) {
    if (typeof name !== "string" || name === "contract" || name === "call")
      return Result.fail(invalid("declaration", ...path, "optional"));
    const member = own(listed, name);
    const checked = checkContract(member, args, [...path, "optional", name]);
    if (Result.isFailure(checked)) return Result.fail(checked.failure);
    // A program knows a member by its contract object, so the author's own one is kept.
    optional.push([name, member as Operation]);
    members.push([name, checked.success]);
  }
  return Result.succeed({
    service,
    original: original as Operation,
    contract: contract.success,
    members: Object.fromEntries(members),
    ...(optional.length && { optional: Object.freeze(Object.fromEntries(optional)) }),
  });
};

const checkOffer = (
  offer: unknown,
  args: Fields,
  index: number,
): Result.Result<Offer, InvalidProgram> => {
  const path = ["provides", String(index)];
  const operation = own(offer, "operation");
  const version = own(offer, "version");
  const input = own(offer, "input");
  const answer = own(offer, "answer");
  const events = fieldsOf(own(offer, "events"));
  if (!isName(operation)) return Result.fail(invalid("declaration", ...path, "operation"));
  if (!isName(version)) return Result.fail(invalid("declaration", ...path, "version"));
  if (!Schema.isSchema(input)) return Result.fail(invalid("declaration", ...path, "input"));
  if (!Schema.isSchema(answer)) return Result.fail(invalid("declaration", ...path, "answer"));
  if (events === undefined) return Result.fail(invalid("declaration", ...path, "events"));
  const minimum = own(offer, "minimum");
  const argument = own(minimum, "argument");
  if (minimum !== undefined && !namesDuration(args, argument))
    return Result.fail(invalid("declaration", ...path, "minimum", "argument"));
  return Result.succeed(
    Object.freeze({
      operation,
      version,
      input: input as Field,
      answer: answer as Field,
      events,
      ...(namesDuration(args, argument) && { minimum: Object.freeze({ argument }) }),
    }),
  );
};

const checkOffers = (
  value: unknown,
  args: Fields,
): Result.Result<ReadonlyArray<Offer> | undefined, InvalidProgram> => {
  if (value === undefined) return Result.succeed(undefined);
  if (!Array.isArray(value)) return Result.fail(invalid("declaration", "provides"));
  const offers: Array<Offer> = [];
  for (const [index, item] of value.entries()) {
    const checked = checkOffer(item, args, index);
    if (Result.isFailure(checked)) return Result.fail(checked.failure);
    const { operation, version } = checked.success;
    if (offers.some((o) => o.operation === operation && o.version === version))
      return Result.fail(invalid("declaration", "provides", String(index)));
    offers.push(checked.success);
  }
  return Result.succeed(Object.freeze(offers));
};

const describeOffer = ({
  operation,
  version,
  input,
  answer,
  events,
  minimum,
}: Offer): DescribedOffer => ({
  operation,
  version,
  input: describeType(input.ast),
  answer: describeType(answer.ast),
  events: describeFields(events),
  ...(minimum && { minimum }),
});

const describeOperation = ({
  role,
  path,
  operation,
  version,
  input,
  answer,
  events,
  age,
}: Operation): DescribedOperation => ({
  role,
  path,
  operation,
  version,
  input: describeType(input.ast),
  answer: describeType(answer.ast),
  events: describeFields(events),
  ...(age === undefined
    ? {}
    : {
        age: age._tag === "argument" ? age : { _tag: "fixed", value: Duration.format(age.value) },
      }),
});

const mapNames = ["args", "inputs", "events", "outputs"] as const;

export const hasDeclarationFields = (options: unknown): boolean =>
  options !== undefined &&
  (!Schema.isSchema(own(options, "args")) ||
    ["inputs", "events", "outputs", "startup", "needs", "provides"].some(
      (key) => typeof options === "object" && options !== null && Object.hasOwn(options, key),
    ));

const checkDeclaration = (
  name: string,
  options: unknown,
): Result.Result<CheckedDeclaration, InvalidProgram> => {
  if (!isName(name)) return Result.fail(invalid("declaration", "name"));

  const maps: Record<(typeof mapNames)[number], Fields> = {
    args: {},
    inputs: {},
    events: {},
    outputs: {},
  };
  for (const key of mapNames) {
    const fields = fieldsOf(own(options, key));
    if (fields === undefined) return Result.fail(invalid("declaration", key));
    maps[key] = fields;
  }

  const startupActions = actionsOf(own(own(options, "startup"), "actions"));
  if (Option.isNone(startupActions)) return Result.fail(invalid("actions", "startup", "actions"));
  const startup = Object.freeze({ actions: Object.freeze([...startupActions.value]) });

  const inputs: Array<[string, DescribedType & { readonly actions: ReadonlyArray<string> }]> = [];
  for (const [key, field] of Object.entries(maps.inputs)) {
    const actions = actionsOf(Schema.resolveAnnotations(field)?.actions);
    if (Option.isNone(actions)) return Result.fail(invalid("actions", "inputs", key, "actions"));
    inputs.push([key, { ...describeType(field.ast), actions: [...actions.value] }]);
  }

  const required = own(options, "needs");
  if (!Array.isArray(required)) return Result.fail(invalid("declaration", "needs"));
  const needs: Array<CheckedNeed> = [];
  const serviceKeys = new Set<string>();
  for (const [index, need] of required.entries()) {
    const checked = checkNeed(need, maps.args, index);
    if (Result.isFailure(checked)) return Result.fail(checked.failure);
    if (serviceKeys.has(checked.success.service.key)) {
      return Result.fail(invalid("declaration", "needs", String(index), "service"));
    }
    serviceKeys.add(checked.success.service.key);
    needs.push(checked.success);
  }
  const offers = checkOffers(own(options, "provides"), maps.args);
  if (Result.isFailure(offers)) return Result.fail(offers.failure);
  const provides = offers.success;

  return Result.succeed({
    declaration: Object.freeze({
      name,
      ...maps,
      startup,
      needs: Object.freeze(
        needs.map(({ service, contract, optional }) =>
          Object.freeze({ service, contract, ...(optional && { optional }) }),
        ),
      ),
      ...(provides && { provides }),
    }),
    description: {
      name,
      args: describeFields(maps.args),
      inputs: Object.fromEntries(inputs),
      events: Object.fromEntries(
        Object.entries(maps.events).map(([name, field]) => [
          name,
          {
            ...describeType(field.ast),
            ...(isFinal(field) ? { final: true as const } : {}),
          },
        ]),
      ),
      outputs: describeFields(maps.outputs),
      startup,
      needs: needs.map(({ contract, members, optional }) => ({
        ...describeOperation(contract),
        ...(optional && {
          optional: Object.fromEntries(
            Object.entries(members).map(([name, member]) => [name, describeOperation(member)]),
          ),
        }),
      })),
      ...(provides && { provides: provides.map(describeOffer) }),
    },
    needs,
  });
};

const declarations = new WeakMap<object, Result.Result<CheckedDeclaration, InvalidProgram>>();

export const declare = (name: string, options: unknown): object => {
  const checked = checkDeclaration(name, options);
  const declaration = Result.isSuccess(checked)
    ? checked.success.declaration
    : Object.freeze({ name });
  declarations.set(declaration, checked);
  return declaration;
};

export const checkedOf = (
  declaration: unknown,
): Result.Result<CheckedDeclaration, InvalidProgram> =>
  (typeof declaration === "object" && declaration !== null
    ? declarations.get(declaration)
    : undefined) ?? Result.fail(invalid("declaration"));

export const inspect = (declaration: Declaration): Result.Result<Description, InvalidProgram> =>
  Result.map(checkedOf(declaration), ({ description }) => structuredClone(description));

/** A class can supply its operation as a prototype method. Reading an accessor could run host code. */
const hasCall = (provider: unknown): boolean => {
  if (typeof provider !== "object" || provider === null) return false;
  for (let owner: object | null = provider; owner !== null; owner = Object.getPrototypeOf(owner)) {
    const property = Object.getOwnPropertyDescriptor(owner, "call");
    if (property !== undefined) return typeof property.value === "function";
  }
  return false;
};

export const matchesProvider = (provider: unknown, need: CheckedNeed): boolean => {
  const original = own(provider, "contract");
  if (!hasCall(provider)) return false;
  if (original === need.contract) return true;
  if (original !== need.original) return false;

  // An author may have kept the original objects. They must still describe the operation we checked.
  const { contract } = need;
  const route = own(original, "path");
  const events = own(original, "events");
  const eventKeys = keys(events);
  const age = own(original, "age");
  return (
    own(original, "role") === contract.role &&
    own(original, "operation") === contract.operation &&
    own(original, "version") === contract.version &&
    own(original, "input") === contract.input &&
    own(original, "answer") === contract.answer &&
    Array.isArray(route) &&
    route.length === contract.path.length &&
    contract.path.every((part, i) => own(route, i) === part) &&
    eventKeys?.length === Object.keys(contract.events).length &&
    Object.entries(contract.events).every(([key, field]) => own(events, key) === field) &&
    (contract.age === undefined
      ? age === undefined
      : own(age, "_tag") === contract.age._tag &&
        (contract.age._tag === "argument"
          ? own(age, "name") === contract.age.name
          : own(age, "value") === contract.age.value))
  );
};

export const isFinal = (field: Field) => Schema.resolveAnnotations(field)?.final === true;

/**
 * Whether a program answers once: it declares events, and every one of them ends it. Such a program has no other way to say that it is
 * over, so the run ends it when a step of it fails. This reads the declaration alone: there is nothing for an author to switch on.
 */
export const answersOnce = (declaration: Declaration | undefined) => {
  const events = Object.values(declaration?.events ?? {});
  return events.length > 0 && events.every(isFinal);
};

/** A checked script derives its maps from selected declarations at runtime. */
export const derive = (name: string, options: Options) =>
  Result.map(checkedOf(declare(name, options)), (checked) => checked.declaration);
