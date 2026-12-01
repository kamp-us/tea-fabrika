import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { GraphQL } from "effect/graphql";
import { buildSchema, Kind, parse, validate } from "graphql";
import { expect, it } from "vitest";
import * as declarations from "./GitHubGraphQL.test-support.ts";

it("GQ7 vector: every checked declaration matches GitHub's pinned SDL and its own operation name and kind", () => {
  const operations = Object.values(declarations).filter(GraphQL.isOperation);
  expect(operations.length).toBeGreaterThan(0);

  const sdl = readFileSync(new URL("../fixtures/github.schema.graphql", import.meta.url), "utf8");
  expect(createHash("sha256").update(sdl).digest("hex")).toBe(
    "c0ea8ff1984019b145376bba47619f1cea236a9f669ca993107a7310a5e796cc",
  );
  const schema = buildSchema(sdl);

  for (const operation of operations) {
    const document = parse(operation.document);
    expect(
      validate(schema, document).map(({ message }) => message),
      operation.name,
    ).toEqual([]);
    const executable = document.definitions.flatMap((definition) =>
      definition.kind === Kind.OPERATION_DEFINITION
        ? [{ name: definition.name?.value, kind: definition.operation }]
        : [],
    );
    expect(executable).toEqual([{ name: operation.name, kind: operation.kind }]);
  }
});
