// Throwaway stage declarations. Each answers its own input. Startup is separate.
import type { Declarations } from "../../data.ts";
import { F } from "../../declare.ts";
import { project, registry } from "../fixtures.ts";

const folder = "/packs/fabrika";
const brief = project.tracker!.read!.replies.found!;
const plan = { plan: { kind: "implementation-plan" } };
const work = { work: { kind: "worktree" } };
const checked = { work: { kind: "checked-worktree" } };
const why = { why: F.text };
const notes = { notes: F.text };
const by = { by: F.agent };

// These fixtures stand in for the declarations of the four inner programs.
// Reply names belong to individual input schemas in the proposed TypeScript API.
export type Stages = Readonly<
  Record<
    string,
    Declarations[string] & {
      readonly answers: Readonly<Record<string, readonly string[]>>;
    }
  >
>;
export const stages = {
  research: {
    folder,
    name: "research",
    args: by,
    inputs: { study: brief, fix: notes },
    events: { ready: plan, stuck: why },
    answers: { study: ["ready", "stuck"], fix: ["ready", "stuck"] },
  },
  implement: {
    folder,
    name: "implement",
    args: by,
    inputs: { write: plan },
    events: { ready: work, stuck: why },
    answers: { write: ["ready", "stuck"] },
  },
  verify: {
    folder,
    name: "verify",
    args: {},
    inputs: { check: work },
    events: { passed: checked, failed: why },
    answers: { check: ["passed", "failed"] },
  },
  push: {
    folder,
    name: "push",
    args: { ticket: F.ticket },
    needs: ["github"],
    inputs: { push: checked },
    events: { pushed: { head: F.commit }, failed: why },
    answers: { push: ["pushed", "failed"] },
  },
} as const satisfies Stages;
export const services = { ...project, github: {} };
export const pack = { ...registry, ...stages };
