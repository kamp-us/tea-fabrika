---
summary: What the ticket reader and an independent replay caller gain or lose when a pure ticket brief helper is exposed.
---

# Two callers of a ticket brief

The existing landing and single-try scripts need `read_ticket`, but neither needs to import its two helpers. A second caller that makes a brief from already supplied history can use the pure calculation without reading today's ticket.

[Tracker's answer](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) gives `read_ticket` to callers. The [planning answer](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895898410) requires checking the accepted brief, criterion wording versions and openings again before a build. A brief calculation on a saved history is one part of that check.

The [archived reader](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/read_ticket.fab) asks `ticket_history` to read a ticket and forwards its result to `ticket_brief.make`. The [declarations](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/programs.ts) name the input `revisions` and the output `brief`. They are sample types.

## The awkward case

Ada accepted a brief on revision 2. Revision 3 adds a discussion with no requirement change. Revision 4 reopens a criterion with identical wording. While the writer waits, Ada needs to compare what the planner saw with the morning's records. She has the earlier brief and a previously supplied copy of history up to revision 3. The current ticket cannot be read. The comparison can report that the supplied facts did not change the accepted work. Repeating that comparison after a restart should give the same result. It cannot establish that revision 4 is safe. A new comparison on history through revision 4 should report the changed opening, even though the wording is identical. Check live facts and current permission at use. This comparison cannot approve work.

The candidate comparison script below exposes two inputs, the stored brief and supplied revisions. It delegates the calculation to the existing helper. The comparison leaf is a new sample declaration, with no handler. No project dependency, ticket read or paid agent is declared for this computation.

## What the checker found

| Trial                                                                                                              | Result                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compile the original reader with its two helpers, then remove both helpers from the registry passed to its callers | Direct land, composed land and try once still pass (16, 12 and 5 edges). The nested builder passes (10).                                                                                 |
| Let the candidate comparison use `ticket_brief` directly and omit `ticket_history`                                 | Pass (3 edges), no running dependencies.                                                                                                                                                 |
| Remove `ticket_brief` from the candidate comparison's registry                                                     | Refused, `unknown-import`.                                                                                                                                                               |
| Add a required revision cutoff to `ticket_brief.make`                                                              | Old reader refused, `make needs cutoff, and loaded carries no cutoff`.                                                                                                                   |
| Correct the reader's history result to carry the cutoff                                                            | Reader passes (3 edges). Both final result types stay the same, all original callers still pass.                                                                                         |
| Compile the comparison against the changed helper                                                                  | Pass, but its inferred public replay input now requires a cutoff. Its original upstream sender fails with `replay needs cutoff, and saved carries no cutoff`. A corrected sender passes. |

A cutoff is only a trial of a stricter input contract. It lets us specify which portion of a supplied history to calculate from, even if more records are present. The checker cannot establish that the history is complete to that point. It cannot prove that the two inputs describe the same ticket, that the earlier brief is authentic, or that the compare step waits for both inputs.

The first-run contracts already require reading a ticket and checking what the planner saw. They do not yet require a separately callable history reader or replay comparison. A native reader could keep the calculation internal. A reader written as the archived script imports both names and must be able to resolve both. No private pack import rule is assumed. The pure calculation can still be shared as code. If a real script must calculate on caller-supplied facts independently of the ticket reader, a public operation accepting those facts would let it do so, with a contract that must then stay compatible. This trial shows the cost of exposing it, and one case where exposing it could help. It does not settle a public name or require that a native comparison be split into two script steps.

## Rerun

Run from a checkout with the [pinned prototype](https://github.com/kamp-us/tea-fabrika/tree/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run), with Node 26.13.0.

```sh
trial_dir=$(mktemp -d)
git archive 8bfa1ebdbe4eafd083eee6eddac0ac28f5358941 kalfa/program/prototype/flow-run |
  tar -x -C "$trial_dir"
cd "$trial_dir/kalfa/program/prototype/flow-run/calls/ordinary"
node check.ts
cat > brief-trial.mjs <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileEndings } from "../endings/compile.ts";
import { landArgs } from "../../landing/programs.ts";
import { buildSteps, folder, leaves } from "./programs.ts";

const source = name => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const services = { github: {} };
const ticket = { ticket: "7" };
const compile = (name, text, programs, args = {}) =>
  compileEndings(name, text, programs, args, services);
const show = (label, r, failure) => {
  console.log(label, r.diagnostics.length
    ? r.diagnostics.map(d => d.code + ": " + d.message).join(" | ")
    : "pass (" + r.data.edges.length + " edges)");
  if (failure) assert.ok(r.diagnostics.some(d => d.code === failure));
  else assert.deepEqual(r.diagnostics, []);
  return r;
};
const declared = r => ({ ...r.visible, folder });
const read = show("reader", compile("read_ticket", source("read_ticket"), leaves, ticket));
const {ticket_history, ticket_brief, ...other} = leaves;
function firstRun(reader, publicLeaves) {
  const pack = { ...publicLeaves, read_ticket: declared(reader) };
  show("land direct", compile("land", source("land"), pack, landArgs));
  const build = show("builder", compile("build", source("build"),
    { ...pack, ...buildSteps }, { ...ticket, by: "@forge" }));
  const callers = { ...pack, build: declared(build) };
  show("land composed", compile("land_with_builder", source("land_with_builder"), callers, landArgs));
  show("try_once", compile("try_once", source("try_once"), callers, { ...ticket, builder: "@forge" }));
}
firstRun(read, other);

const brief = ticket_brief.events.ready;
const revisions = ticket_brief.inputs.make;
const compare = {
  name: "compare_brief", folder, args: {}, inputs: { before: brief, after: brief },
  events: { same: {}, changed: {} },
};
const compareText = `
from /packs/fabrika use ticket_brief, compare_brief
inputs replay view.make
       prior comparison.before
outputs same {}
        changed {}
ticket_brief as view
compare_brief as comparison
@view: ready -> @comparison.after
@comparison: same -> same!
@comparison: changed -> changed!
`;
const publicCompare = { ...other, ticket_brief, compare_brief: compare };
const report = show("compare supplied history", compile("compare", compareText, publicCompare));
assert.deepEqual(Object.keys(report.visible.inputs.replay), ["revisions"]);
assert.deepEqual(report.visible.needs, []);
show("compare without public brief", compile("compare", compareText,
  { ...other, compare_brief: compare }), "unknown-import");

const cutoff = { kind: "ticket-revision" };
const changedBrief = { ...ticket_brief, inputs: { make: { ...revisions, cutoff } } };
show("old reader, new helper", compile("read_ticket", source("read_ticket"),
  { ...leaves, ticket_brief: changedBrief }, ticket), "edge-does-not-fit");
const changedHistory = { ...ticket_history,
  events: { ...ticket_history.events, loaded: { ...revisions, cutoff } } };
const corrected = show("corrected reader", compile("read_ticket", source("read_ticket"),
  { ...leaves, ticket_brief: changedBrief, ticket_history: changedHistory }, ticket));
assert.deepEqual(corrected.visible.finals, read.visible.finals);
firstRun(corrected, other);
const changedReport = show("new replay contract", compile("compare", compareText,
  { ...publicCompare, ticket_brief: changedBrief }));
assert.deepEqual(Object.keys(changedReport.visible.inputs.replay), ["revisions", "cutoff"]);

const feeder = {
  name: "saved_history", folder, args: {}, inputs: {}, events: { saved: revisions }
};
const feedText = `
from /packs/fabrika use saved_history, compare
inputs prior check.prior
outputs same {}
        changed {}
saved_history as history
compare as check
@history: saved -> @check.replay
@check: same -> same!
@check: changed -> changed!
`;
const pack = { saved_history: feeder, compare: declared(report) };
show("old replay sender", compile("feed", feedText, pack));
const changedPack = { ...pack, compare: declared(changedReport) };
show("old replay sender, new contract", compile("feed", feedText, changedPack), "edge-does-not-fit");
show("corrected replay sender", compile("feed", feedText, {
  ...changedPack, saved_history: { ...feeder, events: { saved: { ...revisions, cutoff } } }
}));
JS
node brief-trial.mjs
```

## Limits

The checker tests the sample declarations and their connections. Removing declarations from the caller's registry models what the caller needs. It implements no pack visibility rules. The protocol has no built-in proof here that a calculation is pure or that the reader enforces access. The invented comparison and saved-history sender only have declarations. The revision 2 to 4 scenario above explains the semantic test a future implementation needs. It did not run against actual revisions, storage, agent sessions, network or a paid model.
