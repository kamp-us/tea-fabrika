import { Array as Arr, Effect, Option, Predicate, type Redacted, Schema, SchemaAST } from "effect";
import type { GraphQL } from "effect/graphql";

import * as GitHub from "../GitHub.ts";
import { inCallSpan } from "./span.ts";
import * as wire from "./wire.ts";

export type Operation = GraphQL.Operation<
  "query" | "mutation",
  string,
  Schema.Top,
  Schema.Top,
  never
>;

const namePattern = /^[_A-Za-z][_0-9A-Za-z]*$/u;
const readEnvelope = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.JsonObject));
const readErrors = (fields: Schema.JsonObject | undefined) =>
  fields !== undefined && Object.hasOwn(fields, "errors")
    ? Schema.decodeUnknownOption(GitHub.GraphQLErrors.fields.errors)(fields.errors)
    : Option.none();

// Login must not replay an answer that the GraphQL decoder will report as an execution error.
export const hasGraphQLErrors = (reply: GitHub.Reply): boolean =>
  reply.status >= 400 &&
  reply.status < 500 &&
  Option.isSome(readErrors(Option.getOrUndefined(readEnvelope(reply.body))));
const readData = Schema.decodeUnknownOption(Schema.JsonObject);

// Record decoding can turn a Date or a Map into an empty record. Guard the original tree before that projection.
const holdsPlainObjects = (value: unknown, ancestors = new WeakSet<object>()): boolean => {
  if (!Predicate.isObjectOrArray(value)) return true;
  if (ancestors.has(value)) return false;

  if (!Array.isArray(value)) {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== null && prototype !== Object.prototype) return false;
  }

  ancestors.add(value);
  const plain = Reflect.ownKeys(value).every((key) => {
    const field = Object.getOwnPropertyDescriptor(value, key);
    return (
      field?.enumerable !== true ||
      (Predicate.isString(key) &&
        Object.hasOwn(field, "value") &&
        holdsPlainObjects(field.value, ancestors))
    );
  });
  ancestors.delete(value);
  return plain;
};

// Effect's empty Struct parser is permissive even with onExcessProperty. Close that node in the
// encoding parser itself, so arrays, unions and codec links use the same branches and transformations.
const emptyObject = Schema.makeFilter(
  (value: unknown) => Predicate.isObject(value) && Reflect.ownKeys(value).length === 0,
  { expected: "an empty object" },
);
const encodingParsers = new WeakMap<SchemaAST.AST, SchemaAST.AST>();
const closeEmptyObjects = (ast: SchemaAST.AST): SchemaAST.AST => {
  const cached = encodingParsers.get(ast);
  if (cached !== undefined) return cached;

  const { annotations, checks, context } = ast;
  const encoding =
    ast.encoding === undefined
      ? undefined
      : Arr.map(ast.encoding, (link) => {
          const to = closeEmptyObjects(link.to);
          return to === link.to ? link : new SchemaAST.Link(to, link.transformation);
        });
  let closed: SchemaAST.AST;
  if (SchemaAST.isObjects(ast)) {
    const empty = ast.propertySignatures.length === 0 && ast.indexSignatures.length === 0;
    closed = new SchemaAST.Objects(
      ast.propertySignatures.map(
        ({ name, type }) => new SchemaAST.PropertySignature(name, closeEmptyObjects(type)),
      ),
      ast.indexSignatures.map(
        ({ parameter, type }) => new SchemaAST.IndexSignature(parameter, closeEmptyObjects(type)),
      ),
      annotations,
      empty ? [emptyObject, ...(checks ?? [])] : checks,
      encoding,
      context,
      ast.encodingChecks,
    );
  } else if (SchemaAST.isArrays(ast)) {
    closed = new SchemaAST.Arrays(
      ast.isMutable,
      ast.elements.map(closeEmptyObjects),
      ast.rest.map(closeEmptyObjects),
      annotations,
      checks,
      encoding,
      context,
      ast.encodingChecks,
    );
  } else if (SchemaAST.isUnion(ast)) {
    closed = new SchemaAST.Union(
      ast.types.map(closeEmptyObjects),
      ast.options,
      annotations,
      checks,
      encoding,
      context,
      ast.encodingChecks,
    );
  } else if (SchemaAST.isSuspend(ast)) {
    closed = new SchemaAST.Suspend(
      () => closeEmptyObjects(ast.thunk()),
      annotations,
      checks,
      encoding,
      context,
    );
  } else if (SchemaAST.isDeclaration(ast)) {
    closed = new SchemaAST.Declaration(
      ast.typeParameters.map(closeEmptyObjects),
      ast.run,
      annotations,
      checks,
      encoding,
      context,
      ast.encodingChecks,
      ast.encodingRun,
    );
  } else if (encoding?.some((link, index) => link !== ast.encoding?.[index])) {
    // Preserve Effect's AST prototype when only the scalar node's codec links change.
    closed = Object.assign({}, ast, { encoding });
    Object.setPrototypeOf(closed, Object.getPrototypeOf(ast));
  } else {
    closed = ast;
  }
  encodingParsers.set(ast, closed);
  return closed;
};

const refuse = (operation: string, side: "input" | "answer", message: string, cause?: unknown) =>
  new GitHub.GitHubError({ operation, reason: new GitHub.Undecodable({ side, message, cause }) });

const read = Effect.fnUntraced(function* (op: GraphQL.Any, reply: GitHub.Reply) {
  const { name } = op;
  const { status } = reply;
  yield* Effect.annotateCurrentSpan({ "http.response.status_code": status });

  if (status >= 500 && status < 600) {
    return yield* new GitHub.GitHubError({
      operation: name,
      reason: new GitHub.ServerError({ status, mayHaveApplied: op.kind === "mutation" }),
    });
  }

  const success = status >= 200 && status < 300;
  const clientError = status >= 400 && status < 500;

  if (!success && !clientError) {
    return yield* refuse(name, "answer", "unexpected GraphQL HTTP status");
  }

  const envelope = readEnvelope(reply.body);
  const fields = Option.getOrUndefined(envelope);
  const hasErrors = fields !== undefined && Object.hasOwn(fields, "errors");
  const errors = readErrors(fields);

  if (Option.isSome(errors)) {
    return yield* new GitHub.GitHubError({
      operation: name,
      reason: new GitHub.GraphQLErrors({ errors: errors.value }),
    });
  }

  if (clientError) {
    const said = wire.errorBody(reply.body);
    return yield* new GitHub.GitHubError({
      operation: name,
      reason: new GitHub.ClientError({
        status,
        ...(said.message === undefined ? {} : { message: said.message }),
        ...(said.documentation_url === undefined
          ? {}
          : { documentationUrl: said.documentation_url }),
        ...(said.errors === undefined ? {} : { errors: said.errors }),
      }),
    });
  }

  const data =
    fields !== undefined && Object.hasOwn(fields, "data") ? readData(fields.data) : Option.none();
  if (hasErrors || Option.isNone(data)) {
    return yield* refuse(name, "answer", "invalid GraphQL response envelope");
  }
  return yield* Schema.decodeUnknownEffect(op.result)(data.value).pipe(
    Effect.mapError((cause) => refuse(name, "answer", "the GraphQL result did not decode", cause)),
  );
});

const work = Effect.fnUntraced(function* (
  op: GraphQL.Any,
  input: unknown,
  options?: { readonly token?: Redacted.Redacted<string> },
) {
  const { name, kind } = op;
  if (!namePattern.test(name)) {
    return yield* refuse("graphql", "input", "the GraphQL operation name is not valid");
  }
  if (kind === "subscription" || op.middlewares.length > 0) {
    return yield* refuse(
      name,
      "input",
      "only GraphQL queries and mutations without middleware can be called",
    );
  }
  yield* Effect.annotateCurrentSpan({
    "graphql.operation.name": name,
    "graphql.operation.type": kind,
    "http.request.method": "POST",
  });

  const { sendGraphQL } = yield* GitHub.GitHub;
  if (sendGraphQL === undefined) {
    return yield* refuse(name, "input", "the GitHub service does not support GraphQL");
  }

  const badVariables = (cause?: unknown) =>
    refuse(name, "input", "the GraphQL variables did not encode to a JSON object", cause);
  const encoding = Schema.make<Schema.Decoder<unknown, unknown>>(
    closeEmptyObjects(SchemaAST.flip(op.variables.ast)),
  );
  const encoded = yield* Schema.decodeUnknownEffect(encoding, { onExcessProperty: "error" })(
    input,
  ).pipe(Effect.mapError(badVariables));
  if (!holdsPlainObjects(encoded)) return yield* badVariables();

  const tree = yield* Schema.decodeUnknownEffect(wire.TreeRecord)(encoded).pipe(
    Effect.mapError(badVariables),
  );
  const variables = yield* Effect.fromResult(wire.pruneObject(tree)).pipe(
    Effect.mapError((message) => refuse(name, "input", message)),
  );
  const reply = yield* sendGraphQL({
    name,
    kind,
    body: { query: op.document, operationName: name, variables },
    auth:
      options?.token === undefined
        ? GitHub.Auth.Login()
        : GitHub.Auth.Token({ token: options.token }),
  });
  return yield* read(op, reply);
});

/** Calls a native GraphQL operation in the shared `github.call` span, which keeps no value or failure cause. */
export const run = (
  op: GraphQL.Any,
  input: unknown,
  options?: { readonly token?: Redacted.Redacted<string> },
) => inCallSpan(work(op, input, options));
