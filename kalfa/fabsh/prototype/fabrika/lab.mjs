import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
// Local crash rehearsal. The whole project fits in JSON. Only one writer executes at a time.
// The script chooses each step. This host checks the record behind that step's request.
import { isDeepStrictEqual as same } from "node:util";

import { DeliveryId } from "../../../program/src/Step.ts";
import { declarations } from "./catalog.mjs";
import { compile } from "./compile.mjs";
import { delivery } from "./delivery.mjs";
import { run } from "./flow.mjs";
import { checkBuilders } from "./routes.mjs";
import { sources } from "./sources.mjs";
import { work, scope, checkedPlan, verifyPush } from "./work.mjs";

const pack = "/packs/fabrika/";
const ageKey = "@config.reviewMaxAge";
const prices = { planner: 40, builder: 120, reviewer: 30 };
const expect = (condition, reason) => {
  if (!condition) throw new Error(reason);
};
const event = (event, data) => ({ event, data });
const copy = structuredClone;
const records = Object.values;
const expense = (db) => records(db.turns).reduce((sum, turn) => sum + turn.cents, 0);
const release = (db, job) => {
  if (job.claim && same(db.claim, job.claim)) db.claim = null;
};
class Interrupted extends Error {}

export const landArgs = { ticket: 7, planner: "@scribe", builder: "@forge", reviewer: "@scout" };

export function createProject() {
  return {
    ticket: {
      id: 7,
      opening: 1,
      revision: 2,
      requirement: "Add a keyboard-accessible Help link",
      assignee: null,
      assignmentVersion: 0,
      plan: null,
    },
    claim: null,
    version: 0,
    change: null,
    jobs: {},
    active: {},
    turns: {},
    turnEnds: {},
    plans: {},
    pushes: {},
    builds: {},
    reviews: {},
    merges: {},
    receipts: {},
    pending: {},
    access: { read: true, spend: true, write: true, deliver: true, answer: true },
    agents: { "@scribe": "a1", "@forge": "a2", "@scout": "a3" },
    roles: { config: "settings-1", changes: "listener-1" },
    reviewMaxAge: "5 minutes",
    listenerMinSeconds: 60,
    budgetCents: 1000,
  };
}

function seconds(duration) {
  const match = /^(\d+(?:\.\d+)?)\s*(sec|seconds?|min|minutes?|hours?|hrs?|days?|ms)$/.exec(
    duration,
  );
  expect(match, "Invalid review age");
  const unit = match[2];
  return Number(match[1]) * (unit === "ms" ? 0.001 : { s: 1, m: 60, h: 3600, d: 86400 }[unit[0]]);
}

// This rehearsal retains one installed version. It refuses a missing version on replay.
const installed = createHash("sha256").update(JSON.stringify([sources, declarations]));
for (const path of [
  "./reader.mjs",
  "./compile.mjs",
  "./flow.mjs",
  "./lab.mjs",
  "./routes.mjs",
  "./work.mjs",
  "./delivery.mjs",
  "./native/program.ts",
  "./native/work-schemas.ts",
  "../../../../.kalfa/packs/fabrika/ci.fab.ts",
  "../../../../.kalfa/packs/fabrika/work/edit.fab.ts",
  "../../../../.kalfa/packs/fabrika/work/verify.fab.ts",
  "../../../../.kalfa/packs/fabrika/work/push.fab.ts",
]) {
  installed.update(readFileSync(new URL(path, import.meta.url)));
}
const version = installed.digest("hex");

function accept(db, runId, flow, args, options) {
  const roles = {};
  for (const role of Object.keys(flow.roles)) {
    expect(db.roles[role], "Missing role @" + role);
    roles[role] = db.roles[role];
  }
  const agents = {};
  for (const [key, type] of Object.entries(flow.args)) {
    if (type !== "agent") continue;
    const agent = args[key];
    expect(db.agents[agent], "Unresolved agent " + agent);
    agents[agent] = db.agents[agent];
  }
  if (args.reviewer)
    expect(agents[args.builder] !== agents[args.reviewer], "Builder cannot review its own work");
  const settings = {};
  if (roles.config && !Object.hasOwn(args, "reviewMaxAge")) settings[ageKey] = db.reviewMaxAge;
  return {
    runId,
    name: flow.name,
    args: copy(args),
    version,
    settings,
    roles,
    agents,
    settingSource: roles.config
      ? Object.hasOwn(args, "reviewMaxAge")
        ? "argument"
        : (db.settingSource ?? "project default")
      : null,
    options: copy(options),
    claim: null,
    messages: [],
    question: null,
    questionFacts: {},
    ending: null,
    stopped: false,
  };
}

function checkLive(db, job) {
  expect(db.access.read, "No access to the saved ticket");
  expect(job.version === version, "Accepted program version unavailable");
  for (const [role, id] of Object.entries(job.roles)) {
    expect(db.roles[role] === id, "Changed role @" + role);
  }
  for (const [name, id] of Object.entries(job.agents)) {
    expect(db.agents[name] === id, "Agent identity changed " + name);
  }
  if (job.roles.changes) {
    const age = seconds(job.args.reviewMaxAge ?? job.settings[ageKey]);
    expect(age > 0 && age >= db.listenerMinSeconds, "Listener cannot meet the accepted review age");
  }
}

// Ending the old job releases the slot. A bill alone cannot prove the work finished.
// Check the independent result before letting a different job spend against this ticket.
function reconcile(db, runId) {
  for (const [id, pending] of Object.entries(db.pending)) {
    if (pending.runId === runId) continue;
    const turn = db.turns[id];
    expect(turn?.runId === pending.runId && turn?.role === pending.role, "Missing original turn");
    expect(same(db.turnEnds[id], turn), "Recover the earlier work first");
    if (pending.role === "builder" && db.change?.turnId === id) {
      verifyPush(db, db.change);
    } else if (pending.role === "planner" && db.plans["plan:" + id]) {
      const plan = db.plans["plan:" + id];
      expect(
        plan.scope === turn.work.scope && same(plan, db.ticket.plan),
        "Cannot verify earlier plan",
      );
    } else if (pending.role === "reviewer" && db.reviewVerdicts?.[id]) {
      const verdict = db.reviewVerdicts[id];
      expect(
        same(verdict, db.reviews[id]) &&
          same(verdict.work, turn.work.patchSet) &&
          verdict.policy === turn.work.policy &&
          verdict.turnId === id &&
          verdict.by === turn.agent,
        "Cannot verify earlier review",
      );
    } else {
      throw new Error("Recover the earlier work first");
    }
    delete db.pending[id];
  }
}

function requireWork(db, job) {
  checkLive(db, job);
  expect(job.claim && same(job.claim, db.claim), "Reservation changed");
  expect(job.scope === scope(db.ticket), "Ticket work changed");
  reconcile(db, job.runId);
}

function pickup(context, call) {
  const { db, job, runId, save } = context;
  const { brief } = call.data;
  if (call.name === pack + "tickets/read_ticket") {
    if (db.ticket.id !== call.args.ticket) return event("missing", { why: "No such ticket" });
    return event("found", { brief: copy(db.ticket) });
  }
  if (call.input === "start") return null;
  expect(brief && scope(brief) === scope(db.ticket), "Ticket work changed");
  if (call.name === pack + "work/reserve") {
    expect(call.args.work === "land", "Unexpected reservation");
    if (db.claim && db.claim.runId !== runId)
      return event("busy", { why: "Another job holds this work" });
    if (!job.claim) {
      db.claim = { runId, version: ++db.version };
      job.claim = copy(db.claim);
      job.scope = scope(brief);
      save("reserved", call.id);
    }
    expect(same(db.claim, job.claim), "Reservation changed");
    return event("held", { brief });
  }
  requireWork(db, job);
  if (call.name === pack + "tickets/assign_ticket") {
    expect(call.input === "if_empty", "Unknown assignment operation");
    // The project compares the assignment field, independent of discussion edits.
    // Always pass on the current brief, including when somebody else won the race.
    const ticket = db.ticket;
    if (ticket.assignee !== null) return event("kept", { brief: copy(ticket) });
    if (brief.assignee !== null || brief.assignmentVersion !== ticket.assignmentVersion)
      return event("failed", { why: "Assignment changed after pickup" });
    if (!db.access.write) return event("failed", { why: "Cannot assign this ticket" });
    ticket.assignee = "ada";
    ticket.assignmentVersion++;
    ticket.revision++;
    return event("assigned", { brief: copy(ticket) });
  }
  expect(call.name === pack + "work/read_change_request", "Unknown pickup operation");
  expect(!db.unavailable, "Unable to establish change request state");
  const change = db.change;
  if (!change) {
    expect(!records(db.pushes).length, "Missing the change for a known push");
    return event("absent", { brief });
  }
  if (change.status === "closed") return event("closed", { why: "Change was withdrawn" });
  verifyPush(db, change);
  const plan = checkedPlan(db);
  expect(
    change.ticket === brief.id && change.scope === job.scope && plan && same(plan, change.plan),
    "Change belongs to different work",
  );
  // The enclosing job owns this verified brief, including for a first fix on existing work.
  db.active[runId] = { scope: job.scope, plan: copy(plan), commit: change.commit };
  return event(change.status, { commit: change.commit });
}

export function stop(db, runId) {
  const job = db.jobs[runId];
  expect(job, "Unknown job");
  job.stopped = true;
  release(db, job);
}

export function execute(db, runId, request = {}) {
  const trace = [];
  const { crashAt, onSave, answer, name, args, ...options } = request;
  let job = db.jobs[runId];
  function save(label, id) {
    onSave?.(label, id, db);
    if (crashAt === label) throw new Interrupted(label);
  }
  // Each job in this trial has one sender. Follow the actual cause, so a later
  // answer cannot block recovery of earlier unrelated work.
  function questionBehind(call) {
    if (!call.via?.receipt) return call.via?.question ?? null;
    const source = db.receipts[call.via.receipt];
    expect(source?.call.id === call.via.receipt, "Missing cause of a new request");
    return source.question;
  }

  function checkAnswerSource(call) {
    const id = questionBehind(call);
    if (id === null) return;
    expect(
      job.messages.some((message) => message.id === id),
      "Unknown answer",
    );
    expect(db.access.answer, "Answer sender no longer authorized");
  }

  function questionFacts() {
    return {
      plan: copy(db.ticket.plan),
      commit: db.change?.commit ?? null,
      status: db.change?.status ?? null,
      reviewPolicy: db.reviewPolicy ?? 1,
    };
  }

  function checkQuestion(id) {
    expect(same(job.questionFacts[id], questionFacts()), "Work behind the question changed");
  }

  function paid(call, role, work) {
    requireWork(db, job);
    const prior = db.turns[call.id];
    const agent = call.args.by;
    expect(job.agents[agent] && db.agents[agent] === job.agents[agent], "Unbound paid agent");
    const turn = {
      id: call.id,
      runId,
      role,
      agent,
      agentId: job.agents[agent],
      work: copy(work),
      cents: prices[role],
      session: [runId, role, job.agents[agent]].join("/"),
      path: call.path,
      input: call.input,
    };
    if (prior) {
      expect(same(prior, turn), "Paid request changed");
    } else {
      checkAnswerSource(call);
      expect(db.access.spend && db.access.write, "No permission to spend or publish");
      const spent = records(db.turns)
        .filter((t) => t.runId === runId)
        .reduce((n, t) => n + t.cents, 0);
      expect(spent < db.budgetCents, "Budget exhausted");
      db.pending[call.id] = { runId, role };
      db.turns[call.id] = turn;
      save("paid:" + role, call.id);
    }
    // Independent reply from the simulated harness. No commit or bill can replace it.
    if (!db.turnEnds[call.id]) {
      expect(!db.unknownTurn, "Turn outcome unknown");
      db.turnEnds[call.id] = copy(turn);
      save("returned:" + role, call.id);
    }
    expect(same(db.turnEnds[call.id], turn), "Mismatched turn result");
    return call.id;
  }

  function invoke(call) {
    DeliveryId.make(call.id);
    checkLive(db, job);
    const saved = db.receipts[call.id];
    if (saved) {
      expect(same(saved.call, call), "Replayed a different input");
      return copy(saved.result);
    }
    if (call.via?.question && !db.workResults?.[call.id]) {
      checkQuestion(call.via.question);
      if (!db.turns[call.id]) checkAnswerSource(call);
    }
    const ctx = { db, job, runId, options: job.options, save, paid };
    const program = call.name.slice(pack.length);
    let result;
    if (
      [
        "work/plan_work",
        "work/check_plan",
        "work/edit",
        "work/verify",
        "work/push",
        "ci",
        "review",
        "deliver",
      ].includes(program)
    ) {
      if (call.input !== "start") {
        requireWork(db, job);
        if (program === "deliver" && (call.input === "ready" || db.change?.status === "queued"))
          expect(db.access.deliver, "Delivery denied");
        if (
          ["work/edit", "work/verify", "work/push", "work/plan_work"].includes(program) &&
          call.input !== "check"
        )
          expect(db.access.write, "Writing denied");
      }
      result = ["ci", "review", "deliver"].includes(program)
        ? delivery(ctx, call)
        : work(ctx, call);
      if (program === "deliver" && result?.event === "replaced") {
        verifyPush(db, db.change);
        db.active[runId] = { scope: job.scope, plan: checkedPlan(db), commit: db.change.commit };
      }
    } else result = pickup(ctx, call);
    db.receipts[call.id] = {
      call: copy(call),
      result: copy(result),
      question: questionBehind(call),
    };
    if (result?.event !== "edited") delete db.pending[call.id];
    if (program === "work/push" && result?.event === "pushed") delete db.pending[db.change.turnId];
    if (program === "work/verify" && result?.event === "failed")
      delete db.pending[db.edits[call.data.worktree].turnId];
    save("receipt", call.id);
    return result;
  }

  try {
    expect(
      /^[a-zA-Z0-9_-]+$/.test(runId) && !Object.hasOwn(Object.prototype, runId),
      "Invalid run ID",
    );
    const flow = compile(name ?? job?.name ?? pack + "land", sources, declarations);
    if (!job) {
      checkBuilders(flow, declarations);
      job = accept(db, runId, flow, args ?? landArgs, options);
      checkLive(db, job);
      db.jobs[runId] = job;
      save("accepted", runId);
    }
    expect(
      job.name === flow.name && (args === undefined || same(job.args, args)),
      "Different request for same run",
    );
    expect(!job.stopped, "Job stopped");
    checkLive(db, job);
    const answered = answer && job.messages.find((saved) => saved.id === answer.id);
    if (answered) {
      expect(
        db.access.answer && same(answered, answer),
        "Answer retry has different contents or permission",
      );
    } else if (answer) {
      expect(
        db.access.answer &&
          job.question &&
          job.question.id === answer.id &&
          job.question.input === answer.input,
        "No matching open question",
      );
      requireWork(db, job);
      checkQuestion(answer.id);
      const fields = flow.inputs[answer.input];
      expect(
        same(Object.keys(answer.data).sort(), Object.keys(fields).sort()) &&
          Object.values(answer.data).every((v) => typeof v === "string" && v.trim()),
        "Invalid answer",
      );
      job.messages.push(copy(answer));
      job.question = null;
      save("answer", answer.id);
    }
    const result = run(flow, job.args, invoke, {
      runId,
      declarations,
      trace,
      settings: job.settings,
      messages: job.messages,
    });
    if (result.waiting) {
      const id = runId + "/" + (job.messages.length + 1);
      job.questionFacts[id] ??= questionFacts();
      job.question = { id, input: result.waiting };
    }
    if (result.ending) {
      expect(!job.ending || same(job.ending, result.ending), "A saved ending changed");
      job.ending = copy(result.ending);
      release(db, job);
    }
    save("settled", runId);
    return {
      ...result,
      status: result.ending ? "ended" : result.waiting ? "waiting" : "idle",
      question: job.question,
      spent: expense(db),
    };
  } catch (error) {
    return {
      ending: null,
      events: [],
      status: error instanceof Interrupted ? "interrupted" : "held",
      reason: error.message,
      trace,
      question: job?.question ?? null,
      spent: expense(db),
    };
  }
}
