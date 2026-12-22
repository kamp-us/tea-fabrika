import type { ProjectId } from "@kalfa/identity";
import type { Ledger, Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result } from "effect";

import { allows } from "./Access.ts";
import type { Fabsh } from "./Fabsh.ts";
import { deps, help, type InspectHost } from "./Inspect.ts";
import { access } from "./Read.ts";
import { landing, stamp } from "./Send.ts";
import { changes, layout, TreeChange } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";
import type { installation } from "./Versions.ts";

const room = "bin";
/** Raise it when either program changes what it takes or answers. A saved run opens again only under the version it started with. */
const version = ProgramVersion.make(
  "cb6f1cac01908ee7bed043da89edc2c5a1c658f2926ff0edc858aaa7ecb025db",
);
const programs = [deps, help];
const entries = programs.map((program) => {
  const { name: registration, declaration } = Program.binding(program);
  return { program, registration, declaration: declaration!, name: declaration!.name };
});

/** The programs a project host adds to `/bin`. The host installs them. The project's setup writes `changes` to its tree, so a prompt lists them. */
export const bin = {
  programs,
  versions: new Map<Program.Any, string>(programs.map((program) => [program, version])),
  direct: new Map(
    entries.map(({ registration, declaration }) => [registration, { room, version, declaration }]),
  ) satisfies NonNullable<Fabsh["direct"]>,
  changes: entries.map(({ name }) =>
    TreeChange.cases.added.make({ parent: room, entry: { kind: "program", name, id: version } }),
  ),
};

type View = ReturnType<typeof layout>["view"];
/** The room that lists this exact version of a registration now, by the names in its path. */
const roomOf = (view: View, registration: string, version: string) => {
  const names = registration.split("/").slice(1);
  const name = names.pop();
  let at = "root";
  for (const part of names) {
    const next = view.rooms.get(at)?.entries.get(part);
    if (next?.kind !== "room") return;
    at = next.id;
  }
  const entry = name === undefined ? undefined : view.rooms.get(at)?.entries.get(name);
  return entry?.kind === "program" && entry.id === version ? at : undefined;
};

/** What `help` and `deps` read on a project host: the installed programs, the project's tree and its access rules. */
export const inspectHost = ({
  ledger,
  project,
  candidates,
}: {
  readonly ledger: Ledger["Service"];
  readonly project: ProjectId;
  readonly candidates: ReturnType<typeof installation>["candidates"];
}): InspectHost => {
  const read = <A, E>(step: (tx: Transaction) => Result.Result<A, E>) =>
    ledger.transaction(step).pipe(Effect.flatMap(Effect.fromResult), Effect.orDie);
  const listed = (tx: Transaction) =>
    Result.gen(function* () {
      const state = layout();
      for (const row of yield* changes(tx)) yield* state.advance(row, project);
      return state.view;
    });
  return {
    ledger,
    programRoom: (registration, version) =>
      read((tx) =>
        Result.map(listed(tx), (view) =>
          Option.fromUndefinedOr(
            version === undefined ? undefined : roomOf(view, registration, version),
          ),
        ),
      ),
    select: ({ version, source }) =>
      read((tx) =>
        Result.gen(function* () {
          const found = source && candidates(source.registration, version)[0];
          if (!found?.declaration) return Option.none();
          const { declaration, script, name: registration } = found;
          const uses = script?.contract.uses;
          const view = yield* listed(tx);
          const room = roomOf(view, registration, version);
          const named = (uses ?? []).flatMap(({ path, requirement }) => [
            ...path.map((s) => roomOf(view, s.program, s.version)),
            ...(requirement._tag === "actor" && requirement.program !== undefined
              ? [roomOf(view, requirement.program, requirement.version ?? "")]
              : []),
          ]);
          // The rooms come from the tree. A program it no longer lists there has no room to check.
          if (room === undefined || !named.every((at) => at !== undefined)) return Option.none();
          return Option.some({
            registration,
            version,
            room,
            declaration,
            ...(uses ? { uses, named } : {}),
          });
        }),
      ),
    canRead: Effect.fnUntraced(function* (metadata, room) {
      const recipient = yield* ProcessLedger.Recipient;
      const senders = Option.getOrUndefined(stamp(metadata.identity))?.senders;
      if (!recipient || !senders) return false;
      return yield* read((tx) =>
        Result.gen(function* () {
          const at = landing(tx, recipient);
          if (at === undefined) return false;
          const { view, grants, gate, members } = yield* access(tx, project, senders);
          if (Result.isFailure(gate.check(room, "read"))) return false;
          // The answer becomes an event in the program's own room, so each person and agent who reads that room reads the answer.
          return members.humans.every(({ id }) => {
            const reads = (at: string, agent?: `agent:${string}`) =>
              allows(view, grants, `human:${id}`, at, "read", agent);
            const agents = members
              .agentsFor(id)
              .map((agent) => `agent:${encodeURIComponent(agent.id)}` as const);
            return [undefined, ...agents].every((agent) => !reads(at, agent) || reads(room, agent));
          });
        }),
      );
    }),
  };
};
