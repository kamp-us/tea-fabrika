import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { Option, Schema } from "effect";
import { GraphQL } from "effect/graphql";
import { buildSchema, getOperationAST, getVariableValues, Kind, parse, validate } from "graphql";
import { expect, it } from "vitest";

import * as declarations from "./GitHubGraphQL.test-support.ts";

const readSdl = () =>
  readFileSync(new URL("../fixtures/github.schema.graphql", import.meta.url), "utf8");

it("GQ7 vector: every checked declaration matches GitHub's pinned SDL and its own operation name and kind", () => {
  const operations = Object.values(declarations).filter(GraphQL.isOperation);
  expect(operations.length).toBeGreaterThan(0);

  const sdl = readSdl();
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

it("#2824 vector: updateRefs keeps the expected OID and absence sentinel distinct from null or omission", () => {
  const { UpdateHostCommitRef } = declarations;
  const schema = buildSchema(readSdl());
  const document = getOperationAST(parse(UpdateHostCommitRef.document), UpdateHostCommitRef.name);
  const coerce = (variables: Record<string, unknown>) =>
    getVariableValues(schema, document?.variableDefinitions ?? [], variables);
  const encode = Schema.encodeUnknownOption(UpdateHostCommitRef.variables);
  const ref = {
    name: "refs/heads/topic/ç+!",
    afterOid: "b".repeat(40),
    force: false,
  };
  const variables = (update: unknown) => ({
    input: {
      repositoryId: "R_test",
      refUpdates: [update],
    },
  });

  for (const [mode, beforeOid] of [
    ["OnBranch", "a".repeat(40)],
    ["NewBranch", "0".repeat(40)],
  ]) {
    const input = variables({ ...ref, beforeOid });
    expect(encode(input), mode).toEqual(Option.some(input));
    expect(coerce(input), mode).toStrictEqual({ coerced: input });
  }

  // Coercion against a built SDL does not run a resolver or implement the GitObjectID scalar.
  for (const input of [variables({ ...ref, beforeOid: null }), variables(ref)]) {
    expect(coerce(input)).toStrictEqual({ coerced: input });
    expect(encode(input)).toEqual(Option.none());
  }
  for (const beforeOid of [7, "", "g".repeat(40), "a".repeat(39)]) {
    expect(encode(variables({ ...ref, beforeOid })), JSON.stringify(beforeOid)).toEqual(
      Option.none(),
    );
  }
});
