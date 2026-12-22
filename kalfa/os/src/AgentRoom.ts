import type { AgentId, ProjectId, Sender } from "@kalfa/identity";
import { TreeRefused } from "@kalfa/kernel";
import type { Ledger } from "@kalfa/ledger";
import { Effect } from "effect";

/** Not built yet: every agent is refused. */
export const agentRooms =
  (
    _ledger: Ledger["Service"],
    _host: { readonly project: ProjectId; readonly sender: typeof Sender.cases.command.Type },
  ) =>
  (_agent: AgentId): Effect.Effect<string, TreeRefused> =>
    Effect.fail(new TreeRefused({ reason: "denied" }));
