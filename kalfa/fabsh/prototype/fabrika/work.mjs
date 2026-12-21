import { isDeepStrictEqual } from "node:util";

import * as editEntry from "../../../../.kalfa/packs/fabrika/work/edit.fab.ts";
import * as pushEntry from "../../../../.kalfa/packs/fabrika/work/push.fab.ts";
import * as verifyEntry from "../../../../.kalfa/packs/fabrika/work/verify.fab.ts";
import { bind } from "./native/program.ts";

const same = isDeepStrictEqual;
const copy = (value) => structuredClone(value);
const event = (name, data) => ({ event: name, data });

// Ticket revisions can include ordinary discussion. Reopening a criterion cannot.
export function scope(ticket) {
  return JSON.stringify([ticket.id, ticket.opening, ticket.requirement, ticket.base ?? "main@c0"]);
}

export function checkedPlan(db) {
  const plan = db.ticket.plan;
  if (!plan) return null;
  if (
    !Array.isArray(plan.parts) ||
    plan.parts.length === 0 ||
    !plan.parts.every((part) => typeof part === "string" && part.length > 0) ||
    !plan.source ||
    !same(db.plans?.[plan.version], plan)
  ) {
    throw new Error("Unverified plan parts or source");
  }
  return plan.scope === scope(db.ticket) ? copy(plan) : null;
}

// Each step uses the private record of the step that made its input. The
// opaque id is an address for evidence, not authority to publish.
const parentPath = (path) => path.split("/").slice(0, -1).join("/");

function checkedEdit(db, worktree) {
  const edit = db.edits?.[worktree];
  const turn = edit && db.turns[edit.turnId];
  const result = edit && db.workResults?.[edit.call.id];
  if (
    !edit ||
    !turn ||
    !result ||
    edit.call.name !== "/packs/fabrika/work/edit" ||
    !["write", "fix"].includes(edit.call.input) ||
    edit.worktree !== worktree ||
    worktree !== `worktree:${edit.call.id}` ||
    turn.id !== edit.turnId ||
    edit.turnId !== edit.call.id ||
    turn.role !== "builder" ||
    turn.runId !== edit.runId ||
    turn.agent !== edit.call.args.by ||
    turn.path !== edit.call.path ||
    turn.input !== edit.call.input ||
    !same(turn.work, edit.work) ||
    (db.jobs && db.jobs[edit.runId]?.agents[turn.agent] !== turn.agentId) ||
    (db.turnEnds && !same(db.turnEnds[turn.id], turn)) ||
    result.runId !== edit.runId ||
    !same(result.call, edit.call) ||
    !same(result.result, event("edited", { worktree }))
  )
    throw new Error("Worktree does not match the original completed edit turn");
  return edit;
}

function checkedVerification(db, checked) {
  const proof = db.verified?.[checked];
  const result = proof && db.workResults?.[proof.call.id];
  if (
    !proof ||
    !result ||
    !proof.edit ||
    proof.call.name !== "/packs/fabrika/work/verify" ||
    proof.call.input !== "check" ||
    proof.checked !== checked ||
    checked !== `checked:${proof.call.id}` ||
    !same(proof.call.data, { worktree: proof.edit.worktree }) ||
    proof.runId !== proof.edit.runId ||
    parentPath(proof.call.path) !== parentPath(proof.edit.call.path) ||
    !same(proof.edit, checkedEdit(db, proof.edit.worktree)) ||
    result.runId !== proof.runId ||
    !same(result.call, proof.call) ||
    !same(result.result, event("verified", { checked }))
  )
    throw new Error("Verification does not match a checked worktree");
  return proof;
}

// The writer's receipt, verified edit and turn remain independently checkable.
export function verifyPush(db, change) {
  const receipt = db.pushes[change.commit];
  const request = receipt && db.writeRequests?.[receipt.receiptId];
  if (
    !receipt ||
    !request ||
    !same(receipt, request) ||
    receipt.writer !== "change-writer" ||
    receipt.commit !== change.commit ||
    receipt.ticket !== change.ticket ||
    receipt.scope !== change.scope ||
    receipt.runId !== change.runId ||
    receipt.turnId !== change.turnId ||
    receipt.receiptId !== change.receiptId ||
    receipt.parent !== change.parent ||
    !same(receipt.plan, change.plan) ||
    receipt.checked !== change.checked ||
    receipt.receiptId !== receipt.call.id ||
    receipt.call.name !== "/packs/fabrika/work/push" ||
    receipt.call.input !== "submit" ||
    !same(receipt.call.data, { checked: receipt.checked })
  )
    throw new Error("Push does not match the authorized writer request");
  const proof = checkedVerification(db, receipt.checked);
  const { edit } = proof;
  if (
    receipt.runId !== proof.runId ||
    receipt.turnId !== edit.turnId ||
    receipt.ticket !== edit.call.args.ticket ||
    parentPath(receipt.call.path) !== parentPath(proof.call.path) ||
    receipt.scope !== edit.work.scope ||
    receipt.parent !== edit.work.parent ||
    !same(receipt.plan, edit.work.plan) ||
    !same(receipt.work, edit.work)
  ) {
    throw new Error("Push does not match the authorized writer request");
  }
  return true;
}

function assertBrief(db, brief) {
  if (scope(brief) !== scope(db.ticket)) throw new Error("Ticket work changed");
}

function ready(brief, plan) {
  return event("ready", { brief: copy(brief), plan: copy(plan) });
}

function savedResult(context, call) {
  const { db, runId } = context;
  const saved = db.workResults?.[call.id];
  if (!saved) return null;
  if (saved.runId !== runId || !same(saved.call, call)) throw new Error("Changed work replay");
  if (saved.result.event === "ready" && !same(checkedPlan(db), saved.result.data.plan)) {
    throw new Error("Saved plan is no longer current");
  }
  return copy(saved.result);
}

function finish(context, call, result, label) {
  const { db, runId } = context;
  db.workResults ??= {};
  db.workResults[call.id] = { runId, call: copy(call), result: copy(result) };
  context.save(label, call.id);
  return result;
}

function assertPlanSelection(db, brief) {
  if (!same(brief.plan, db.ticket.plan)) throw new Error("Selected plan changed during planning");
}

function publishPlan(context, call, brief, turnId, choice) {
  const { db } = context;
  assertBrief(db, brief);
  db.plans ??= {};
  assertPlanSelection(db, brief);
  const version = `plan:${turnId}`;
  const existing = db.plans[version];
  const plan = {
    version,
    scope: scope(brief),
    source: `ticket/${brief.id}/${version}`,
    parts: [
      `Tests: exercise ${brief.requirement}.`,
      `Build: ${brief.requirement}${choice ? ` (${choice})` : ""}.`,
    ],
  };
  if (existing && !same(existing, plan)) throw new Error("Plan publication changed");
  db.plans[version] = copy(plan);
  db.ticket.plan = copy(plan);
  return finish(context, call, ready(brief, plan), "plan-published");
}

function planWork(context, call) {
  const { db, runId, options } = context;
  db.planQuestions ??= {};
  if (call.input === "answer") {
    const pending = db.planQuestions[runId];
    if (!pending || pending.closed) throw new Error("No current planning question");
    assertBrief(db, pending.brief);
    assertPlanSelection(db, pending.brief);
    if (typeof call.data.choice !== "string" || !call.data.choice.trim())
      throw new Error("Invalid answer");
    pending.closed = true;
    return publishPlan(context, call, pending.brief, pending.turnId, call.data.choice);
  }

  const { brief } = call.data;
  assertBrief(db, brief);
  if (call.args.ticket !== brief.id) throw new Error("Planner has a different ticket");
  const plan = checkedPlan(db);
  // A new selection cannot settle an earlier paid turn with an unknown result.
  if (db.turns[call.id]) assertPlanSelection(db, brief);
  if (plan) return ready(brief, plan);
  if (call.input === "check") return event("needs_plan", { brief });
  if (call.input !== "prepare") throw new Error(`Unexpected planner input: ${call.input}`);

  assertPlanSelection(db, brief);
  const turnId = context.paid(call, "planner", { scope: scope(brief), brief: copy(brief) });
  assertBrief(db, brief);
  assertPlanSelection(db, brief);
  if (options.askPlan) {
    db.planQuestions[runId] = { brief: copy(brief), turnId, closed: false };
    return finish(
      context,
      call,
      event("asks", { question: "Where should the Help link go?" }),
      "plan-question",
    );
  }
  return publishPlan(context, call, brief, turnId, null);
}

function checkPlan(context, call) {
  const { brief } = call.data;
  assertBrief(context.db, brief);
  const plan = checkedPlan(context.db);
  return plan ? ready(brief, plan) : event("blocked", { why: "No current plan" });
}

function editWork(context, call) {
  const { db, runId, options } = context;
  const plan = checkedPlan(db);
  let active = db.active[runId];
  if (call.input === "write") {
    const { brief, plan: supplied } = call.data;
    assertBrief(db, brief);
    if (!plan || !same(supplied, plan)) throw new Error("Builder lacks the current checked plan");
    if (call.args.ticket !== brief.id) throw new Error("Builder has a different ticket");
    if (active && (!same(active.plan, plan) || active.scope !== scope(brief)))
      throw new Error("Builder handoff changed");
    if (!active) {
      active = db.active[runId] = { scope: scope(brief), commit: null, plan: copy(plan) };
      context.save("builder-admitted", call.id);
    }
  } else if (call.input === "fix") {
    if (!active)
      return finish(
        context,
        call,
        event("stuck", { why: "Fix before an accepted brief" }),
        "builder-stuck",
      );
  } else throw new Error(`Unexpected builder input: ${call.input}`);

  if (!plan || active.scope !== scope(db.ticket) || !same(active.plan, plan))
    throw new Error("Builder work changed");
  if (db.change) {
    verifyPush(db, db.change);
    if (
      db.change.status !== "open" ||
      db.change.commit !== active.commit ||
      db.change.scope !== active.scope
    ) {
      throw new Error("Current change does not match builder work");
    }
  } else if (active.commit !== null) throw new Error("Builder lost its verified change");

  const work = {
    scope: active.scope,
    plan: copy(plan),
    parent: active.commit,
    input: call.input,
    data: copy(call.data),
  };
  const turnId = context.paid(call, "builder", work);
  if (!same(checkedPlan(db), plan) || scope(db.ticket) !== active.scope)
    throw new Error("Work changed during builder turn");

  db.stuckBuilder ??= {};
  if (options.stuckOnce && !db.stuckBuilder[runId]) {
    db.stuckBuilder[runId] = turnId;
    return finish(
      context,
      call,
      event("stuck", { why: "Confirmed builder interruption" }),
      "builder-stuck",
    );
  }

  db.edits ??= {};
  const worktree = `worktree:${turnId}`;
  db.edits[worktree] = { worktree, turnId, runId, call: copy(call), work: copy(work) };
  return finish(context, call, event("edited", { worktree }), "edited");
}

function assertCurrentEdit(context, edit, call) {
  const { db, runId } = context;
  const active = db.active[runId];
  if (
    edit.runId !== runId ||
    parentPath(edit.call.path) !== parentPath(call.path) ||
    !active ||
    active.scope !== edit.work.scope ||
    active.commit !== edit.work.parent ||
    !same(active.plan, edit.work.plan) ||
    active.scope !== scope(db.ticket) ||
    !same(checkedPlan(db), active.plan)
  )
    throw new Error("Edited work no longer matches the current builder handoff");
  if (db.change) {
    verifyPush(db, db.change);
    if (db.change.status !== "open" || db.change.commit !== active.commit) {
      throw new Error("Current change does not match edited parent");
    }
  } else if (active.commit !== null) throw new Error("Edited parent is unavailable");
  return active;
}

function verifyWork(context, call) {
  if (call.input !== "check") throw new Error("Unexpected verification input");
  const { db, runId, options } = context;
  const edit = checkedEdit(db, call.data.worktree);
  assertCurrentEdit(context, edit, call);
  if (options.verifyFailed) {
    return finish(
      context,
      call,
      event("failed", { why: "Verification failed" }),
      "verification-failed",
    );
  }
  db.verified ??= {};
  const checked = `checked:${call.id}`;
  db.verified[checked] = { checked, edit: copy(edit), call: copy(call), runId };
  return finish(context, call, event("verified", { checked }), "verified");
}

function pushWork(context, call) {
  if (call.input !== "submit") throw new Error("Unexpected writer input");
  const { db, runId, options } = context;
  const { checked } = call.data;
  const { edit } = checkedVerification(db, checked);
  const active = assertCurrentEdit(context, edit, call);
  const { work, turnId } = edit;
  const plan = active.plan;
  db.writeRequests ??= {};
  const next =
    Math.max(0, ...Object.keys(db.pushes).map((commit) => Number(commit.slice(1)) || 0)) + 1;
  const commit = `c${next}`;
  const request = {
    ticket: db.ticket.id,
    scope: active.scope,
    commit,
    parent: active.commit,
    plan: copy(plan),
    writer: "change-writer",
    runId,
    turnId,
    receiptId: call.id,
    checked,
    work,
    call: copy(call),
  };
  db.writeRequests[call.id] = copy(request);
  db.pushes[commit] = { ...copy(request), runId: options.wrongJob ? "other-job" : runId };
  db.change = { ...copy(request), status: "open", mergedAs: null };
  active.commit = commit;
  context.save("writer", call.id);
  verifyPush(db, db.change);
  return finish(context, call, event("pushed", { commit }), "builder-published");
}

function completeWork(context, call) {
  const result = savedResult(context, call);
  if (result) {
    if (result.event === "edited") checkedEdit(context.db, result.data.worktree);
    if (result.event === "verified") checkedVerification(context.db, result.data.checked);
    if (result.event === "pushed") {
      const saved = context.db.change;
      if (!saved || saved.commit !== result.data.commit)
        throw new Error("Saved push is no longer current");
      verifyPush(context.db, saved);
    }
    return result;
  }
  // Recover the original writer receipt if the reply was lost after publication.
  const request = context.db.writeRequests?.[call.id];
  if (request) {
    const change = context.db.change;
    if (
      !change ||
      request.runId !== context.runId ||
      !same(request.call, call) ||
      change.commit !== request.commit
    )
      throw new Error("Writer replay does not match current work");
    verifyPush(context.db, change);
    return finish(context, call, event("pushed", { commit: change.commit }), "builder-published");
  }
  switch (call.name) {
    case "/packs/fabrika/work/plan_work":
      return planWork(context, call);
    case "/packs/fabrika/work/check_plan":
      return checkPlan(context, call);
    case "/packs/fabrika/work/edit":
      return editWork(context, call);
    case "/packs/fabrika/work/verify":
      return verifyWork(context, call);
    case "/packs/fabrika/work/push":
      return pushWork(context, call);
    default:
      throw new Error(`Unknown work program: ${call.name}`);
  }
}

// Install all three entries before allowing any work to run. The services keep
// the original invocation identity and use the existing durable evidence checks.
export function installWorkEntries(
  entries = {
    edit: editEntry.implementation,
    verify: verifyEntry.implementation,
    push: pushEntry.implementation,
  },
) {
  const edit = bind(editEntry.declaration, entries.edit);
  const verify = bind(verifyEntry.declaration, entries.verify);
  const push = bind(pushEntry.declaration, entries.push);
  return (context, call) => {
    if (call.input === "start") return null;
    const service = (input) => (data, id) => completeWork(context, { ...call, input, data, id });
    let handlers;
    switch (call.name) {
      case "/packs/fabrika/work/edit":
        handlers = edit({ editor: { write: service("write"), fix: service("fix") } });
        break;
      case "/packs/fabrika/work/verify":
        handlers = verify({ verifier: { check: service("check") } });
        break;
      case "/packs/fabrika/work/push":
        handlers = push({ writer: { submit: service("submit") } });
        break;
      default:
        return completeWork(context, call);
    }
    const handler = Object.hasOwn(handlers, call.input) && handlers[call.input];
    if (!handler) throw new Error(`Unexpected work input: ${call.input}`);
    const result = handler(call.data, call.id);
    if (result.error) throw new Error(result.error.why);
    return result;
  };
}

export const work = installWorkEntries();
