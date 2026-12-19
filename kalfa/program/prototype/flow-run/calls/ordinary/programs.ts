import type { Declarations } from "../../data.ts";
import { F } from "../../declare.ts";
import { registry } from "../fixtures.ts";

export const folder = "/packs/fabrika";
const revisions = { revisions: { kind: "ticket-history" } };
const brief = { brief: { kind: "ticket-snapshot" } };
export const why = { why: F.text };
const notes = { notes: F.text };
const plan = { plan: { kind: "implementation-plan" } };
const work = { work: { kind: "worktree" } };
const checked = { work: { kind: "checked-worktree" } };
const update = { update: { kind: "ticket-update" } };
const synced = { ...update, receipt: { kind: "sync-receipt" } };
const failure = { ...update, ...why };

export const leaves: Declarations = {
  ...registry,
  ticket_history: {
    folder,
    name: "ticket_history",
    args: { ticket: F.ticket },
    inputs: {},
    events: { loaded: revisions, missing: why },
  },
  ticket_brief: {
    folder,
    name: "ticket_brief",
    args: {},
    inputs: { make: revisions },
    events: { ready: brief },
  },
  pending_updates: {
    folder,
    name: "pending_updates",
    args: {},
    inputs: {},
    events: { pending: update },
  },
  sync_issue: {
    folder,
    name: "sync_issue",
    args: {},
    inputs: { apply: update },
    events: { synced, failed: failure },
  },
  sync_log: {
    folder,
    name: "sync_log",
    args: {},
    inputs: { confirm: synced, record_failure: failure },
    events: {},
  },
};

export const buildSteps: Declarations = {
  research: {
    folder,
    name: "research",
    args: { by: F.agent },
    inputs: { study: brief, fix: notes },
    events: { ready: plan, stuck: why },
  },
  implement: {
    folder,
    name: "implement",
    args: { by: F.agent },
    inputs: { write: plan },
    events: { ready: work, stuck: why },
  },
  verify: {
    folder,
    name: "verify",
    args: {},
    inputs: { check: work },
    events: { passed: checked, failed: why },
  },
  push: { ...registry.push!, inputs: { push: checked } },
};
