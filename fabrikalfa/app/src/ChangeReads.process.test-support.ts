// The project's own process in the whole-run laws of the change read. Node runs this file directly: a fresh runner over the reviewed programs,
// with every host coming from `localPrograms`. One job publishes a change and is stopped, and the next one asks what the ticket has.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { NodeServices } from "@effect/platform-node";
import { RepositoryPath } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import { brief } from "@kalfa/fabrika/tickets/read_ticket";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import * as reserve from "@kalfa/fabrika/work/reserve";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import type { HumanId } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Cause, Context, Effect, Layer, Option, Result, Schema } from "effect";
import { Digest } from "effect/crypto";

import { editsOf, gitSettings, saveNewest, write } from "./Changes.test-support.ts";
import {
  computer,
  database,
  mounted,
  place,
  project,
  publicationsOf,
  read,
  Target,
} from "./CI.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { localPrograms } from "./LocalPrograms.ts";
import { reservations } from "./Reservations.ts";
import { history, unavailable } from "./TicketHistory.ts";

/**
 * What the first job does before it is stopped: ask for a change that the host refuses, publish one, or push a second time as well. `own`: it
 * publishes one and is not stopped, and asks for the change itself while its writer lives.
 */
export const Work = Schema.Literals(["refused", "propose", "push", "own"]);
/** `ask` does all the work and waits for its answer. `back` only comes back after it was killed. */
export const Mode = Schema.Literals(["ask", "back"]);
/** What the job list says of the second job. */
export const Listed = Schema.fromJsonString(
  Schema.Struct({ state: Schema.String, next: Schema.String, waits: Schema.Array(Schema.String) }),
);
export const Seen = Schema.fromJsonString(
  Schema.Struct({ ends: Schema.Array(Schema.Json), listed: Listed.to }),
);
export const BRANCH = "fabrikalfa/tea";
const version = ProgramVersion.make("c".repeat(64));
const text = (value: string) => new TextEncoder().encode(value);

/** The one row that files the ticket, as Tracker saves it. A project file has no Tracker yet, so it is put there by hand: 4206. */
export const filing = (actsFor: string) => {
  const request = { issuer: "00000000-0000-4000-8000-000000000001", local: "file" };
  const id = child(EntryName.make(request.issuer), EntryId.make(request.local));
  const at = { ticket: 1, revision: 1 };
  const body = {
    project,
    computer: place,
    room: "public",
    recipient: request.issuer,
    writer: version,
    sentAt: 1,
    request,
    senders: [{ _tag: "human", id: actsFor }],
    mutation: {
      _tag: "file",
      expected: 0,
      contents: { title: "Tea", body: "", criteria: ["code"] },
    },
    ...at,
    result: { _tag: "filed", ...at },
    pending: { _tag: "create", request: id, ...at },
  };
  return { id, entry: { type: "file", body } };
};
/** What a job's own writer is started with. Left out, the app says all of it. */
export const named = (repository: string) =>
  `--repository ${repository} --branch ${BRANCH} --target main `;
export const first = (started: string) => `from . use changerequest
from ./work use reserve

inputs  take slot.take
        propose writer.propose
        push writer.push
outputs busy { why }
        failed { why }

reserve --work land as slot
changerequest ${started}as writer

@slot: held      -> held
@slot: busy      -> busy!
@slot: failed    -> failed!
@writer: pushed  -> pushed
@writer: refused -> refused
@writer: moved   -> moved
`;
/** Its five lines are the ones that `prepare_change` has. */
const next = `from ./work use read_change_request, reserve

inputs  take slot.take
outputs busy { why }
        failed { why }
        absent { brief }
        open { commit }
        queued { commit }
        merged { commit }
        closed { why }

reserve --work land as slot
read_change_request as change

@slot: held     -> @change.read
@slot: busy     -> busy!
@slot: failed   -> failed!
@change: absent -> absent!
@change: open   -> open!
@change: queued -> queued!
@change: merged -> merged!
@change: closed -> closed!
`;
/** One job that does both: its own step publishes, and lives on while another one reads. */
const own = (repository: string) => `from . use changerequest
from ./work use read_change_request, reserve

inputs  take slot.take
        propose writer.propose
        read change.read
outputs busy { why }
        failed { why }
        absent { brief }
        open { commit }
        queued { commit }
        merged { commit }
        closed { why }

reserve --work land as slot
changerequest --repository ${repository} --branch ${BRANCH} --target main as writer
read_change_request as change

@slot: held      -> held
@slot: busy      -> busy!
@slot: failed    -> failed!
@writer: pushed  -> pushed
@writer: refused -> refused
@writer: moved   -> moved
@change: absent  -> absent!
@change: open    -> open!
@change: queued  -> queued!
@change: merged  -> merged!
@change: closed  -> closed!
`;
const packed = (repository: string) =>
  assemble("fabrika", [
    ...Object.entries({
      changerequest,
      ci,
      deliver,
      review,
      "work/read_change_request": reader,
      "work/reserve": reserve,
    }).map(([path, module]) => ({
      path: path + ".fab.ts",
      version,
      load: Effect.succeed({ ...module, version }),
    })),
    { path: "first.fab", bytes: text(first(named(repository))) },
    { path: "next.fab", bytes: text(next) },
    { path: "own.fab", bytes: text(own(repository)) },
  ]);
const saved = Schema.fromJsonString(Target);
const Started = Schema.Struct({
  id: Process.Id,
  parent: Schema.Struct({ id: Process.Id }),
});

export const eventually = <A, E, R>(what: string, look: Effect.Effect<A | undefined, E, R>) =>
  Effect.repeat(Effect.andThen(Effect.sleep("10 millis"), look), {
    until: (found): found is A & {} => found !== undefined,
  }).pipe(
    Effect.timeoutOrElse({
      duration: "45 seconds",
      orElse: () => Effect.die(what + " never came"),
    }),
  );

/** Holds the ticket for the job by the real rule, over the project's own rows. The host itself would name the request the same way. */
export const holds = ({ ledger }: Node.QueueingHost, actsFor: HumanId) =>
  Context.make(reserve.Reserve, {
    contract: reserve.reserve,
    call: ({ brief, args }) =>
      Effect.gen(function* () {
        const step = (yield* ProcessLedger.currentDelivery)!;
        const [started] = yield* read(ledger, ProcessLedger.streamOf(step.name));
        const { id, parent } = Schema.decodeUnknownSync(Started)(started!.body);
        const answer = yield* ledger.transaction((tx) => {
          const inbox = InboxLedger.streamOf(step.name);
          const row = Option.getOrThrow(tx.get(inbox, EntryId.make(step.id)));
          const { send, to } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
          const origin = {
            project,
            computer: place,
            room: to.room,
            recipient: id,
            writer: version,
            sentAt: row.arrivedAt,
            request: { issuer: send.issuer, local: EntryId.make(send.local) },
            senders: [{ _tag: "human", id: actsFor }] as const,
          };
          const { ticket, revision } = brief;
          const job = { id: parent.id, step: step.name, project, ticket, revision };
          const { take } = reservations((inside, { stream, id, ...entry }) =>
            Result.mapBoth(inside.append(stream, id, entry), {
              onFailure: unavailable,
              onSuccess: () => undefined,
            }),
          );
          return Result.getOrThrow(
            take(tx, { origin, brief, job, work: args.work }, () => Result.void),
          );
        });
        return answer;
      }).pipe(Effect.orDie),
  });

const run = Effect.fnUntraced(function* (
  mode: typeof Mode.Type,
  root: string,
  hosts: Place,
  base: string,
  work: typeof Work.Type,
  /** The project's repository name in this life. The scripts and the saved rows keep the name of the place. */
  repository: Place["repository"],
) {
  const inside = (name: string) => `${root}/${name}`;
  /** The file appears whole. */
  const tell = (name: string, value: unknown) => {
    writeFileSync(inside(name + ".part"), JSON.stringify(value));
    renameSync(inside(name + ".part"), inside(name));
  };
  const wait = (name: string) =>
    Effect.repeat(Effect.sleep("10 millis"), { until: () => existsSync(inside(name)) });
  const pack = yield* packed(hosts.repository);
  const file = inside("project.db");
  const { caller } = yield* mounted(file, pack, mode === "ask");
  const senders = [caller] as const;
  // A prepared script reads its room again when it is started. Nobody else can open the file while the runner has it, so the runner's own
  // ledger is read from then on.
  let ledger: Ledger["Service"] | undefined;
  const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const from = ledger
          ? Layer.succeed(Ledger, ledger)
          : Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
        const layer = Tree.layer({ project, computer: place, senders }).pipe(Layer.provide(from));
        return yield* use(Context.get(yield* Effect.orDie(Layer.build(layer)), Tree));
      }),
    );
  const tree = Tree.of({
    open: (...args) => reading((at) => at.open(...args)),
    resume: (...args) => reading((at) => at.resume(...args)),
    check: (...args) => reading((at) => at.check(...args)),
  });
  const git = Context.get(
    yield* Layer.build(Git.layer({ path: hosts.git, settings: gitSettings })),
    Repository,
  );
  const edits = editsOf(git);
  const { installed, plans } = yield* Effect.gen(function* () {
    return {
      installed: yield* localPrograms(
        pack,
        { ...hosts, repository },
        [
          {
            subject: "program:fabrika/changerequest",
            relation: "pusher",
            object: `branches:${repository}/fabrikalfa/**`,
          },
          { subject: "program:fabrika/deliver", relation: "queuer", object: `queue:${repository}` },
        ],
        // Nobody asks it for a review.
        undefined,
      ),
      plans: {
        first: yield* Script.prepare(pack, "/packs/fabrika", "first"),
        next: yield* Script.prepare(pack, "/packs/fabrika", "next"),
        own: yield* Script.prepare(pack, "/packs/fabrika", "own"),
      },
    };
  }).pipe(Effect.provideService(Tree, tree));
  const known = new Map<string, readonly [Program.Any, string]>();
  for (const [program, at] of [
    ...installed.versions,
    ...plans.first.versions,
    ...plans.next.versions,
    ...plans.own.versions,
  ])
    if (!known.has(Program.binding(program).name))
      known.set(Program.binding(program).name, [program, at]);

  const runner = yield* Node.openWith(
    {
      file,
      computer,
      programs: [...known.values()].map(([program]) => program),
      versions: new Map(known.values()),
      senders,
    },
    (host) => {
      ledger = host.ledger;
      return Effect.map(installed.services(host), (services) =>
        services.pipe(Context.merge(holds(host, caller.actsFor)), Context.add(Tree, tree)),
      );
    },
  ).pipe(Effect.provideService(Tree, tree));
  const held = ledger ?? (yield* Effect.die("installer missing"));
  const door = SendDoor.bound(project, place, senders);
  const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
  /** Types the one line that starts a job, in a prompt that is closed again when this ends. */
  const start = (name: keyof typeof plans) =>
    Effect.scoped(
      live(
        Effect.gen(function* () {
          const prompt = yield* runner
            .fabsh({
              packs: new Map([["fabrika", pack]]),
              script: () => Effect.succeed(plans[name].declaration),
            })
            .prompt("/public");
          const imported = yield* prompt.line("from /packs/fabrika use " + name);
          if (imported._tag !== "local") return yield* Effect.die(imported);
          const reply = yield* prompt.line(name + " as " + name + "_job");
          if (reply._tag !== "accepted") return yield* Effect.die(reply);
          const sent = (yield* runner.find()).find(
            ({ decision }) => decision._tag === "accepted" && decision.entry === reply.entry,
          )!;
          const step = yield* eventually("the start", runner.step(sent.send));
          if (step.result._tag !== "started") return yield* Effect.die(step.result);
          const { to } = step.result;
          return { to, target: Target.make({ name: to.name, id: to.id, owner: step.to.id }) };
        }),
      ),
    );
  type To = Effect.Success<ReturnType<typeof start>>["to"];
  const send = Effect.fnUntraced(function* (to: To, id: string, message: Schema.Json) {
    const { _tag } = yield* live(runner.submit(to, Program.DeliveryId.make(id), message));
    if (_tag !== "accepted") return yield* Effect.die(`${id}: ${_tag}`);
  });
  /** The endings the job that asks told. An event of the script itself is one, and so is the bare end after a refusal. */
  const ends = (target: typeof Target.Type, name: "next" | "own" = "next") => {
    const [program, at] = known.get("/packs/fabrika/" + name)!;
    return Effect.map(publicationsOf(held, program, at).events(target), (rows) =>
      rows.flatMap(({ event }) => (event._tag === "event" ? [] : [event])),
    );
  };
  /** The second job, as a person who opens the job list sees it. A list that is asked for in the middle of a save is asked for again. */
  const listed = eventually(
    "the job in the list",
    Effect.scoped(
      live(
        Effect.gen(function* () {
          const prompt = yield* runner.fabsh({ packs: new Map() }).prompt("/public");
          const { inspect } = yield* prompt.display;
          if (!inspect) return yield* Effect.die("missing inspection");
          const { jobs } = yield* inspect("next_job");
          return jobs[0];
        }),
      ),
    ).pipe(Effect.catchTag("SendFailed", () => Effect.void)),
  );
  if (mode === "ask") {
    const { id, entry } = filing(caller.actsFor);
    yield* held.append("tracker/" + project, id, entry);
    const about = yield* held.transaction((tx) =>
      Result.getOrThrow(history(tx, { project, computer: place }))
        .revisions.get(1)!
        .get(1)!,
    );
    const take = {
      _tag: "take",
      data: Schema.encodeSync(Schema.Struct({ brief }))({ brief: about }),
    };
    const { to, target } = yield* start(work === "own" ? "own" : "first");
    yield* send(to, "take", take);
    yield* eventually(
      "the reservation",
      Effect.map(read(held, "reservations/" + project), (rows) => rows[0]),
    );
    const answers = (count: number) =>
      eventually(
        "answer " + count,
        Effect.map(read(held, "os/branch-outcomes"), (rows) => {
          const row = rows.filter(({ type }) => type === "answered")[count - 1];
          return row && (row.body as { answer: { _tag: string; commit?: string } }).answer;
        }),
      );
    const asker = { job: to.id, turn: "1" };
    const on = CommitId.make(base);
    // Refused: the edit is saved, but its repository does not hold the commit it was made on.
    const parent = work === "refused" ? CommitId.make("d".repeat(40)) : on;
    const tea = [{ message: "Add tea", edit: write("tea", "1") }];
    const commits = yield* edits.accept(asker, on, tea, parent);
    yield* saveNewest(held, edits);
    yield* send(to, "propose", { _tag: "propose", data: { ...asker, base: parent, commits } });
    const proposed = yield* answers(1);
    tell("proposed", proposed);
    if (work === "own") {
      yield* send(to, "read", { ...take, _tag: "read" });
      yield* eventually(
        "the ending",
        Effect.map(ends(target, work), (all) => all[0]),
      );
      tell("told", yield* ends(target, work));
      return yield* Effect.never;
    }
    yield* wait("push");
    if (work === "push") {
      const more = [{ message: "More tea", edit: write("tea", "2") }];
      const head = CommitId.make(proposed.commit!);
      const again = { ...asker, turn: "2" };
      const ids = yield* edits.accept(again, head, more);
      yield* saveNewest(held, edits);
      const data = { ...again, parent: head, commits: ids };
      yield* send(to, "push", { _tag: "push", data });
      tell("pushed", yield* answers(2));
    }
    const killed = yield* Effect.scoped(
      live(
        Effect.flatMap(runner.fabsh({ packs: new Map() }).prompt("/public"), (prompt) =>
          prompt.line("kill @first_job --yes"),
        ),
      ),
    );
    if (killed._tag !== "ending") return yield* Effect.die(killed);
    yield* eventually(
      "the end of the first job",
      Effect.map(read(held, ProcessLedger.streamOf(to.name)), (rows) =>
        rows.find(({ type }) => type === "released"),
      ),
    );
    tell("stopped", null);
    yield* wait("go");
    const asks = yield* start("next");
    tell("target", asks.target);
    yield* send(asks.to, "take-again", take);
    // The reader was told that the code host gives no answer, and only that.
    const why = '"why":[{"_tag":"host"}]';
    const reads = Process.Name.make(`flow/${asks.to.id}/1`);
    yield* eventually(
      "the wait",
      Effect.map(read(held, InboxLedger.streamOf(reads)), (rows) =>
        rows.find(({ body }) => JSON.stringify(body).includes(why)),
      ),
    );
    const [step] = yield* read(held, ProcessLedger.streamOf(reads));
    const journal = `journal/${reads}#${Schema.decodeUnknownSync(Started)(step!.body).id}`;
    yield* eventually(
      "the saved wait",
      Effect.map(read(held, journal), (rows) =>
        rows.find(({ type, body }) => type === "applied" && JSON.stringify(body).includes(why)),
      ),
    );
    tell("waiting", yield* listed);
    return yield* Effect.never;
  }
  const target = Schema.decodeUnknownSync(saved)(readFileSync(inside("target"), "utf8"));
  yield* eventually(
    "the ending",
    Effect.map(ends(target), (all) => all[0]),
  );
  // A second one would come by now.
  yield* Effect.sleep("1 second");
  tell("seen", { ends: yield* ends(target), listed: yield* listed });
});

if (import.meta.main) {
  const [mode, root = "", place, base = "", work, name = ""] = process.argv.slice(2);
  await Effect.runPromise(
    run(
      Schema.decodeUnknownSync(Mode)(mode),
      root,
      Schema.decodeUnknownSync(Schema.fromJsonString(Place))(place),
      base,
      Schema.decodeUnknownSync(Work)(work),
      RepositoryPath.RepositoryPath.make(name),
    ).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          writeFileSync(root + "/error", Cause.pretty(cause));
        }),
      ),
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
}
