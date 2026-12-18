import { readFileSync } from "node:fs";

import type { Declarations, Project } from "../data.ts";
import { F } from "../declare.ts";
import { programs } from "../landing/programs.ts";
export const source = (name: string) =>
  readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const folder = "/packs/fabrika";
const brief = { brief: { kind: "ticket-snapshot" } };
const work = { work: { kind: "worktree" } };
const why = { why: F.text };
// Test input. This pairs one operation with its answers. The design has not
// settled how a program declares that relation on a plain input schema.
export const project: Project = {
  tracker: { read: { fields: { ticket: F.ticket }, replies: { found: brief, missing: why } } },
};
export const registry: Declarations = {
  ...programs,
  write: {
    folder,
    name: "write",
    args: { by: F.agent },
    inputs: { write: brief, fix: { notes: F.text } },
    events: { ready: work, stuck: why },
  },
  push: {
    folder,
    name: "push",
    args: { ticket: F.ticket },
    inputs: { push: work },
    events: { pushed: { head: F.commit }, failed: why },
  },
  inspect: {
    folder,
    name: "inspect",
    args: {},
    inputs: { check: brief },
    events: { ready: { report: F.text }, failed: why },
  },
};
