// GC1: the closing read's two GraphQL documents against GitHub's pinned schema, the one `@kalfa/github` keeps and checks. The schema file is
// found through `@kalfa/github`'s own manifest, so no path climbs out of this package and `@kalfa/github` exports nothing new for it.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { Schema } from "effect";
import { buildSchema, getOperationAST, getVariableValues, Kind, parse, validate } from "graphql";
import { expect, it } from "vitest";

import { ClosingIssues, ClosingIssuesAfter } from "./Closing.ts";

const sdl = () =>
  readFileSync(
    join(
      dirname(createRequire(import.meta.url).resolve("@kalfa/github/package.json")),
      "fixtures/github.schema.graphql",
    ),
    "utf8",
  );

// Plant: `$first` declared `String!`; `nameWithOwner` asked on `Issue` in place of its `repository`; a misspelt field.
it("GC1 scenario: both closing documents validate against GitHub's pinned schema, each is one operation of its own name and kind, and the variables each declaration encodes coerce", () => {
  // scenario: one fixed schema and two fixed documents; no generated input says what GitHub's schema allows.
  const schema = buildSchema(sdl());
  const samples = [
    [ClosingIssues, { ids: ["PR_kwDOA", "PR_kwDOB"], first: 25 }],
    [ClosingIssuesAfter, { id: "PR_kwDOA", after: "Y3Vyc29yOjI1", first: 100 }],
  ] as const;

  for (const [operation, variables] of samples) {
    const document = parse(operation.document);
    expect(
      validate(schema, document).map(({ message }) => message),
      operation.name,
    ).toEqual([]);
    expect(
      document.definitions.flatMap((definition) =>
        definition.kind === Kind.OPERATION_DEFINITION
          ? [{ name: definition.name?.value, kind: definition.operation }]
          : [],
      ),
      operation.name,
    ).toEqual([{ name: operation.name, kind: "query" }]);
    expect(operation.kind).toBe("query");

    const encoded = Schema.encodeUnknownSync(operation.variables)(variables);
    const definitions = getOperationAST(document, operation.name)?.variableDefinitions ?? [];
    expect(getVariableValues(schema, definitions, encoded), operation.name).toStrictEqual({
      coerced: encoded,
    });
  }
});
