import { Effect, Option, type Redacted, Schema } from "effect";
import type { GraphQL } from "effect/graphql";
import * as GitHub from "../GitHub.ts";
import * as wire from "./wire.ts";

export type Operation = GraphQL.Operation<"query" | "mutation", string, Schema.Top, Schema.Top, never>;

const namePattern = /^[_A-Za-z][_0-9A-Za-z]*$/u;
const readEnvelope = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.JsonObject));
const readErrors = (input: unknown) => Schema.decodeUnknownOption(GitHub.GraphQLErrors.fields.errors)(input);
const readData = Schema.decodeUnknownOption(Schema.JsonObject);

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
  const errors = hasErrors ? readErrors(fields.errors) : Option.none();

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
        ...(said.documentation_url === undefined ? {} : { documentationUrl: said.documentation_url }),
        ...(said.errors === undefined ? {} : { errors: said.errors }),
      }),
    });
  }

  const data = fields !== undefined && Object.hasOwn(fields, "data") ? readData(fields.data) : Option.none();
  if (hasErrors || Option.isNone(data)) {
    return yield* refuse(name, "answer", "invalid GraphQL response envelope");
  }
  return yield* Schema.decodeUnknownEffect(op.result)(data.value).pipe(
    Effect.mapError((cause) => refuse(name, "answer", "the GraphQL result did not decode", cause)),
  );
});

export const run = Effect.fn("github.call")(function* (
  op: GraphQL.Any,
  input: unknown,
  options?: { readonly token?: Redacted.Redacted<string> },
) {
  const { name, kind } = op;
  if (!namePattern.test(name)) {
    return yield* refuse("graphql", "input", "the GraphQL operation name is not valid");
  }
  if (kind === "subscription" || op.middlewares.length > 0) {
    return yield* refuse(name, "input", "only GraphQL queries and mutations without middleware can be called");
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

  const tree = yield* Schema.encodeUnknownEffect(op.variables, { onExcessProperty: "error" })(input).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(wire.TreeRecord)),
    Effect.mapError((cause) => refuse(name, "input", "the GraphQL variables did not encode to an object", cause)),
  );
  const variables = yield* Effect.fromResult(wire.pruneObject(tree)).pipe(
    Effect.mapError((message) => refuse(name, "input", message)),
  );
  const reply = yield* sendGraphQL({
    name,
    kind,
    body: { query: op.document, operationName: name, variables },
    auth: options?.token === undefined ? GitHub.Auth.Login() : GitHub.Auth.Token({ token: options.token }),
  });
  return yield* read(op, reply);
});
