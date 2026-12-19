import assert from "node:assert/strict";
import { test } from "node:test";

import { Effect, Layer, Schema } from "effect";

import { watchRequest } from "../declaration.ts";
import * as protocols from "./protocols.ts";
import { inspect } from "./read.mjs";

const needs = JSON.parse(JSON.stringify(inspect()));
const names = (key) => needs[key].map((n) => n.protocol).sort();

test("the inferred needs of onReady agree with the published manifest", () => {
  assert.deepEqual(needs.onReady, JSON.parse(JSON.stringify(watchRequest.manifest)));
});

test("a real Program.inputs step requires both branches before any message", () => {
  assert.deepEqual(names("program"), ["commits", "reviews"]);
  assert.deepEqual(names("helper"), ["commits"]);
  assert.deepEqual(names("local"), []);
});

test("one role and operation can require two distinct event schemas", () => {
  assert.deepEqual(names("both"), ["branches", "commits"]);
  for (const need of needs.both) {
    assert.equal(need.role, "changes");
    assert.equal(need.operation, "watch");
    assert.equal(need.continuing, true);
    assert.equal(need.input.schema.properties.request.type, "integer");
    assert.deepEqual(need.result.schema.required, [
      need.protocol === "commits" ? "commit" : "branch",
    ]);
  }
});

test("a broad service, dynamic key, widened type or missing catalog entry is unresolved", () => {
  for (const k of ["broadWatch", "broadReviews", "dynamic", "unknown", "absent"])
    assert.equal(needs[k], null);
  assert.deepEqual(needs.none, []);
});

test("supplying extra services lets an optional lookup send with an empty R", async () => {
  const { handlers } = await import("./handlers.ts");
  const seen = [];
  const live = (op) =>
    Layer.succeed(op.service)((p) =>
      Effect.sync(() => {
        seen.push([op.data.protocol, p.request]);
      }),
    );
  const services = Layer.merge(live(protocols.Commits), live(protocols.Reviews));
  const run = (eff) => Effect.runPromise(Effect.provide(eff, services));
  await run(handlers.program(false));
  await run(handlers.program(true));
  await run(handlers.local());
  assert.deepEqual(seen, [
    ["commits", 41],
    ["reviews", 41],
  ]);
  assert.deepEqual(needs.optional, []);
  await Effect.runPromise(handlers.optional());
  assert.equal(seen.length, 2);
  await run(handlers.optional());
  assert.deepEqual(seen[2], ["commits", 42]);
});

test("custom schema annotations and arbitrary checks need deliberate encoding", () => {
  const input = Schema.String.annotate({ actorUse: "changes" });
  assert.equal(Schema.resolveAnnotations(input).actorUse, "changes");
  assert.deepEqual(Schema.toJsonSchemaDocument(input), Schema.toJsonSchemaDocument(Schema.String));
  const filtered = Schema.String.check(Schema.isPattern(/a/i));
  assert.equal(Schema.is(filtered)("zzz"), false);
  assert.deepEqual(
    Schema.toJsonSchemaDocument(filtered),
    Schema.toJsonSchemaDocument(Schema.String),
  );
});
