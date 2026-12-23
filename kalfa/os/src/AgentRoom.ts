/** The room an agent lives in, under the person who summoned it. The project makes it, and nobody else can. */
import type { AgentId, ProjectId, Sender } from "@kalfa/identity";
import { TreeRefused } from "@kalfa/kernel";
import type { Ledger, Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Effect, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { current, ownerOf } from "./Access.ts";
import { fold, saver } from "./AccessSetup.ts";
import { access, agentRoom } from "./Read.ts";
import { members, stream, unavailable } from "./TreeLedger.ts";

const denied = () => Result.fail(new TreeRefused({ reason: "denied" }));
const isRefusal = Schema.is(TreeRefused);

/**
 * Answers the room of one agent that is in the project, and makes what is missing of
 * `/users/<person>/agents/<agent>` in one transaction. The person and both names come from the membership history, where
 * that person's own key signed for the agent: the caller only says which agent. The room keeps its id, also for a later
 * agent of the same name. Its person owns it and is the only one who may use it, until they let others in.
 * An agent that is not here and a place that holds anything else get the same refusal, and then nothing is saved.
 */
export const agentRooms = (
  ledger: Ledger["Service"],
  {
    project,
    sender,
  }: { readonly project: ProjectId; readonly sender: typeof Sender.cases.command.Type },
) =>
  Effect.fn("os.agent.room")(function* (id: AgentId) {
    const save = yield* saver(project, sender);
    const answer = yield* ledger
      .transaction((tx) =>
        Result.gen(function* () {
          const { project: now } = yield* members(tx);
          const agent = now.agents.find((one) => one.id === id && one._tag === "summoned");
          if (
            now.id !== project ||
            !current(now, sender) ||
            !agent ||
            !now.agentsFor(agent.human).includes(agent)
          )
            return yield* denied();
          const person = "human:" + agent.human;
          const state = yield* fold(tx, project);
          const write = save(tx);
          // What is there is checked before anything below it is made, so a refusal never follows a save.
          const child = (parent: string, name: string, access: "own" | "inherited") =>
            Result.gen(function* () {
              const { view, grants } = state;
              const old = view.rooms.get(parent)?.entries.get(name);
              if (old) {
                const mode = view.rooms.get(old.id)?.detail.access;
                const theirs = ownerOf(grants, old.id) === person;
                return old.kind === "room" && (theirs || (mode === access && access !== "own"))
                  ? old.id
                  : yield* denied();
              }
              const room = SecureRandom.uuidV4Unsafe();
              const body = {
                _tag: "added",
                parent,
                entry: { kind: "room", id: room, name },
                access,
              } as const;
              yield* view.apply(body);
              write(stream, { type: "changed", body });
              if (access === "inherited") return room;
              // The owner comes last: after it only the person changes who may use the room.
              for (const relation of ["reader", "writer", "user", "owner"])
                write(Permissions.STREAM, {
                  type: relation === "owner" ? "First" : "Write",
                  body: { object: "room:" + room, relation, subject: person },
                });
              return room;
            });
          const home = yield* child("users", agent.human, "own");
          const agents = yield* child(home, "agents", "inherited");
          return yield* child(agents, agent.name, "own");
        }),
      )
      .pipe(Effect.mapError(unavailable));
    return yield* Effect.fromResult(answer).pipe(
      Effect.mapError((cause) => (isRefusal(cause) ? cause : unavailable(cause))),
    );
  });

/**
 * Whether this sender may have an agent work for them in a room, as the grants stand now. They need `use` of the room, and of the
 * agent's own room too: there its person says who may spend their money. By default that is the person alone.
 */
const mayUse = (
  tx: Pick<Transaction, "read" | "head">,
  {
    project,
    room,
    agent: id,
  }: { readonly project: ProjectId; readonly room: string; readonly agent: AgentId },
  sender: Sender,
) => {
  const state = access(tx, project, [sender]);
  if (Result.isFailure(state))
    return state.failure.reason === "unavailable"
      ? Result.fail(state.failure)
      : Result.succeed(false);
  const { project: now, view, gate } = state.success;
  const agent = now.agents.find((one) => one.id === id && now.agentsFor(one.human).includes(one));
  const own = agent && agentRoom(view, agent.human, agent.name);
  const rooms = own === undefined ? [] : [room, own];
  return Result.succeed(
    rooms.length > 0 && rooms.every((at) => Result.isSuccess(gate.check(at, "use"))),
  );
};
export const AgentRooms = { mayUse };
