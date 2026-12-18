// Every run checks the whole landing file. Only the two step lines change places.
import assert from "node:assert/strict";

import { compile } from "../compile.ts";
import { F, type Field } from "../declare.ts";
import { landArgs } from "../landing/programs.ts";
import { project, registry, source } from "./fixtures.ts";

const broad = { kind: "ticket or PR" };
const ticket = { kind: "ticket", parent: broad };
const pull = { kind: "PR", parent: broad };
const types = [ticket, broad, pull, F.agent];
const original = source("land");
const read = "read_ticket --ticket $ticket as request";
const push = "push --ticket $ticket as publisher";
const reversed = original.replace(read, "%%").replace(push, read).replace("%%", push);
assert.ok(
  original.indexOf(read) < original.indexOf(push) &&
    reversed.indexOf(push) < reversed.indexOf(read),
);

function example(input: Field, publisher: Field, text: string) {
  const contracts = { tracker: { read: { ...project.tracker!.read!, fields: { ticket: input } } } };
  const child = compile("read_ticket", source("read_ticket"), registry, { ticket: "7" }, contracts);
  assert.deepEqual(child.diagnostics, []);
  const programs = {
    ...registry,
    read_ticket: child.visible,
    push: { ...registry.push!, args: { ticket: publisher } },
  };
  const check = (spelling: string) =>
    compile("land", text.replace(" read_ticket.ticket", spelling), programs, landArgs, contracts);
  const result = check("");
  // Independent comparison. Try each old explicit spelling with the very same file.
  const valid = new Set(
    [check(" read_ticket.ticket"), check(" push.ticket")]
      .filter((c) => !c.visible.invalid)
      .map((c) => c.visible.args.ticket),
  );
  if (valid.size === 1) {
    assert.deepEqual(result.diagnostics, []);
    assert.ok(valid.has(result.visible.args.ticket));
  } else {
    assert.equal(valid.size, 0);
    assert.deepEqual(
      result.diagnostics.map((d) => d.code),
      ["arg-inference-conflict"],
    );
    assert.equal(result.visible.args.ticket, undefined);
  }
  return result;
}

let accepted = 0;
let rejected = 0;
for (const input of types)
  for (const publisher of types) {
    const a = example(input, publisher, original);
    const b = example(input, publisher, reversed);
    assert.deepEqual(a.visible, b.visible);
    assert.deepEqual(a.diagnostics, b.diagnostics);
    assert.equal(a.visible.args.ticket, b.visible.args.ticket);
    const got = a.visible.args.ticket;
    // This little domain lets us check the expected answer without calling the checker.
    const expected =
      input === publisher
        ? input
        : input === broad && publisher !== F.agent
          ? publisher
          : publisher === broad && input !== F.agent
            ? input
            : undefined;
    assert.equal(got, expected);
    if (got) accepted += 2;
    else rejected += 2;
    console.log(input.kind, "+", publisher.kind, "=>", got?.kind ?? "refused", "in both orders");
  }
console.log(
  "OK:",
  accepted,
  "accepted,",
  rejected,
  "refused, all agree with the explicit spellings in either order",
);

// A stricter public promise is the one fact that cannot be inferred from wider uses.
const wideProject = { tracker: { read: { ...project.tracker!.read!, fields: { ticket: broad } } } };
const pin = compile(
  "read_ticket",
  "from /packs/fabrika use build\n" +
    source("read_ticket").replace("args --ticket", "args --ticket build.ticket"),
  { ...registry, build: { ...registry.build!, args: { ticket } } },
  { ticket: "7" },
  wideProject,
);
const automatic = compile(
  "read_ticket",
  source("read_ticket"),
  registry,
  { ticket: "7" },
  wideProject,
);
assert.deepEqual(pin.diagnostics, []);
assert.deepEqual(automatic.diagnostics, []);
assert.equal(pin.visible.args.ticket, ticket);
assert.equal(automatic.visible.args.ticket, broad);
console.log(
  "A wider destination accepts both cases. An explicit argument can still promise ticket only.",
);
