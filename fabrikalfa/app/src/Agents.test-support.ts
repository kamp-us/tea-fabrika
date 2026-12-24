// What a person's computer signs for one agent, and what the project's desk is handed with it.
import { AgentId, AgentName, Change, type ProjectId, Signed, type Signer } from "@kalfa/identity";
import { Effect } from "effect";

/** An ask for one agent, with both of its changes signed by `signer`. */
export const asked = Effect.fnUntraced(function* (
  project: ProjectId,
  signer: Signer<never, never>,
  { id, name, model, effort }: { id: string; name: string; model: string; effort?: string },
) {
  const agent = { id: AgentId.make(id), name: AgentName.make(name) };
  const given = {
    key: signer.key,
    joined: yield* Signed.make(Change.Joined.make({ project, agent }), signer),
    left: yield* Signed.make(Change.Left.make({ project, agent: agent.id }), signer),
  };
  const ask = {
    project,
    ...agent,
    harness: "claude_code",
    model,
    ...(effort === undefined ? {} : { effort }),
  };
  return { given, ask };
});
