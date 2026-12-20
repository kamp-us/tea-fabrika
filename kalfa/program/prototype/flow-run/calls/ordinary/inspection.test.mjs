import assert from "node:assert/strict";
import { test } from "node:test";

import { compile } from "../../compile.ts";
import { parse } from "../../parse.ts";
import { line } from "../outputs/line.ts";

test("both readers keep named arguments and reject positional arguments and a bare flag", () => {
  for (const [program, field, value] of [
    ["help", "program", "land"],
    ["deps", "program", "land"],
    ["help", "process", "@land"],
    ["help", "program", "@land"],
    ["deps", "program", "missing"],
  ]) {
    const source = `${program} --${field} ${value} as result`;
    const step = parse(source).steps[0];
    assert.deepEqual(line(source), { kind: "start", ...step });
    assert.equal(step.program, program);
    assert.deepEqual({ ...step.args }, { [field]: value });
  }
  for (const source of ["help land as h", "deps land as d", "land --help as h"]) {
    assert.throws(() => line(source), /args are spelled --name value/);
    assert.throws(() => parse(source), /args are spelled --name value/);
  }
});

test("the checker verifies the import but leaves a program argument unresolved", () => {
  // A fixture with a made-up field kind. The prototype has no program argument type.
  const deps = {
    name: "deps",
    folder: "/bin",
    args: { program: { kind: "program" } },
    inputs: {},
    events: {},
  };
  for (const folder of ["/packs/one", "/packs/two"]) {
    const land = {
      name: "land",
      folder,
      args: { ticket: { kind: "ticket" } },
      inputs: {},
      events: {},
    };
    const inspect = (target = "land", from = folder) => {
      const source = `from /bin use deps\nfrom ${from} use land\ndeps --program ${target} as d`;
      return compile("inspect", source, { deps, land }, {}, {}, { land: "process" });
    };
    assert.deepEqual(
      inspect("land", "/packs/other").diagnostics.map((d) => d.code),
      ["unknown-import"],
    );
    assert.deepEqual(
      inspect("@land").diagnostics.map((d) => d.code),
      ["wrong-name-kind"],
    );
    for (const target of ["land", "missing"]) {
      const { data, diagnostics } = inspect(target);
      assert.deepEqual(diagnostics, []);
      assert.deepEqual({ ...data.steps[0].args }, { program: target });
    }
  }
});

test("data example only: a saved path and version distinguish both imports and a later edit", () => {
  const first = { path: "/packs/one/land", version: "v1" };
  const second = { path: "/packs/two/land", version: "v1" };
  const edited = { ...first, version: "v2" };
  const catalog = [edited, second, first];
  const saved = structuredClone(first);
  assert.equal(
    catalog.find((p) => p.path === saved.path && p.version === saved.version),
    first,
  );
  assert.equal(
    catalog.find((p) => p.path === saved.path),
    edited,
  );
  assert.equal(
    catalog.find((p) => p.version === saved.version),
    second,
  );
});
