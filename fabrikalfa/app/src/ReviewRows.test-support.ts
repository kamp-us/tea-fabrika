// A saved review, written here by hand: what was read for it, and the check that its verdict is published as.
import { Build } from "@kalfa/ci";
import { ChangeRequest } from "@kalfa/codehost";
import { CommitId } from "@kalfa/git/CommitId";
import { AgentId, AgentName, HumanId, Sender } from "@kalfa/identity";
import { EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";

import { Asked, type Basis } from "./ReviewRows.ts";
import { versionOf } from "./RoleBriefs.test-support.ts";

export const commitOf = (digit: string) => CommitId.make(digit.repeat(40));
export const agentOf = (id: string, name = "scout") =>
  Sender.cases.agent.make({
    id: AgentId.make(id),
    name: AgentName.make(name),
    actsFor: HumanId.make("ada"),
  });
const line = { state: "open", version: 1, opening: 1, evidence: [] } as const;
export const basis: Basis = {
  commit: commitOf("1"),
  base: [commitOf("0")],
  ticket: {
    ticket: 7,
    revision: 3,
    author: { _tag: "human", id: HumanId.make("ada") },
    title: "Tea",
    titleVersion: 1,
    body: "Make tea",
    bodyVersion: 1,
    criteria: [{ id: 1, words: "It is warm", ...line }],
    status: "triage",
    assignmentVersion: 1,
    links: [],
    plan: {
      source: "planner",
      version: "v1",
      inputs: "inputs",
      result: "result",
      parts: [{ text: "Boil water." }],
      corrections: [{ text: "Use the small pot." }],
      project: "sample",
      ticket: 7,
      accepted: 2,
      request: { issuer: "someone", local: "plan" },
    },
  },
  jobs: [Build.JobName.make("test"), Build.JobName.make("lint")],
  build: Build.buildFor(Build.RequestId.make("build")),
  outside: 0,
  brief: versionOf("You review."),
};
export const turn = (request: string, more: Partial<Asked> = {}) =>
  Asked.make({
    request: EntryId.make(request),
    step: Process.Id.make("00000000-0000-4000-8000-000000000021"),
    job: Process.Id.make("00000000-0000-4000-8000-000000000020"),
    version: 1,
    agent: agentOf("scout"),
    change: ChangeRequest.ChangeNumber.make(4),
    reference: "turn-" + request,
    basis,
    ...more,
  });

const read = [
  "Commit: " + "1".repeat(40),
  "Ticket 7, revision 3. Plan 2, with 1 correction.",
  "Passing jobs: test, lint",
].join("\n");
/** The checks of the three ends, letter by letter as the ticket has them. */
export const texts = {
  approved: { state: "Passed", summary: "Approved by scout, for ada.\n" + read },
  changes: {
    state: "Failed",
    summary:
      "Changes requested by scout, for ada. 2 notes.\n" +
      read +
      "\n\n## Note\n\nToo cold.\n\n## Note\n\nNo cup.",
  },
  unclear: {
    state: "Failed",
    summary: "No verdict. The reviewer's answer was not in the asked form, so nothing was judged.",
  },
} as const;
