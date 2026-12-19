import assert from "node:assert/strict";
import { test } from "node:test";

import { check, empty } from "../../../data.ts";
import { parse, resolve } from "../../../parse.ts";
import { github } from "./bind.mjs";

const audit = {
  name: "audit",
  args: {},
  inputs: { record: github.events.synced },
  events: { retry: github.inputs.apply },
};
const programs = {
  github_issues: github,
  audit,
  relay: {
    name: "relay",
    args: {},
    inputs: { apply: github.inputs.apply },
    events: { ready: github.inputs.apply },
  },
};

// One room connection at a time, as in a running room. Each local name is
// bound to an actual id. The checker below consumes ordinary flow data.
function connection(line, steps) {
  const script = parse(line);
  const data = resolve({ ...script, steps }, {}, programs);
  assert.deepEqual(check(data, programs, { file: false }), []);
  return data.edges[0];
}

function join(actors, edits) {
  const edges = edits.map(({ edge, names }, i) => {
    const from = names[edge.from];
    const to = names[edge.target.to];
    assert.ok(from && to);
    assert.equal(edge.target._tag, "send");
    assert.equal(edge.cap, null);
    return { ...edge, id: "edit" + i, from, target: { ...edge.target, to } };
  });
  return check({ ...empty, steps: actors, edges }, programs, { file: false });
}

const live = (name, program) => ({
  name,
  program,
  args: program === "github_issues" ? { repo: "sample/project" } : {},
});
const board = (name) => live(name, "github_issues");
const log = (name) => live(name, "audit");
const cyclic = (d) => d.some((item) => item.code === "loop-without-cap");

test("different local names for the same running actors can hide a loop", () => {
  const left = {
    edge: connection("@issues: synced -> @audit.record", [board("issues"), log("audit")]),
    names: { issues: "p1", audit: "p2" },
  };
  const right = {
    edge: connection("@copy: retry -> @remote.apply", [log("copy"), board("remote")]),
    names: { copy: "p2", remote: "p1" },
  };
  const actors = [board("p1"), log("p2")];
  assert.deepEqual(join(actors, [left]), []);
  assert.deepEqual(join(actors, [right]), []);
  assert.ok(cyclic(join(actors, [left, right])));
  assert.ok(cyclic(join(actors, [right, left])));
  // The same names on a different live provider leave an open chain.
  assert.deepEqual(
    join([...actors, board("p3")], [left, { ...right, names: { copy: "p2", remote: "p3" } }]),
    [],
  );
});

test("all three-actor graphs of simple uncapped arrows agree with an independent ordering check", () => {
  const ids = ["p1", "p2", "p3"];
  const actors = ids.map((id) => live(id, "relay"));
  const proposals = [];
  for (const a of ids)
    for (const b of ids) {
      const i = proposals.length;
      const x = "from" + i,
        y = "to" + i;
      proposals.push({
        edge: connection("@" + x + ": ready -> @" + y + ".apply", [
          live(x, "relay"),
          live(y, "relay"),
        ]),
        names: { [x]: a, [y]: b },
      });
    }
  const orders = [];
  for (const [i, a] of ids.entries()) {
    const rest = ids.filter((_, k) => i !== k);
    orders.push([a, ...rest], [a, ...rest.reverse()]);
  }
  let refused = 0;
  for (let mask = 0; mask < 2 ** proposals.length; mask++) {
    const edits = proposals.filter((_, i) => mask & (1 << i));
    const ordered = orders.some((order) =>
      edits.every(
        ({ edge, names }) => order.indexOf(names[edge.from]) < order.indexOf(names[edge.target.to]),
      ),
    );
    const diagnostics = join(actors, edits);
    assert.ok(diagnostics.every((d) => d.code === "loop-without-cap"));
    assert.equal(cyclic(diagnostics), !ordered, "graph " + mask);
    if (!ordered) refused++;
  }
  assert.equal(refused, 487); // 512 graphs including self-loops, 25 acyclic.
});
