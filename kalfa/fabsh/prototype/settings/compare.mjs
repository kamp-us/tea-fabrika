// Compare the archived reader's actual syntax with a small launch fixture.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { readFab } from "./reader.mjs";

const providerSource = readFileSync(new URL("./land.fab", import.meta.url), "utf8");
const literalSource = providerSource
  .replace("use @config\n", "")
  .replace("@config.reviewMaxAge", "5min");
const urgentSource = literalSource.replace("= 5min", "= 30sec");

function read(source, entry = "script") {
  const parsed = readFab(source, entry);
  assert.deepEqual(parsed.errors, [], source);
  return parsed.nodes;
}

function describe(source) {
  const nodes = read(source);
  const argument = nodes
    .find((node) => node.kind === "args")
    .items.find(({ key }) => key.value === "--reviewMaxAge");
  const builder = nodes.find((node) => node.kind === "start" && node.program.value === "build");
  assert.equal(
    builder.fields.find(({ key }) => key.value === "--reviewMaxAge").value.value,
    "$reviewMaxAge",
  );
  assert.equal(argument.type, null); // The trial infers the builder's Duration field.
  return {
    argument,
    builder,
    required: nodes.filter((node) => node.kind === "requires").map(({ actor }) => actor.value),
    nodes,
  };
}

const literal = describe(literalSource);
const provider = describe(providerSource);
const urgent = describe(urgentSource);
for (const choice of [literal, urgent]) {
  // The complete builder call is unchanged, including its local listener binding.
  assert.equal(choice.builder.program.value, provider.builder.program.value);
  const meanings = ({ fields, bindings, alias }) => ({
    fields: fields.map(({ key, value }) => [key.value, value.value]),
    bindings: bindings.map(({ key, value }) => [key.value, value.value]),
    alias: alias.value,
  });
  assert.deepEqual(meanings(choice.builder), meanings(provider.builder));
  assert.deepEqual(choice.required, ["@github"]);
  const names = (script) =>
    script.nodes
      .filter((node) => node.kind === "import")
      .map(({ room, name }) => [room, name.value]);
  assert.deepEqual(names(choice), names(provider));
}
assert.deepEqual(provider.required, ["@github", "@config"]);
assert.equal(provider.argument.fallback.operation.value, "@config.reviewMaxAge");
assert.equal(literal.argument.fallback.token.value, "5min");
assert.equal(urgent.argument.fallback.token.value, "30sec");

for (const entry of ["prompt", "exec", "script"]) {
  const [imported] = read("from . use land", entry);
  assert.equal(imported.kind, "import");
  assert.equal(imported.room, ".");
  assert.equal(imported.name.value, "land");
  assert.ok(readFab("use land", entry).errors.length);
  assert.ok(readFab("land --reviewMaxAge", entry).errors.length);
}
const base = "land --ticket 7 --builder @forge --reviewer @scout";
const [normal] = read(base + " as t7", "prompt");
const [explicit] = read(base + " --reviewMaxAge 30sec as t7", "exec");
const [typo] = read(base + " --reviewMaxAge 30sce as t7", "exec");
const startup = read(`from /packs/fabrika use config, listener
summon config as config
summon listener --repo kamp-us/tea-fabrika --min-watch-interval 60sec --catch-up-every 5min as github`);
assert.deepEqual(
  startup.filter((n) => n.kind === "summon").map((n) => n.step.alias.value),
  ["config", "github"],
);
const [land, fixed, local, supplied, sibling] = read(`from . use land
from /packs/fabrika use fixed_config
fixed_config --reviewMaxAge 30sec as urgent
land --ticket 8 --builder @forge --reviewer @scout with { config: @urgent } as t8
land --ticket 7 --builder @forge --reviewer @scout as t7`);
assert.equal(land.name.value, "land");
assert.equal(fixed.name.value, local.program.value);
assert.equal(supplied.bindings[0].value.value, `@${local.alias.value}`);
assert.deepEqual(sibling.bindings, []);
const inspectors = read(`from /bin use help, deps
from . use land
help --program land
deps --program land
help --process @t7`);
assert.deepEqual(
  inspectors.filter((n) => n.kind === "start").map((n) => n.fields[0].value.value),
  ["land", "land", "@t7"],
);

// Fixture only: the reader recognizes syntax, not actor contracts or duration values.
function duration(token) {
  const match = /^(\d+)(min|sec)$/.exec(token);
  assert.ok(match, "Invalid Duration");
  return Number(match[1]) * (match[2] === "min" ? 60 : 1);
}
const project = new Map([
  ["@github", true],
  ["@config", "5min"],
  [`@${local.alias.value}`, local.fields[0].value.value],
]);
const withoutConfig = new Map([["@github", true]]);
let reads = 0;
function launch(script, call, actors) {
  const selected = new Map(script.required.map((role) => [role, role]));
  for (const { key, value } of call.bindings) {
    assert.ok(selected.has(`@${key.value}`), "Unknown role");
    selected.set(`@${key.value}`, value.value);
  }
  for (const actor of selected.values()) assert.ok(actors.has(actor), "Missing required actor");
  const argument = call.fields.find(({ key }) => key.value === "--reviewMaxAge");
  if (argument) return duration(argument.value.value);
  const fallback = script.argument.fallback;
  if (fallback.kind === "literal") return duration(fallback.token.value);
  assert.equal(fallback.operation.value, "@config.reviewMaxAge");
  reads++;
  return duration(actors.get(selected.get("@config")));
}
assert.equal(launch(literal, normal, withoutConfig), 300);
assert.equal(launch(urgent, normal, withoutConfig), 30);
assert.equal(launch(literal, explicit, withoutConfig), 30);
assert.equal(reads, 0);
assert.throws(() => launch(provider, explicit, withoutConfig), /Missing required actor/);
assert.throws(() => launch(provider, normal, withoutConfig), /Missing required actor/);
assert.equal(launch(provider, explicit, project), 30);
assert.equal(reads, 0);
assert.equal(launch(provider, supplied, project), 30);
assert.equal(reads, 1);
assert.equal(launch(provider, sibling, project), 300);
assert.equal(reads, 2);
assert.throws(() => launch(literal, typo, withoutConfig), /Invalid Duration/);
assert.throws(() => launch(provider, typo, project), /Invalid Duration/);
assert.equal(reads, 2);
assert.throws(() => launch(literal, supplied, project), /Unknown role/);
console.log(
  "Passed: actual reader syntax, identical builder calls, and fixture launch comparisons.",
);
