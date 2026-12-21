import assert from "node:assert/strict";
import test from "node:test";

import { Schema } from "effect";

import * as edit from "../../../../../.kalfa/packs/fabrika/work/edit.fab.ts";
import * as push from "../../../../../.kalfa/packs/fabrika/work/push.fab.ts";
import * as verify from "../../../../../.kalfa/packs/fabrika/work/verify.fab.ts";
import { bind } from "./program.ts";
import {
  Agent,
  Brief,
  Commit,
  Duration,
  Plan,
  Reason,
  Text,
  Ticket,
  VerifiedWorktree,
  Worktree,
} from "./work-schemas.ts";

test("builder steps share actual schemas, even when two fields both serialize to text", () => {
  const editor = edit.declaration;
  const verifier = verify.declaration;
  const writer = push.declaration;
  assert.equal(editor.args.ticket, Ticket);
  assert.equal(editor.args.by, Agent);
  assert.equal(editor.inputs.write.fields.brief, Brief);
  assert.equal(editor.inputs.write.fields.plan, Plan);
  assert.equal(editor.inputs.fix.fields.notes, Text);
  assert.equal(editor.events.stuck, Reason);
  assert.equal(editor.events.edited.fields.worktree, Worktree);
  assert.equal(verifier.inputs.check.fields.worktree, Worktree);
  assert.equal(verifier.events.verified.fields.checked, VerifiedWorktree);
  assert.equal(verifier.events.failed, Reason);
  assert.equal(writer.args.reviewMaxAge, Duration);
  assert.equal(writer.inputs.submit.fields.checked, VerifiedWorktree);
  assert.equal(writer.events.pushed.fields.commit, Commit);
  assert.equal(writer.events.stuck, Reason);
  assert.notEqual(VerifiedWorktree, Worktree);
  assert.equal(Schema.is(editor.args.by)("forge"), false);
  assert.equal(Schema.is(editor.args.by)("@forge"), true);
});

test("an undeclared field cannot turn a fix into a write or reach the paid service", () => {
  const received: string[] = [];
  const handlers = bind(
    edit.declaration,
    edit.implementation,
  )({
    editor: {
      write() {
        throw new Error("unexpected write");
      },
      fix({ notes }, id) {
        received.push(id);
        return { event: "stuck", data: { why: notes } };
      },
    },
  });
  const candidate = { notes: "Use a link", brief: { id: 8 } };
  assert.throws(() => handlers.fix(candidate, "bad"), /brief/);
  assert.deepEqual(received, []);
  assert.deepEqual(handlers.fix({ notes: "Use a link" }, "good"), {
    event: "stuck",
    data: { why: "Use a link" },
  });
  assert.deepEqual(received, ["good"]);
});
