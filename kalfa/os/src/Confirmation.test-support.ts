import type { JobRequest, PauseRequest } from "@kalfa/kernel";
import { type Ledger } from "@kalfa/ledger";
import { Effect } from "effect";

import { delivery } from "./node.test-support.ts";
import { read } from "./Send.test-support.ts";

export const actions = ["stop", "kill"] as const;
export const job = (
  to: PauseRequest["to"],
  action: JobRequest["action"],
  local: string,
  choice: JobRequest["choice"] = { _tag: "fresh" },
): JobRequest => ({ _tag: "job", name: to.name, to, local: delivery(local), action, choice });
export const line = (input: JobRequest) =>
  input.action + " @" + input.name + (input.choice._tag === "ask" ? "" : " --yes");

export const released = (ledger: Ledger["Service"], name: string) =>
  Effect.repeat(read(ledger, "processes/" + name), {
    until: (rows) => rows.at(-1)?.type === "released",
  });
