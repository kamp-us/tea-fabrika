import { readFileSync } from "node:fs";

import { type Declaration, F } from "../../declare.ts";
import { compileEndings } from "../endings/compile.ts";

// Local fixtures for the proposed /bin/deploy contract. They never call a host.
const why = F.text;
export const blockers = { kind: "blockers" };
export const deploy = {
  name: "deploy",
  folder: "/bin",
  args: { candidate: F.text },
  inputs: { decide: { choice: { kind: "planDecision" } }, wait: { blockers } },
  events: {
    conflict: { why, blockers },
    planned: { why, plan: { kind: "plan" } },
    stopped: { why },
    submitted: { request: { kind: "request" } },
  },
};
export const extended = {
  ...deploy,
  inputs: { ...deploy.inputs, drain: { choice: { kind: "drainDecision" } } },
};
export const read = (name: string) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
export const check = (text: string, program: Declaration) =>
  compileEndings("policy", text, { deploy: program }, { candidate: "releaseB" }, {});
export const timedContract = {
  ...extended,
  args: { ...extended.args, "drain-timeout": { kind: "duration" } },
};
