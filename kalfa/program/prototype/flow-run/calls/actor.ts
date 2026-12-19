// Throwaway comparison. Both versions use the actual inline landing flow.
// The actor declaration is a fixture, not a new runtime or language feature.
import assert from "node:assert/strict";

import { compile } from "../compile.ts";
import { landArgs } from "../landing/programs.ts";
import { project, registry, source } from "./fixtures.ts";
import { forward } from "./route.ts";

const original = source("land-inline");
const contract = project.tracker!.read!;
const programs = {
  ...registry,
  read_once: {
    name: "read_once",
    folder: "/packs/fabrika",
    needs: ["tracker"],
    args: contract.fields,
    inputs: {},
    events: contract.replies,
  },
};
const localSource = original
  .replace("use @tracker\n", "\n")
  .replace("review, deliver", "review, deliver, read_once")
  .replace("@tracker read --ticket $ticket as lookup", "read_once --ticket $ticket as lookup");
const named = compile("land", original, registry, landArgs, project);
const actor = (text: string) => compile("land", text, programs, landArgs, project);
const local = actor(localSource);
assert.deepEqual(named.diagnostics, []);
assert.deepEqual(local.diagnostics, []);
assert.deepEqual(local.visible, named.visible);
assert.deepEqual(local.questions, named.questions);
assert.equal(local.data.edges.length, 16);
assert.deepEqual(local.data.edges, named.data.edges);
assert.deepEqual(local.data.calls, []);
assert.equal(named.data.calls.length, 1);
assert.deepEqual(local.data.steps[0], {
  name: "lookup",
  program: "read_once",
  args: { ticket: "7" },
});

for (const [text, code] of [
  [localSource.replace("@builder.write", "@lookup.found"), "unknown-input"],
  [localSource + "\ninputs report lookup.found", "unknown-input"],
  [localSource.replace(/^@lookup: missing.*$/m, ""), "event-without-line"],
] as const) {
  assert.ok(actor(text).diagnostics.some((diagnostic) => diagnostic.code === code));
}
console.log(
  "Compiled with the same public interface, question and 16 edges. Replies cannot be sent as inputs.",
);

const onExit = "\n@lookup: ended -> stopped!";
const localExit = actor(localSource + onExit);
const namedExit = compile("land", original + onExit, registry, landArgs, project);
assert.deepEqual(localExit.diagnostics, []);
assert.deepEqual(localExit.visible, local.visible);
assert.deepEqual(namedExit.diagnostics, []);
assert.deepEqual(localExit.data.edges, namedExit.data.edges);
console.log("The runner's optional ended edge works on both forms of the child.");

// The existing stateless routing fixture can follow both lines. The second
// route could stop landing while its builder is already working.
const brief = { ticket: 7, revision: 2, title: "Help text", criteria: ["Keep --help"] };
const found = { outcome: "found", brief };
const ended = { outcome: "ended", reason: { _tag: "normal" } } as const;
assert.deepEqual(forward(localExit, "lookup", found), {
  to: "builder",
  input: "write",
  payload: { brief },
});
assert.equal(forward(localExit, "lookup", ended).ending, "stopped");
assert.throws(() => forward(local, "lookup", ended), /unhandled child result/);
console.log(
  "The routing fixture starts the builder on found. An explicitly routed later exit stops landing.",
);

// Proposed settlement rule, simulated in memory. The actor's final outcome is
// committed by identity before notifications can trigger a parent route.
const stopped = { outcome: "ended", reason: { _tag: "shutdown" } } as const;
const crash = { outcome: "ended", reason: { _tag: "defect", class: "Crash" } } as const;
type Outcome = typeof found | typeof stopped;
type Journal = { outcomes: Record<string, Outcome>; dispatched: string[] };
type Notice = { id: string; message: Outcome | typeof ended | typeof crash };

const journal: Journal = { outcomes: {}, dispatched: [] };
const id = "lookup-1";
function commit(actor: string, outcome: Outcome) {
  journal.outcomes[actor] ??= outcome;
}
function reopen(): Journal {
  return JSON.parse(JSON.stringify(journal));
}
function dispatch(restored: Journal, notices: readonly Notice[]) {
  const routes = [];
  for (const { id } of notices) {
    const outcome = restored.outcomes[id];
    if (!outcome || restored.dispatched.includes(id)) continue;
    routes.push(forward(localExit, "lookup", outcome));
    restored.dispatched.push(id);
  }
  return routes;
}
commit(id, found);
const reversed = [
  { id, message: ended },
  { id, message: found },
];
// A parent that settles by arrival would stop, losing a saved reply.
assert.equal(forward(localExit, "lookup", reversed[0]!.message).ending, "stopped");
assert.deepEqual(dispatch(reopen(), reversed), [forward(localExit, "lookup", found)]);

const stoppedId = "lookup-2";
commit(stoppedId, stopped);
commit(stoppedId, found);
assert.deepEqual(
  dispatch(reopen(), [
    { id: stoppedId, message: found },
    { id: stoppedId, message: stopped },
  ]),
  [forward(localExit, "lookup", stopped)],
);

// A restartable crash commits no permanent outcome. After the actor restarts
// it can still commit a reply under the same identity.
const retryId = "lookup-3";
assert.deepEqual(dispatch(reopen(), [{ id: retryId, message: crash }]), []);
commit(retryId, found);
assert.deepEqual(dispatch(reopen(), [{ id: retryId, message: found }]), [
  forward(localExit, "lookup", found),
]);
console.log("The proposed rule preserves a saved reply across reversed notices after reopening.");
console.log(
  "A committed shutdown wins over a late reply. A restartable crash still permits a reply.",
);
// This simulation does not prove atomic storage or dispatch in the real runtime.
