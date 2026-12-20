---
summary: Whether an internal helper's declared running dependency reaches callers when the helper is absent from their program registry.
---

# A private helper's running dependency

The old checker carries a private helper's declared running dependency through its public parent. A caller cannot import the helper if its registry omits it.

[Tracker's ruling](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) says that reading the local ticket needs no running sync process. The experiment deliberately breaks this rule. The [running requirements decision](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) asks how to inspect declared requirements before launch.

Start with the [original ticket reader](https://github.com/kamp-us/tea-fabrika/blob/c010947b034f817e513d03c63c55c94dc6bab7a3/kalfa/program/prototype/flow-run/calls/ordinary/read_ticket.fab). Its registry contains two helpers, `ticket_history` and `ticket_brief`. Compile this script with those names available. Give its caller a different registry, containing just the compiled declaration of `read_ticket`. In version 2, change only the internal `ticket_history` declaration to add `needs: ["tracker"]`.

| Check                                                       | Result                                                                   | Visible needs |
| ----------------------------------------------------------- | ------------------------------------------------------------------------ | ------------- |
| Original reader, no tracker                                 | Pass, 3 edges                                                            | Empty         |
| Outside caller of original reader, no tracker               | Pass, 2 edges                                                            | Empty         |
| Broken reader, with tracker                                 | Pass, 3 edges                                                            | `tracker`     |
| Same outside caller of broken reader, no tracker            | Refused, `missing-name: step lookup needs @tracker`                      | `tracker`     |
| Same outside caller of broken reader, with tracker          | Pass, 2 edges                                                            | `tracker`     |
| Direct import of helper from outside registry, with tracker | Refused, `unknown-import: no program ticket_history from /packs/fabrika` |               |
| Direct import from full registry, with tracker              | Pass, 2 edges                                                            | `tracker`     |

Both versions of the reader have identical argument, input, event and final result types by deep equality. The [compiler](https://github.com/kamp-us/tea-fabrika/blob/c010947b034f817e513d03c63c55c94dc6bab7a3/kalfa/program/prototype/flow-run/compile.ts#L272-L275) adds each child's declared needs to its parent's list and reports a missing project process. The parent's declaration carries the resulting list to the unchanged outside caller.

The direct import failure produced seven errors. The first explains the missing import. Six more complain
about the argument, program, events and fields that depend on it. A reader could show the import failure
first and leave out the six that follow from it. The trial measures the errors, not the quality of that display.

Run against the [pinned prototype](https://github.com/kamp-us/tea-fabrika/tree/c010947b034f817e513d03c63c55c94dc6bab7a3/kalfa/program/prototype/flow-run) with Node 26.13.0.

```sh
set -eu
trial_dir=$(mktemp -d)
git archive c010947b034f817e513d03c63c55c94dc6bab7a3 kalfa/program/prototype/flow-run |
  tar -x -C "$trial_dir"
cd "$trial_dir/kalfa/program/prototype/flow-run/calls/ordinary"
node check.ts
cat > private-deps.mjs <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileEndings } from "../endings/compile.ts";
import { folder, leaves } from "./programs.ts";

const source = readFileSync(new URL("read_ticket.fab", import.meta.url), "utf8");
const args = { ticket: "7" };
const compile = (name, text, programs, project = {}) =>
  compileEndings(name, text, programs, args, project);
function show(label, result, expected, edges) {
  if (expected) assert.deepEqual(result.diagnostics.map(d => d.code), expected);
  else {
    assert.deepEqual(result.diagnostics, []);
    assert.equal(result.data.edges.length, edges);
  }
  console.log(label, JSON.stringify(result.visible.needs),
    result.diagnostics.length
      ? result.diagnostics.map(d => d.code + ": " + d.message).join(" | ")
      : "pass (" + result.data.edges.length + " edges)");
  return result;
}
const first = show("read v1", compile("read_ticket", source, leaves), null, 3);
assert.deepEqual(first.visible.needs, []);
const expose = r => ({ read_ticket: { ...r.visible, folder } });
const caller = `
from /packs/fabrika use read_ticket
args --ticket
outputs found { brief }
        missing { why }
read_ticket --ticket $ticket as lookup
@lookup: found -> found!
@lookup: missing -> missing!
`;
show("caller v1", compile("caller", caller, expose(first)), null, 2);

// Deliberate regression: make local history reads need the sync process.
const broken = {
  ...leaves,
  ticket_history: { ...leaves.ticket_history, needs: ["tracker"] },
};
const project = { tracker: {} };
const second = show("read v2 with tracker", compile("read_ticket", source, broken, project), null, 3);
assert.deepEqual(second.visible.needs, ["tracker"]);
assert.deepEqual(second.visible.args, first.visible.args);
assert.deepEqual(second.visible.inputs, first.visible.inputs);
assert.deepEqual(second.visible.events, first.visible.events);
assert.deepEqual(second.visible.finals, first.visible.finals);
const failed = show("caller v2 without tracker", compile("caller", caller, expose(second)),
  ["missing-name"]);
assert.deepEqual(failed.visible.needs, ["tracker"]);
assert.match(failed.diagnostics[0].message, /step lookup needs @tracker/);
const accepted = show("caller v2 with tracker", compile("caller", caller, expose(second), project), null, 2);
assert.deepEqual(accepted.visible.needs, ["tracker"]);

const directly = `
from /packs/fabrika use ticket_history
args --ticket
outputs loaded { revisions }
        missing { why }
ticket_history --ticket $ticket as history
@history: loaded -> loaded!
@history: missing -> missing!
`;
const hidden = compile("direct", directly, expose(second), project);
assert.equal(hidden.diagnostics[0].code, "unknown-import");
assert.equal(hidden.diagnostics.length, 7);
console.log("hidden direct import", hidden.diagnostics.map(d => d.code + ": " + d.message).join(" | "));
show("full registry direct import", compile("direct", directly, broken, project), null, 2);
JS
node private-deps.mjs
```

The original checks passed for six scripts and two expected refusals. The extra assertions above passed too.

This experiment models a helper's visibility using separate registries passed to the checker. It does not test a real pack loader, exported names, running services or permissions. The checker reports process names only. It does not show the internal path to the requirement or prove that a dependency's actual service satisfies the declared operations or freshness. Those remain part of the inspection design. The trial changes the example data in a temporary copy. The Tracker decision is unchanged.
