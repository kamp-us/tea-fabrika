import { AgentId, AgentName, HumanId, ProjectId } from "@kalfa/identity";
import { Process, Program } from "@kalfa/program";
import { Effect, Option, Result, Schema } from "effect";

import type { Check } from "../ledger.ts";
import { NoSession, Session } from "../values.ts";
import { inputs, handlers, last, Turns, operation } from "./turn.ts";

/** Only public choices may cross the program boundary. */
export const Request = Schema.Struct({
  project: ProjectId,
  name: AgentName,
  harness: Schema.NonEmptyString,
  model: Session.fields.model,
  effort: Session.fields.effort,
});
export const Args = Schema.Struct({ ...Request.fields, human: HumanId, agent: AgentId });
export const Receipt = Schema.Struct({
  agent: AgentId,
  name: Process.Name,
  id: Process.Id,
  pid: Process.Pid,
});
export const Started = Schema.TaggedUnion({
  started: Receipt.fields,
  already_started: Receipt.fields,
});

export class SummonRefused extends Schema.TaggedError<SummonRefused>()("SummonRefused", {
  reason: Schema.Literals([
    "invalid",
    "reserved",
    "occupied",
    "not_started",
    "unconfirmed",
    "conflict",
  ]),
}) {}

const declaration = Program.make("agent", {
  args: Args.fields,
  inputs,
  events: {},
  outputs: { last: last.schema },
  startup: { actions: [] },
  needs: [{ service: Turns, contract: operation }],
});
const implementation = Program.implement(declaration, {
  inputs: handlers,
  outputs: () => Effect.map(last, (last) => ({ last })),
});
const bound = Result.getOrThrow(Program.bind({ declaration, implementation }));

/** Make once and install the same supervised child for every summon. */
export const supervise = (restart: Program.SuperviseOptions<never>["restart"]) =>
  Program.supervise(bound, { restart });

export const nameOf = (human: string, name: string) => {
  if (!Schema.is(HumanId)(human) || !Schema.is(AgentName)(name)) return Option.none();
  return Schema.decodeUnknownOption(Process.Name)(human + "/" + name);
};

/** A process address answers only a live agent, never a session. */
export const whereis = Effect.fn("agents.program.whereis")(function* (
  asker: HumanId,
  address: string,
) {
  if (!address.startsWith("@")) return Option.none();
  const parts = address.slice(1).split("/");
  const name =
    parts.length === 1
      ? nameOf(asker, parts[0] ?? "")
      : parts.length === 2
        ? nameOf(parts[0] ?? "", parts[1] ?? "")
        : Option.none();
  if (Option.isNone(name)) return Option.none();
  const process = yield* Process;
  return Option.filter(
    yield* process.whereis(name.value),
    (live) => live.program === declaration.name,
  );
});

/** Whose session a piece of work runs in, and which job in it. */
export const seat = ({ starter, room, agent, role, job }: typeof Work.Type) => ({
  caller: JSON.stringify([starter, room, agent, role]),
  job,
});
/** The owning host verifies the exact private work on every access. */
export const Work = Schema.Struct({
  starter: HumanId,
  room: Schema.NonEmptyString,
  agent: AgentId,
  role: Schema.NonEmptyString,
  job: Schema.NonEmptyString,
});
export const checkWork = (
  verify: (request: Parameters<Check>[0]) => Effect.Effect<typeof Work.Type, NoSession>,
): Check =>
  Effect.fnUntraced(function* (request) {
    const work = yield* verify(request);
    if (!Schema.is(Work)(work)) return yield* new NoSession();
    return seat(work);
  });
