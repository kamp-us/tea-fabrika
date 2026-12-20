// Compile two versions in a disposable folder. Only Review.ts changes between A and B.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "kalfa-fragment-"));
const compiler = resolve("node_modules/.bin/relay-compiler");
const read = (name) => readFileSync(name, "utf8");
const save = (name, value) => writeFileSync(join(dir, name), value);
mkdirSync(join(dir, "src"));
for (const name of ["src/Land.ts", "relay.config.json", "schema.graphql"]) save(name, read(name));
const review = read("src/Review.ts");
const compile = () => spawnSync(compiler, [], { cwd: dir, encoding: "utf8" });
const build = () => {
  const call = compile();
  assert.equal(call.status, 0, call.stdout + call.stderr);
  const parent = read(join(dir, "src/__generated__/LandQuery.graphql.ts"));
  const child = read(join(dir, "src/__generated__/Review_ticket.graphql.ts"));
  const parentType = parent.match(/export type LandQuery\$data = [\s\S]*?\n};/)[0];
  const wire = JSON.parse(parent.match(/"text": (".*")/)[1]);
  return { parentType, wire, child };
};
save("src/Review.ts", review.replace(/\bdecision\b/, ""));
const a = build();
save("src/Review.ts", review);
const b = build();
assert.equal(a.parentType, b.parentType);
assert.doesNotMatch(a.child, /readonly decision:/);
assert.match(b.child, /readonly decision:/);
assert.doesNotMatch(a.wire, /\bdecision\b/);
assert.match(b.wire, /\bdecision\b/);
console.log(
  "Adding decision only to Review changed the request and child type. The parent type stayed identical.",
);
save("schema.graphql", read("schema.graphql").replace(/decision:\s*String!/, ""));
const refusal = compile();
assert.notEqual(refusal.status, 0);
assert.match(refusal.stdout + refusal.stderr, /decision/);
console.log("Relay refused the changed child against a schema missing decision.");
