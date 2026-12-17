import { Schema } from "effect";
import { GraphQL } from "effect/graphql";

/** The checked query used by the wire and fake laws. */
export const ReadNode = GraphQL.query("ReadNode", {
  document: "query ReadNode($id: ID!) { node(id: $id) { id } }",
  variables: { id: Schema.String },
  result: Schema.Struct({
    node: Schema.NullOr(Schema.Struct({ id: Schema.FiniteFromString })),
  }),
});

/** A checked mutation document for mock-only calls. */
export const AddStar = GraphQL.mutation("AddStar", {
  document:
    "mutation AddStar($id: ID!) { addStar(input: { starrableId: $id }) { clientMutationId } }",
  variables: { id: Schema.String },
  result: Schema.Struct({
    addStar: Schema.NullOr(Schema.Struct({ clientMutationId: Schema.NullOr(Schema.String) })),
  }),
});

/** Test-only lease shape. The SDL itself does not require a non-null `beforeOid`. */
export const UpdateHostCommitRef = GraphQL.mutation("UpdateHostCommitRef", {
  document:
    "mutation UpdateHostCommitRef($input: UpdateRefsInput!) { updateRefs(input: $input) { __typename } }",
  variables: {
    input: Schema.Struct({
      repositoryId: Schema.String,
      refUpdates: Schema.Tuple([
        Schema.Struct({
          name: Schema.String,
          beforeOid: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)),
          afterOid: Schema.String,
          force: Schema.Literal(false),
        }),
      ]),
    }),
  },
  result: Schema.Struct({
    updateRefs: Schema.Struct({ __typename: Schema.Literal("UpdateRefsPayload") }),
  }),
});
