import { expectTypeOf, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, Effect, Redacted, Schema, SchemaGetter } from "effect";
import { GraphQL, GraphQLMiddleware } from "effect/graphql";

import { ListCheckRuns } from "./GitHub.test-support.ts";
import { AddStar, ReadNode } from "./GitHubGraphQL.test-support.ts";

class Encode extends Context.Service<Encode, { readonly encode: (text: string) => string }>()(
  "test/Encode",
) {}
class Decode extends Context.Service<Decode, { readonly decode: (text: string) => string }>()(
  "test/Decode",
) {}
class Middleware extends GraphQLMiddleware.Service<Middleware>()("test/Middleware") {}

const checkTypes = () => {
  const codec = Schema.String.pipe(
    Schema.decodeTo(Schema.String, {
      encode: SchemaGetter.transformEffect((value: string) =>
        Encode.useSync((service) => service.encode(value)),
      ),
      decode: SchemaGetter.transformEffect((value: string) =>
        Decode.useSync((service) => service.decode(value)),
      ),
    }),
  );
  const query = GraphQL.query("Typed", {
    document: "query Typed($id: ID!) { node(id: $id) { id } }",
    variables: { id: codec },
    result: Schema.Struct({ id: codec }),
  });
  const subscription = GraphQL.subscription("No", {
    document: "subscription No { node }",
    result: Schema.Unknown,
  });
  type Failure = GitHub.GitHubError | GitHub.RateLimited;

  expectTypeOf(GitHub.call(query, { id: "node" })).toEqualTypeOf<
    Effect.Effect<{ readonly id: string }, Failure, GitHub.GitHub | Encode | Decode>
  >();
  expectTypeOf(
    GitHub.call(AddStar, { id: "node" }, { token: Redacted.make("mock") }),
  ).toEqualTypeOf<Effect.Effect<GraphQL.Result<typeof AddStar>, Failure, GitHub.GitHub>>();
  expectTypeOf<GitHub.Request["route"]>().toEqualTypeOf<GitHub.RouteName>();
  type Service = GitHub.GitHub["Service"];
  // Widened in 1958 to the device flow's sender, optional so a hand-built REST service still compiles. Plant: make it required,
  // and the Pick line fails.
  expectTypeOf<keyof Service>().toEqualTypeOf<"send" | "poll" | "sendGraphQL" | "sendDeviceFlow">();
  expectTypeOf<Pick<Service, "send" | "poll">>().toExtend<Service>();
  expectTypeOf<ReturnType<NonNullable<Service["sendGraphQL"]>>>().toEqualTypeOf<
    Effect.Effect<GitHub.Reply, Failure>
  >();
  expectTypeOf<Parameters<NonNullable<Service["sendDeviceFlow"]>>>().toEqualTypeOf<
    [GitHub.DeviceFlowRequest]
  >();
  expectTypeOf<ReturnType<NonNullable<Service["sendDeviceFlow"]>>>().toEqualTypeOf<
    Effect.Effect<GitHub.Reply, Failure>
  >();
  expectTypeOf(
    GitHub.call(ListCheckRuns, {
      params: { owner: "o", repo: "r", ref: "head" },
      query: { per_page: 1 },
    }),
  ).toEqualTypeOf<Effect.Effect<GitHub.Success<typeof ListCheckRuns>, Failure, GitHub.GitHub>>();

  // @ts-expect-error Variables take their Schema's input type.
  const wrong = GitHub.call(ReadNode, { id: 1 });
  // @ts-expect-error Subscriptions cannot be called.
  const stream = GitHub.call(subscription, {});
  // @ts-expect-error Attached middleware cannot be called.
  const withMiddleware = GitHub.call(ReadNode.middleware(Middleware), { id: "node" });
  // @ts-expect-error GraphQL operations are not REST pages.
  const pages = GitHub.pages(ReadNode, { id: "node" });
  expectTypeOf([wrong, stream, withMiddleware, pages]).toBeArray();
};

it("GQ1 type: native operations infer both Schema directions without widening REST", () => {
  expectTypeOf(checkTypes).toBeFunction();
});

it("GQ8 type: the public entry exports the native Effect namespace", () => {
  const operation = GitHub.GraphQL.query("Viewer", {
    document: "query Viewer { viewer { login } }",
    result: Schema.Unknown,
  });
  expectTypeOf(GitHub.GraphQL).toEqualTypeOf<typeof GraphQL>();
  expectTypeOf(operation).toExtend<GraphQL.Any>();
});

it("GQ5 type: a fake sees the wire JSON sent by a matched call, not the fixture declaration's encoded type", () => {
  GitHubTest.answer(ReadNode, (variables) => {
    expectTypeOf(variables).toEqualTypeOf<Schema.JsonObject>();
    return { data: { node: null } };
  });
});
