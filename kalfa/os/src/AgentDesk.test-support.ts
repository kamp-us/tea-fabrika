// A desk with no agent program behind it, for the laws of the project's checks and of the laptop's lines. It joins and
// leaves through the membership it is given, as the real one does, and says what a law tells it to.
import { AgentId, AgentName, Change, type ProjectId, Signed, type Signer } from "@kalfa/identity";
import { Effect, Schema } from "effect";

import type { AgentDesk } from "./AgentDesk.ts";
import { failure } from "./Send.ts";

const encode = Schema.encodeSync(Signed.Json);
/** What a person's computer sends for one agent: both changes, signed there. */
export const signedPair = Effect.fnUntraced(function* <E>(
  project: ProjectId,
  id: string,
  name: string,
  signer: Signer<E, never>,
  /** Signs the `left` when a law wants another key there. */
  leaver: Signer<E, never> = signer,
) {
  const agent = { id: AgentId.make(id), name: AgentName.make(name) };
  const joined = yield* Signed.make(Change.Joined.make({ project, agent }), signer);
  const left = yield* Signed.make(Change.Left.make({ project, agent: agent.id }), leaver);
  return { ...agent, joined: encode(joined), left: encode(left) };
});

type Ask = Parameters<AgentDesk["summon"]>[2];
type Settings = NonNullable<Effect.Success<ReturnType<AgentDesk["saved"]>>>;
export const standIn = (over: Partial<Pick<AgentDesk, "harnesses" | "takesTurns">> = {}) => {
  /** Each call that got past the project's checks, in order. */
  const calls: { readonly what: "summon" | "stop" | "kill"; readonly ask: Partial<Ask> }[] = [];
  const saved = new Map<AgentId, Settings>();
  const hooks: {
    /** What a summon answers in place of `runs`, once it has joined. */
    answer?: Effect.Success<ReturnType<AgentDesk["summon"]>>;
    before: Effect.Effect<void>;
  } = { before: Effect.void };
  const desk: AgentDesk = {
    harnesses: ["claude_code"],
    takesTurns: false,
    saved: (id) => Effect.sync(() => saved.get(id)),
    summon: Effect.fnUntraced(function* (members, { joined }, ask) {
      calls.push({ what: "summon", ask });
      yield* hooks.before;
      const done = yield* Effect.result(members.submit(joined));
      if (done._tag === "Failure") {
        if (done.failure._tag !== "ChangeRefused")
          return yield* failure("unavailable", done.failure);
        return ["NameTaken", "AgentLeft"].includes(done.failure.reason) ? "changed" : "refused";
      }
      const { harness, model, effort } = ask;
      saved.set(ask.id, { harness, model, ...(effort === undefined ? {} : { effort }) });
      return hooks.answer ?? "runs";
    }),
    end: Effect.fnUntraced(function* (members, { left }, ask, how) {
      calls.push({ what: how, ask });
      yield* hooks.before;
      return yield* members.submit(left).pipe(
        Effect.as("ended" as const),
        Effect.catchTag("ChangeRefused", () => Effect.succeed("refused" as const)),
        Effect.mapError((cause) => failure("unavailable", cause)),
      );
    }),
    ...over,
  };
  return { desk, calls, saved, hooks };
};
