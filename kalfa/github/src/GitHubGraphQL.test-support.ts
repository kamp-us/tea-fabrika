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
  document: "mutation AddStar($id: ID!) { addStar(input: { starrableId: $id }) { clientMutationId } }",
  variables: { id: Schema.String },
  result: Schema.Struct({
    addStar: Schema.NullOr(Schema.Struct({ clientMutationId: Schema.NullOr(Schema.String) })),
  }),
});
