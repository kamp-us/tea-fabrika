import { EntryId, type Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Result } from "effect";

import { wire } from "./Defaults.test-support.ts";
import { version } from "./Pack.test-support.ts";
import type { lab } from "./PromptBinding.test-support.ts";
import { type Answers, book } from "./StartLedger.ts";
import { rows } from "./TreeLedger.ts";
import { projectWriter, startup } from "./Writers.ts";

type Lab = Effect.Success<ReturnType<typeof lab>>;
/** What a person reads when a script cannot count on a project process. */
export const words = {
  missing: (name: string) =>
    `Add a summon line for @${name} in /etc/start.fab or supply it with a binding.`,
  taken: (name: string) => `A different process holds @${name}.`,
  down: (name: string) =>
    `@${name} is not running, so this cannot start. Its line is in /etc/start.fab.`,
  unserved: (name: string, step = "p", aspect = "operation") =>
    `Step ${step} needs operation "watch_reviews" version 1 from role "${name}", and @${name} does not serve it. What differs: ${aspect}.`,
  /** What the start file says of the project's own service for a role, when it has more than anybody here knows. */
  parted: (role: string) =>
    `The provider for "${role}" has a part this project does not know: "more".`,
  /** A step needs what no program here serves, so there is nothing that a start line could name. */
  nobody: (script: string, role: string) =>
    `${script} needs "${role}", and this project does not supply it. Nothing was started.`,
};
interface Project {
  readonly project: Lab["project"];
  readonly root: typeof Process.Id.Type;
  readonly place: typeof Process.Place.Type;
}
/** Save that the project read this start file. It starts nothing, so a named process counts as one that is down. */
export const activate = (
  ledger: Ledger["Service"],
  { project, root, place }: Project,
  request: string,
  source: string,
) =>
  Effect.gen(function* () {
    const build = { registration: "/bin/runner", version: version(1) };
    const writer = yield* projectWriter(ledger, project, build);
    yield* writer.transaction((tx) =>
      Result.getOrThrow(
        tx.append(startup, EntryId.make("activated:" + request), {
          type: "activated",
          body: {
            project,
            root,
            place,
            record: {
              _tag: "activated",
              file: { request: EntryId.make(request), deploy: request, source },
            },
          },
        }),
      ),
    );
  });
/**
 * Accept a start file with one line for each of these services, start each one as the project does and save that its line started it. The
 * project's own reading of its start history checks every row. `shortest` is how often it checks at most, in seconds. Each service comes back as `serve` answers it.
 */
export const summon = Effect.fnUntraced(function* (
  f: Pick<Lab, "ledger" | "project" | "root" | "computer" | "kindOf" | "serve">,
  request: string,
  services: Readonly<
    Record<string, readonly [kind?: Parameters<Lab["serve"]>[1], room?: string, shortest?: number]>
  >,
  answers?: Answers,
) {
  const build = { registration: "/bin/runner", version: version(1) };
  const writer = yield* projectWriter(f.ledger, f.project, build);
  const host = { root: f.root, computer: { project: f.project, place: f.computer } };
  const save = (record: Parameters<ReturnType<typeof book>["write"]>[0]) =>
    writer.transaction((tx) => void book(tx, host).write(record));
  const names = Object.keys(services);
  const lines = names.map((name) => "summon listener as " + name);
  const file = { request: EntryId.make(request), deploy: request, source: lines.join("\n") };
  yield* save({ _tag: "activated", file, ...(answers && { answers }) });
  const started: Record<string, Effect.Success<ReturnType<Lab["serve"]>>> = {};
  for (const [i, name] of names.entries()) {
    const [kind = "listener", room = "public", shortest] = services[name]!;
    const { registration, version } = f.kindOf(kind);
    const own = EntryId.make(request + "-" + name);
    const choice = {
      line: lines[i]!,
      number: i + 1,
      name: Process.Name.make(name),
      program: registration,
      version,
      room,
      ...(shortest !== undefined && { args: { shortest: wire(shortest) } }),
      activation: file.request,
      deploy: request,
      request: own,
      bindings: [],
    };
    yield* save({ _tag: "requested", choice });
    const service = yield* f.serve(name, kind, room, undefined, own, shortest);
    const { pid, at } = yield* f.ledger.transaction((tx) => {
      const { life } = Result.getOrThrow(ProcessLedger.registration(tx, choice.name));
      const { pid } = life.started!;
      const facts = Result.getOrThrow(rows(tx, ProcessLedger.streamOf(choice.name)));
      return { pid, at: facts.find((row) => row.id === "started:" + pid)!.arrivedAt };
    });
    yield* save({ _tag: "confirmed", start: { ...choice, id: service.to.id, pid, at } });
    started[name] = service;
  }
  return started;
});
