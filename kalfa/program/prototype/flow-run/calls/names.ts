// Run the full landing file against a test table of known top-level names.
import assert from "node:assert/strict";

import { compile, type TopNames } from "../compile.ts";
import { landArgs } from "../landing/programs.ts";
import { project, registry, source } from "./fixtures.ts";

const names: TopNames = {
  forge: "agent",
  scout: "agent",
  helper: "agent",
  ada: "person",
  other: "process",
};
const land = source("land-inline");
const call = "@tracker read --ticket $ticket as lookup";
const write = "write --by $builder as builder";
const compileLand = (text: string, supplied: Readonly<Record<string, string>> = landArgs) =>
  compile("land", text, registry, supplied, project, names);
let accepted = 0;
let refused = 0;
function accept(label: string, text: string, supplied?: Readonly<Record<string, string>>) {
  const result = compileLand(text, supplied);
  assert.deepEqual(result.diagnostics, [], label);
  accepted++;
  return result;
}
function reject(
  label: string,
  text: string,
  code: string,
  supplied?: Readonly<Record<string, string>>,
) {
  const result = compileLand(text, supplied);
  assert.ok(
    result.diagnostics.some((d) => d.code === code),
    label + ": " + JSON.stringify(result.diagnostics),
  );
  refused++;
}

accept("original", land);
accept("agent literal", land.replace(write, "write --by @forge as builder"));
accept(
  "local default to top agent",
  land.replace("--builder write.by", "--builder write.by = @forge"),
  { ticket: "7", reviewer: "@scout" },
);

const literal = (name: string) => land.replace(write, "write --by @" + name + " as builder");
reject("request as agent", literal("lookup"), "wrong-name-kind");
reject("step as agent", literal("builder"), "wrong-name-kind");
reject("project process as agent", literal("tracker"), "wrong-name-kind");
reject("another process as agent", literal("other"), "wrong-name-kind");
reject("person as agent", literal("ada"), "wrong-name-kind");
reject("caller passes person as agent", land, "wrong-name-kind", { ...landArgs, builder: "@ada" });
reject(
  "project use of person",
  land.replace("use @tracker", "use @tracker\nuse @ada"),
  "wrong-name-kind",
);
reject("unknown agent", literal("nobody"), "unknown-name");
reject("unknown caller agent", land, "unknown-name", { ...landArgs, builder: "@nobody" });
reject(
  "non-name agent literal",
  land.replace(write, "write --by forge as builder"),
  "name-required",
);
reject(
  "request as ticket",
  land.replace(call, call.replace("$ticket", "@lookup")),
  "wrong-name-kind",
);
reject(
  "top agent as ticket",
  land.replace(call, call.replace("$ticket", "@forge")),
  "wrong-name-kind",
);
reject(
  "unknown name as ticket",
  land.replace(call, call.replace("$ticket", "@nobody")),
  "unknown-name",
);
reject(
  "project use of agent",
  land.replace("use @tracker", "use @tracker\nuse @forge"),
  "wrong-name-kind",
);
reject(
  "missing project use",
  land.replace("use @tracker", "use @tracker\nuse @nobody"),
  "missing-name",
);
reject("project use shadowed", land.replaceAll("lookup", "tracker"), "name-taken");
reject(
  "request as receiver",
  land.replace(call, call.replace("@tracker", "@lookup")),
  "unknown-request",
);
reject("caller cannot see local alias", land, "unknown-name", { ...landArgs, builder: "@lookup" });
reject(
  "overridden bad default",
  land.replace("--builder write.by", "--builder write.by = @lookup"),
  "wrong-name-kind",
);

// The compiler already knows local names without any top-level table.
for (const text of [
  literal("lookup"),
  land.replace("--builder write.by", "--builder write.by = @lookup"),
  land.replace(call, call.replace("$ticket", "@lookup")),
]) {
  const result = compile("land", text, registry, landArgs, project);
  assert.ok(
    result.diagnostics.some(
      (d) => d.code === "wrong-name-kind" && d.message.endsWith("@lookup names a call."),
    ),
  );
  refused++;
}

const shadowed = land.replaceAll("lookup", "forge");
const forgeCall = call.replace("lookup", "forge");
const reversed = shadowed.replace(forgeCall, "%%").replace(write, forgeCall).replace("%%", write);
assert.ok(shadowed.indexOf(forgeCall) < shadowed.indexOf(write));
assert.ok(reversed.indexOf(write) < reversed.indexOf(forgeCall));
for (const text of [shadowed, reversed]) {
  const good = accept("caller value survives shadowing", text);
  assert.equal(good.data.steps.find((step) => step.name === "builder")?.args.by, "@forge");
  assert.deepEqual(
    good.data.calls.map((request) => request.name),
    ["forge"],
  );
  const local = text.replace(write, "write --by @forge as builder");
  // Changing the same-named top agent into a person cannot change the local name.
  const supplied = { ...landArgs, builder: "@helper" };
  const expected = [
    {
      code: "wrong-name-kind",
      level: "error",
      message: "write --by needs an agent. @forge names a call.",
    },
  ];
  for (const table of [names, { ...names, forge: "person" } as const]) {
    const result = compile("land", local, registry, supplied, project, table);
    assert.deepEqual(result.diagnostics, expected);
    refused++;
  }
  reject(
    "default cannot fall back even if overridden",
    text.replace("--builder write.by", "--builder write.by = @forge"),
    "wrong-name-kind",
  );
}

accept("request reply refills a cap", land.replace("per @reviewer: changes", "per @lookup: found"));
reject(
  "request has no invented event",
  land.replace("per @reviewer: changes", "per @lookup: changes"),
  "unknown-event",
);
reject(
  "request as send destination",
  land.replace("@builder.write", "@lookup.read"),
  "unknown-step",
);
reject(
  "request as question destination",
  land.replace("then -> ? -> @builder.fix", "then -> ? -> @lookup.read"),
  "unknown-step",
);
reject(
  "request as public input destination",
  land.replace("inputs fix builder.fix", "inputs fix builder.fix open lookup.read"),
  "unknown-step",
);
console.log("OK:", accepted, "accepted,", refused, "refused");
