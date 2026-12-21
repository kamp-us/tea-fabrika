// Deterministic host model for the prototype. The saved records, rather than the
// script's event bodies, establish which work CI, review and delivery observed.
import { isDeepStrictEqual as same } from "node:util";

import { declaration, implementation } from "../../../../.kalfa/packs/fabrika/ci.fab.ts";
import { bind } from "./native/program.ts";
import { scope, checkedPlan, verifyPush } from "./work.mjs";
const startCi = bind(declaration, implementation);
const expect = (condition, why) => {
  if (!condition) throw new Error(why);
};
const event = (name, data) => ({ event: name, data });
const records = (table) => Object.values(table ?? {});
const policy = (db, kind) => db[kind + "Policy"] ?? 1;
const actor = (db, name) => (db.agents ? db.agents[name] : name);

function evidence(db, commit) {
  const change = db.change;
  if (!change) return { commit, patch: null };
  if (change.status === "merged" && commit === change.mergedAs) {
    verifyPush(db, change);
    const merged = records(db.merges).findLast(
      (merge) =>
        merge.status === "merged" &&
        merge.mergedAs === commit &&
        merge.work.commit === change.commit,
    );
    expect(merged, "merged commit has no delivery record");
    return { commit, patch: merged.work.patch };
  }
  expect(change.commit === commit, "change request has another newest commit");
  verifyPush(db, change);
  const plan = checkedPlan(db);
  expect(
    plan && change.scope === scope(db.ticket) && same(change.plan, plan),
    "change request belongs to different work",
  );
  return {
    commit,
    patch: {
      ticket: change.ticket,
      scope: change.scope,
      plan,
      receiptId: change.receiptId,
      turnId: change.turnId,
      runId: change.runId,
    },
  };
}

function checkResult(build) {
  switch (build.result) {
    case "passed":
      return event("passed", { commit: build.work.commit });
    case "failed":
      return event("failed", { why: "required check failed" });
    case "canceled":
      return event("canceled", { account: "noor" });
    default:
      throw new Error("invalid CI result");
  }
}

function checkedBuild(db, build) {
  expect(build && same(db.builds[build.id], build), "CI result has no matching build request");
  return build;
}

function latestBuild(db, work) {
  const matches = (build) => same(build.work, work) && build.policy === policy(db, "check");
  const latest = records(db.checkResults).findLast(matches);
  const requested = records(db.builds).findLast(matches);
  expect(latest?.id === requested?.id, "latest CI result is missing");
  return latest ? checkedBuild(db, latest) : undefined;
}

function ci(ctx, call) {
  const { db, runId, options, save } = ctx;
  const work = evidence(db, call.data.commit);
  if (call.input === "observe") {
    const found = latestBuild(db, work);
    return found ? checkResult(found) : event("unchecked", { commit: work.commit });
  }
  expect(call.input === "check", "unknown CI input");
  let build = db.builds[call.id];
  if (!build) {
    const index = records(db.builds).filter((item) => item.runId === runId).length;
    const result = options.ci?.[index] ?? "passed";
    expect(["passed", "failed", "canceled"].includes(result), "unknown CI fixture result");
    build = db.builds[call.id] = { id: call.id, runId, work, result, policy: policy(db, "check") };
    db.checkResults ??= {};
    db.checkResults[call.id] = structuredClone(build);
    save("ci", call.id);
  }
  expect(
    build.runId === runId && same(build.work, work) && build.policy === policy(db, "check"),
    "CI request reused for different work or check policy",
  );
  return checkResult(checkedBuild(db, db.checkResults?.[call.id]));
}

function originalReview(db, review) {
  const original = db.reviewVerdicts?.[review.source ?? review.id];
  const saved = original && db.reviews[original.id];
  const turn = original && db.turns[original.turnId];
  const { dismissed, ...savedVerdict } = saved ?? {};
  expect(
    original &&
      saved &&
      same(original, savedVerdict) &&
      original.id === original.turnId &&
      same(original.work, review.work) &&
      original.by === review.by &&
      original.agentId === review.agentId &&
      original.result === review.result &&
      original.policy === review.policy &&
      review.turnId === original.turnId &&
      turn &&
      turn.id === original.turnId &&
      turn.role === "reviewer" &&
      turn.runId === original.runId &&
      turn.agent === original.by &&
      turn.agentId === original.agentId &&
      same(turn.work, { patchSet: original.work, policy: original.policy }) &&
      (!db.turnEnds || same(db.turnEnds[turn.id], turn)),
    "review has no matching independent turn and verdict",
  );
  if (review.source) {
    expect(same(db.reviewObservations?.[review.id], review), "review has no matching observation");
  }
  return { ...original, dismissed: Boolean(dismissed || db.reviewDismissals?.[original.id]) };
}

function latestReview(db, work, by) {
  const matches = (item) =>
    same(item.work, work) &&
    item.by === by &&
    item.agentId === actor(db, by) &&
    item.policy === policy(db, "review");
  const latest = records(db.reviewVerdicts).findLast(matches);
  const recorded = records(db.reviews).findLast((item) => !item.source && matches(item));
  expect(latest?.id === recorded?.id, "latest review verdict is missing");
  return latest ? originalReview(db, latest) : undefined;
}

function reviewResult(review) {
  switch (review.result) {
    case "approved":
      return event("approved", { commit: review.work.commit });
    case "changes":
      return event("changes", { commit: review.work.commit, notes: "review requests a fix" });
    case "stuck":
      return event("stuck", { why: "review turn ended without a verdict" });
    default:
      throw new Error("invalid review result");
  }
}

function review(ctx, call) {
  const { db, runId, options, paid, save } = ctx;
  expect(call.input === "check", "unknown review input");
  const work = evidence(db, call.data.commit);
  expect(work.patch && db.change?.status === "open", "review needs an open change request");
  expect(latestBuild(db, work)?.result === "passed", "review requires passing CI for this work");
  const by = call.args.by;
  expect(
    !ctx.job?.args.reviewer || ctx.job.args.reviewer === by,
    "reviewer differs from the accepted job",
  );
  const agentId = actor(db, by);
  const builderId = db.turns[work.patch.turnId]?.agentId;
  expect(agentId && builderId && builderId !== agentId, "builder cannot review its own work");
  let record = db.reviews[call.id];
  if (!record) {
    const prior = latestReview(db, work, by);
    if (!db.turns[call.id] && prior && !prior.dismissed && prior.result !== "stuck") {
      const { dismissed: _dismissed, ...verdict } = prior;
      record = { ...verdict, id: call.id, runId, source: prior.id };
      db.reviewObservations ??= {};
      db.reviewObservations[call.id] = structuredClone(record);
    } else {
      const index = records(db.reviews).filter(
        (item) => item.runId === runId && !item.source,
      ).length;
      const result = options.reviews?.[index] ?? "approved";
      expect(["approved", "changes", "stuck"].includes(result), "unknown review fixture result");
      const reviewPolicy = policy(db, "review");
      const turnId = paid(call, "reviewer", { patchSet: work, policy: reviewPolicy });
      expect(turnId === call.id, "wrong review turn id");
      record = { id: call.id, runId, work, by, agentId, result, turnId, policy: reviewPolicy };
      db.reviewVerdicts ??= {};
      db.reviewVerdicts[call.id] = structuredClone(record);
    }
    db.reviews[call.id] = record;
    save("review", call.id);
  }
  expect(
    record.runId === runId &&
      same(record.work, work) &&
      record.by === by &&
      record.agentId === agentId &&
      record.policy === policy(db, "review"),
    "review request reused for different work or review policy",
  );
  const original = originalReview(db, record);
  expect(
    !original.dismissed && original.id === latestReview(db, work, by)?.id,
    "review verdict is dismissed or superseded",
  );
  return reviewResult(record);
}

function landingResult(merge) {
  switch (merge.status) {
    case "merged":
      return event("landed", { commit: merge.mergedAs });
    case "failed":
      return event("failed", { why: "merge check failed" });
    case "withdrawn":
      return event("withdrawn", { account: "noor" });
    case "replaced":
      return event("replaced", { commit: merge.replacement });
    default:
      throw new Error("delivery is still waiting");
  }
}

function checkApproval(db, work, reviewId, runId, by) {
  expect(latestBuild(db, work)?.result === "passed", "delivery requires current passing CI");
  const approval = db.reviews[reviewId];
  expect(
    approval &&
      same(approval.work, work) &&
      approval.policy === policy(db, "review") &&
      approval.runId === runId &&
      approval.agentId === actor(db, approval.by) &&
      (!by || approval.by === by),
    "delivery has no approval for this work and review policy",
  );
  const original = originalReview(db, approval);
  expect(
    original.result === "approved" &&
      !original.dismissed &&
      original.id === latestReview(db, work, approval.by)?.id,
    "approval is absent, dismissed or superseded",
  );
  return approval;
}

// The next commit only counts as a replacement when every link back to the
// queued patch set has a matching writer request and independently saved turn.
function verifyReplacement(db, merge, change) {
  const next = evidence(db, change.commit);
  expect(
    next.patch &&
      same(next.patch.plan, merge.work.patch.plan) &&
      next.patch.scope === merge.work.patch.scope &&
      next.patch.ticket === merge.work.patch.ticket,
    "replacement belongs to different work",
  );
  expect(change.runId !== merge.runId, "the current run's builder owns its push event");
  const visited = new Set();
  let write = change;
  while (write.commit !== merge.work.commit) {
    expect(!visited.has(write.commit), "replacement has a cyclic commit history");
    visited.add(write.commit);
    expect(
      write.ticket === next.patch.ticket &&
        write.scope === next.patch.scope &&
        same(write.plan, next.patch.plan),
      "replacement crossed different work",
    );
    verifyPush(db, write);
    write = db.pushes[write.parent];
    expect(write, "replacement has no verified parent");
  }
  verifyPush(db, write);
  expect(
    write.receiptId === merge.work.patch.receiptId && write.turnId === merge.work.patch.turnId,
    "replacement does not descend from the queued patch",
  );
}

function deliver(ctx, call) {
  const { db, runId, options, save } = ctx;
  const { commit } = call.data;
  expect(db.change, "delivery needs a change request");
  let merge = db.merges[call.id];
  if (call.input === "observe") {
    merge = records(db.merges).findLast(
      (item) =>
        item.work.commit === commit && ["queued", "merged", "replaced"].includes(item.status),
    );
    expect(merge, "delivery has no verified queue or merge record");
  } else {
    expect(call.input === "ready", "unknown delivery input");
    if (!merge) {
      const work = evidence(db, commit);
      const by = ctx.job?.args.reviewer;
      const approval = records(db.reviews).findLast(
        (item) => item.runId === runId && same(item.work, work) && (!by || item.by === by),
      );
      checkApproval(db, work, approval?.id, runId, by);
      expect(db.change.status === "open", "change request is not open");
      const failed =
        options.deliveryFailed && !records(db.merges).some((item) => item.runId === runId);
      merge = db.merges[call.id] = {
        id: call.id,
        runId,
        work,
        reviewId: approval.id,
        reviewer: approval.by,
        status: "queued",
        outcome: options.withdrawn ? "withdrawn" : failed ? "failed" : "merged",
        mergedAs: null,
      };
      db.change.status = "queued";
      save("queued", call.id);
    }
    expect(merge.runId === runId, "delivery request belongs to another run");
  }
  expect(merge.work.commit === commit, "delivery request reused for different work");
  const change = db.change;
  if (merge.status === "queued" && change.commit !== commit) {
    expect(["queued", "open"].includes(change.status), "changed request is no longer open");
    verifyReplacement(db, merge, change);
    change.status = "open";
    merge.status = "replaced";
    merge.replacement = change.commit;
    save("delivery-ended", call.id);
    return landingResult(merge);
  }
  if (merge.status === "replaced") {
    expect(change.commit === merge.replacement, "replacement is no longer current");
    verifyReplacement(db, merge, change);
    return landingResult(merge);
  }
  const work = evidence(db, commit);
  expect(same(merge.work, work), "delivery request reused for different work");
  if (merge.status === "merged") {
    expect(
      change.status === "merged" && change.mergedAs === merge.mergedAs,
      "delivery's saved merge does not match the host",
    );
  } else if (merge.status === "queued") {
    expect(change.status === "queued", "change request left the queue");
    const by = db.jobs?.[merge.runId]?.args.reviewer ?? merge.reviewer;
    checkApproval(db, work, merge.reviewId, merge.runId, by);
    merge.status = merge.outcome;
    if (merge.status === "merged") {
      merge.mergedAs = "m" + records(db.merges).filter((item) => item.status === "merged").length;
      change.mergedAs = merge.mergedAs;
      change.status = "merged";
    } else {
      change.status = merge.status === "withdrawn" ? "closed" : "open";
    }
    save(merge.status === "merged" ? "merged" : "delivery-ended", call.id);
  }
  return landingResult(merge);
}

export function delivery(ctx, call) {
  if (call.input === "start") return null;
  switch (call.name) {
    case "/packs/fabrika/ci": {
      const checks = {
        observe: (data, id) => ci(ctx, { ...call, input: "observe", data, id }),
        check: (data, id) => ci(ctx, { ...call, input: "check", data, id }),
      };
      const handler = startCi({ checks })[call.input];
      expect(handler, "unknown CI input");
      const result = handler(call.data, call.id);
      if (result.error) throw new Error(result.error.why);
      return result;
    }
    case "/packs/fabrika/review":
      return review(ctx, call);
    case "/packs/fabrika/deliver":
      return deliver(ctx, call);
    default:
      throw new Error("unknown delivery program: " + call.name);
  }
}
