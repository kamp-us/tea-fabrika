// Only native fixtures need signatures here. Every script's contract comes from its source.
// Names stand for schema identities in this trial. They carry no permission.
import { declaration as ci } from "../../../../.kalfa/packs/fabrika/ci.fab.ts";
import { describe } from "./native/program.ts";

function program(spec) {
  return {
    args: {},
    inputs: {},
    events: {},
    outputs: {},
    roles: {},
    settings: {},
    powers: [],
    ...spec,
  };
}

const brief = { brief: "brief" };
const ready = { ...brief, plan: "plan" };
const reason = { why: "text" };
const commit = { commit: "commit" };
const account = { account: "account" };
const ticket = { ticket: "ticket" };
const by = { by: "agent" };
const age = { reviewMaxAge: "duration" };

const config = program({ settings: age });
const changes = program({
  inputs: { watch: { commit: "commit", maxAge: "duration" } },
  events: { observed: commit },
});
const provider = program({
  inputs: { apply: { update: "update" } },
  events: {
    synced: { update: "update", receipt: "receipt" },
    failed: { update: "update", ...reason },
    answer: { answer: "answer" },
  },
});
const factory = {
  "tickets/read_ticket": program({
    args: ticket,
    outputs: { found: brief, missing: reason },
    powers: ["read tickets"],
  }),
  "work/reserve": program({
    args: { work: "text" },
    inputs: { take: brief },
    outputs: { held: brief, busy: reason, failed: reason },
    powers: ["reserve ticket work"],
  }),
  "tickets/assign_ticket": program({
    inputs: { if_empty: brief },
    outputs: { assigned: brief, kept: brief, failed: reason },
    powers: ["assign an unassigned ticket"],
  }),
  "work/read_change_request": program({
    inputs: { read: brief },
    outputs: { absent: brief, open: commit, queued: commit, merged: commit, closed: reason },
    powers: ["read change requests and writer receipts"],
  }),
  "work/plan_work": program({
    args: { ...ticket, ...by },
    inputs: { check: brief, prepare: brief, answer: { choice: "text" } },
    events: { needs_plan: brief, asks: { question: "text" }, ready, blocked: reason },
    powers: ["check plan evidence", "pay a planner", "publish a plan"],
  }),
  "work/check_plan": program({
    inputs: { check: brief },
    outputs: { ready, blocked: reason },
    powers: ["check plan evidence"],
  }),
  "work/edit": program({
    args: { ...ticket, ...by },
    inputs: { write: ready, fix: { notes: "text" } },
    events: { edited: { worktree: "worktree" }, stuck: reason },
    powers: ["pay a builder"],
  }),
  "work/verify": program({
    inputs: { check: { worktree: "worktree" } },
    events: { verified: { checked: "verified worktree" }, failed: reason },
    powers: ["verify a worktree"],
  }),
  "work/push": program({
    args: age,
    inputs: { submit: { checked: "verified worktree" } },
    events: { pushed: commit, stuck: reason },
    roles: { changes },
    powers: ["request a verified push"],
  }),
  ci: program({ ...describe(ci), roles: { changes }, powers: ["read CI", "request a check"] }),
  review: program({
    args: { ...by, ...age },
    inputs: { check: commit },
    events: { approved: commit, changes: { ...commit, notes: "text" }, stuck: reason },
    roles: { changes },
    powers: ["verify a patch set", "pay a reviewer"],
  }),
  deliver: program({
    inputs: { ready: commit, observe: commit },
    events: { landed: commit, failed: reason, replaced: commit, withdrawn: account },
    roles: { changes },
    powers: ["observe delivery", "queue approved work"],
  }),
  listener: program({
    ...changes,
    args: { repo: "text", "min-watch-interval": "duration", "catch-up-every": "duration" },
    powers: ["watch project changes"],
  }),
  "tickets/pending_updates": program({
    events: { pending: provider.inputs.apply },
    powers: ["read pending ticket updates"],
  }),
  "tickets/sync_log": program({
    inputs: { confirm: provider.events.synced, record_failure: provider.events.failed },
    powers: ["record sync results"],
  }),
  "tickets/check_answer": program({
    inputs: { check: provider.events.answer },
    powers: ["verify an answer against an open question"],
  }),
  "tickets/providers/local": program({ ...provider, powers: ["apply a local update"] }),
  "tickets/providers/github": program({
    ...provider,
    args: { repo: "text" },
    powers: ["apply a provider update"],
  }),
};

export const declarations = {
  "@provider": provider,
  "@config": config,
  "@changes": changes,
  "/etc/config": program({ ...config, powers: ["read approved project settings"] }),
  ...Object.fromEntries(
    Object.entries(factory).map(([name, spec]) => ["/packs/fabrika/" + name, spec]),
  ),
};
