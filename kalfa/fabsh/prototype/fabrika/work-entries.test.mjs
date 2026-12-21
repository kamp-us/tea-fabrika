import assert from "node:assert/strict";
import { test } from "node:test";

import * as edit from "../../../../.kalfa/packs/fabrika/work/edit.fab.ts";
import * as push from "../../../../.kalfa/packs/fabrika/work/push.fab.ts";
import * as verify from "../../../../.kalfa/packs/fabrika/work/verify.fab.ts";
import { declarations } from "./catalog.mjs";
import { createProject, execute } from "./lab.mjs";
import { describe } from "./native/program.ts";
import { installWorkEntries } from "./work.mjs";

const entries = { edit, verify, push };
const implementations = Object.fromEntries(
  Object.entries(entries).map(([name, entry]) => [name, entry.implementation]),
);
const records = (value) => Object.values(value);

test("every builder entry comes from its sibling file and needs its exact implementation", () => {
  for (const [name, entry] of Object.entries(entries)) {
    const contract = declarations[`/packs/fabrika/work/${name}`];
    const { args, inputs, events, outputs } = describe(entry.declaration);
    assert.deepEqual(
      { args, inputs, events, outputs },
      {
        args: contract.args,
        inputs: contract.inputs,
        events: contract.events,
        outputs: contract.outputs,
      },
    );
    assert.throws(
      () => installWorkEntries({ ...implementations, [name]: undefined }),
      /Missing matching implementation/,
    );
    assert.throws(
      () =>
        installWorkEntries({
          ...implementations,
          [name]: { ...entry.implementation, declaration: { ...entry.declaration } },
        }),
      /Missing matching implementation/,
    );
    // The right declaration can still hide a missing handler. Try every input,
    // including edit.fix when edit.write is present.
    for (const input of Object.keys(inputs)) {
      const dispatch = installWorkEntries({
        ...implementations,
        [name]: {
          declaration: entry.declaration,
          start(services) {
            const handlers = entry.implementation.start(services);
            delete handlers[input];
            return handlers;
          },
        },
      });
      assert.throws(
        () => dispatch({}, { name: `/packs/fabrika/work/${name}`, input }),
        /different input handlers/,
      );
    }
  }
});

function replayThroughEntries(db, runId) {
  const seen = [];
  const wrapped = Object.fromEntries(
    Object.entries(implementations).map(([program, entry]) => [
      program,
      {
        ...entry,
        start(services) {
          const handlers = entry.start(services);
          return Object.fromEntries(
            Object.entries(handlers).map(([input, handler]) => [
              input,
              (data, id) => {
                seen.push(`${program}.${input}`);
                return handler(data, id);
              },
            ]),
          );
        },
      },
    ]),
  );
  const context = {
    db,
    runId,
    options: {},
    save() {},
    paid() {
      throw new Error("unexpected spending");
    },
  };
  const dispatch = installWorkEntries(wrapped);
  return { seen, replay: (call) => dispatch(context, call) };
}

for (const [name, extra, expectedInputs] of [
  ["/etc/try_once", { args: { ticket: 7, builder: "@forge" } }, ["write"]],
  [
    "/packs/fabrika/land",
    { ci: ["failed", "passed"], reviews: ["changes", "approved"] },
    ["write", "fix", "fix"],
  ],
]) {
  test(`${name} executes the typed builder entries and cannot substitute forged evidence`, () => {
    const db = createProject();
    if (name === "/etc/try_once") {
      assert.equal(
        execute(db, "plan", { name: "/packs/fabrika/plan", args: { ticket: 7, by: "@scribe" } })
          .ending.event,
        "ready",
      );
    }
    const result = execute(db, "job", { name, ...extra });
    assert.equal(result.ending.event, name === "/etc/try_once" ? "checked" : "done");
    const edits = records(db.edits);
    assert.deepEqual(
      edits.map((entry) => entry.call.input),
      expectedInputs,
    );
    const { seen, replay } = replayThroughEntries(db, "job");
    for (const entry of edits) {
      assert.deepEqual(replay(entry.call), { event: "edited", data: { worktree: entry.worktree } });
      const proof = records(db.verified).find((proof) => proof.edit.worktree === entry.worktree);
      assert.deepEqual(replay(proof.call), { event: "verified", data: { checked: proof.checked } });
    }
    const request = db.pushes[db.change.commit];
    assert.deepEqual(replay(request.call), { event: "pushed", data: { commit: request.commit } });
    assert.deepEqual(seen, [
      ...expectedInputs.flatMap((input) => [`edit.${input}`, "verify.check"]),
      "push.submit",
    ]);
    const proof = db.verified[request.checked];
    assert.throws(
      () => replay({ ...proof.call, id: "forged-verify", data: { worktree: "made-up" } }),
      /completed edit turn/,
    );
    assert.throws(
      () => replay({ ...request.call, id: "forged-push", data: { checked: "made-up" } }),
      /checked worktree/,
    );
    delete db.verified[request.checked];
    assert.throws(() => replay(request.call), /checked worktree/);
    assert.equal(records(db.pushes).length, edits.length);
    assert.equal(records(db.turns).filter((turn) => turn.role === "builder").length, edits.length);
  });
}
