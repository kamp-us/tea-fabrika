import type { ProjectId } from "@kalfa/identity";
import type { Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result } from "effect";

import { allows } from "./Access.ts";
import type { Fabsh } from "./Fabsh.ts";
import { deps, help, type InspectHost } from "./Inspect.ts";
import { access } from "./Read.ts";
import { landing, stamp } from "./Send.ts";
import { type layout, TreeChange } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";
import type { installation } from "./Versions.ts";

const room = "bin";
/** Raise it when either program changes what it takes or answers. A saved run opens again only under the version it started with. */
const version = ProgramVersion.make(
  "f21bef490e9166c9725125db3c864ac303094f23d629a36292e65eef529b2b96",
);
const programs = [deps, help];
const entries = programs.map((program) => {
  const { name: registration, declaration } = Program.binding(program);
  return { program, registration, declaration: declaration!, name: declaration!.name };
});

const direct: NonNullable<Fabsh["direct"]> = new Map(
  entries.map(({ registration, declaration }) => [registration, { room, version, declaration }]),
);

/** The programs a project host adds to `/bin`. The host installs them. The project's setup writes `changes` to its tree, so a prompt lists them. */
export const bin = {
  programs,
  versions: new Map<Program.Any, string>(programs.map((program) => [program, version])),
  direct,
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
}): InspectHost => ({
  read: Effect.fnUntraced(function* (metadata, step) {
    const recipient = yield* ProcessLedger.Recipient;
    const senders = Option.getOrUndefined(stamp(metadata.identity))?.senders;
    return yield* ledger
      .transaction((tx) => {
        const at = recipient && landing(tx, recipient);
        const seen = senders && access(tx, project, senders);
        if (at === undefined || !seen || Result.isFailure(seen)) return step(undefined);
        const { view, grants, gate, project: members } = seen.success;
        // The answer becomes an event in the program's own room, so each person and agent who reads that room reads the answer.
        const readers = members.humans.flatMap(({ id }) =>
          [
            undefined,
            ...members.agentsFor(id).map((a) => `agent:${encodeURIComponent(a.id)}` as const),
          ]
            .map(
              (agent) => (room: string) => allows(view, grants, `human:${id}`, room, "read", agent),
            )
            .filter((reads) => reads(at)),
        );
        return step({
          tx,
          programRoom: (registration, version) =>
            version === undefined ? undefined : roomOf(view, registration, version),
          defaults: (registration, version) =>
            candidates(registration, version).find(({ script }) => script)?.script?.contract
              .defaults ?? [],
          select: ({ version, source }) => {
            const listed = source ? candidates(source.registration, version) : [];
            for (const { declaration, script, name: registration } of listed) {
              const uses = script?.contract.uses;
              const room = roomOf(view, registration, version);
              const named = (uses ?? []).flatMap(({ path, requirement }) => [
                ...path.map((s) => roomOf(view, s.program, s.version)),
                ...(requirement._tag === "actor" && requirement.program !== undefined
                  ? [roomOf(view, requirement.program, requirement.version ?? "")]
                  : []),
              ]);
              // The rooms come from the tree. A program it no longer lists there has no room to check, so another build answers.
              if (!declaration || room === undefined || !named.every((at) => at !== undefined))
                continue;
              return Option.some({
                registration,
                version,
                room,
                declaration,
                ...(uses ? { uses, named } : {}),
                ...(script && { defaults: script.contract.defaults }),
              });
            }
            return Option.none();
          },
          // A path names every room above it, and a reader needs them all, as to open it.
          canRead: (rooms) =>
            [...new Set(rooms.flatMap((room) => view.route(room)))].every(
              (room) =>
                Result.isSuccess(gate.check(room, "read")) && readers.every((reads) => reads(room)),
            ),
        });
      })
      .pipe(Effect.orDie);
  }),
});
