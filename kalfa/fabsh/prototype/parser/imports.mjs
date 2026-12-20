// No lookup or execution. Exercise the same draft reader as the three entry points.
import assert from "node:assert/strict";

import { readFab } from "./reader.mjs";

const entries = ["prompt", "exec", "script"];
function accept(source, entry) {
  const { nodes, errors } = readFab(source, entry);
  assert.deepEqual(errors, [], entry + " should accept " + source);
  return nodes;
}
function refuse(source, entry) {
  const { nodes, errors } = readFab(source, entry);
  assert.deepEqual(nodes, [], entry + " cannot act on " + source);
  assert.equal(errors.length, 1, entry + " should report one error for " + source);
  return errors[0];
}

for (const entry of entries) {
  for (const source of [
    "use land",
    "use github",
    "  use land, try_once",
    "use land,",
    "use 'land'",
    "use --ticket 7",
    "use as x",
    "from . use @github",
    "from . use land, @github",
    "from use land",
    "schedule --step (use land)",
    "schedule --step (from . use land)",
  ])
    refuse(source, entry);
  const typo = refuse("use github", entry);
  assert.match(typo.message, /from \. use github/);
  assert.equal(typo.message.includes("use @github"), entry === "script");
  for (const draft of ["use", "use ", "use @"]) {
    const incomplete = refuse(draft, entry);
    assert.equal(incomplete.expected?.kind, entry === "script" ? "actor" : undefined);
  }
  assert.deepEqual(refuse("from ", entry).expected, { kind: "room" });
  assert.equal(refuse("from . use", entry).expected.room, ".");
  assert.match(refuse("use land, try_once", entry).message, /from \./);
  assert.equal(accept("fromage", entry)[0].program.value, "fromage");
  if (entry !== "script") assert.match(refuse("use @github", entry).message, /script/i);
  for (const room of [".", "~/bin", "/bin", "/public/v(2)", "/public/v.2"]) {
    const source = "from " + room + " use land, try_once";
    const [land, trial] = accept(source, entry);
    assert.deepEqual([land.kind, trial.kind], ["import", "import"]);
    assert.equal(land.origin, trial.origin);
    for (const item of [land, trial]) {
      assert.equal(item.room, room);
      const path = item.origin.path;
      assert.equal(source.slice(path.start, path.end), room);
      assert.equal(source.slice(item.name.start, item.name.end), item.name.value);
    }
    assert.deepEqual([land.name.value, trial.name.value], ["land", "try_once"]);
    for (const draft of ["from " + room + " use ", source + ", "]) {
      const error = refuse(draft, entry);
      assert.deepEqual(error.expected, { kind: "import", room });
      assert.equal(error.start, draft.length);
    }
  }
  const repeated = accept("from . use land, land", entry);
  assert.equal(repeated.length, 2);
  assert.notEqual(repeated[0].name.start, repeated[1].name.start);
  for (const s of ["use land", "use @github", "from . use land"]) {
    assert.equal(accept("# " + s, entry)[0].body.value, "# " + s);
    assert.equal(accept('write --notes "' + s + '"', entry)[0].fields[0].value.value, s);
    assert.deepEqual(accept("// " + s, entry), []);
  }
  assert.equal(accept("useful as example", entry)[0].program.value, "useful");
  console.log(entry, typo.message);
}

const [need] = accept("use @github", "script");
assert.equal(need.kind, "requires");
assert.equal(need.actor.value, "@github");
assert.equal(refuse("use @", "script").expected.kind, "actor");
for (const old of ["use land", "use @github, @tracker", "use github"]) {
  const file = "from . use build\r\n" + old + "\r\nfrom . use review";
  const { nodes, errors } = readFab(file);
  assert.deepEqual(
    nodes.map((n) => n.name.value),
    ["build", "review"],
  );
  assert.equal(errors.length, 1);
  assert.ok(errors[0].start >= file.indexOf(old) && errors[0].end <= file.indexOf("\r\nfrom"));
}
const [inputs, local] = accept("inputs fix t7.fix\nfrom /public/v.2 use land", "script");
assert.equal(inputs.items.length, 1);
assert.equal(local.room, "/public/v.2");
console.log("Draft expectations, group ranges, actor requirements and recovery passed.");
