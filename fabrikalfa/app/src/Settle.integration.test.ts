import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ChangeRequest, Check, CodeHost, Errors } from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import { source } from "@kalfa/fabrika";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as deliver from "@kalfa/fabrika/deliver";
import * as read_ticket from "@kalfa/fabrika/tickets/read_ticket";
import * as record_evidence from "@kalfa/fabrika/tickets/record_evidence";
import * as verify_landing from "@kalfa/fabrika/tickets/verify_landing";
import * as reserve from "@kalfa/fabrika/work/reserve";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import { Change, HumanId, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { child, EntryId, EntryName, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import * as Sqlite from "@kalfa/ledger/sqlite";
import {
  AcceptedEdits,
  BranchHosts,
  ChangeHosts,
  QueueHosts,
  Script,
  SendDoor,
  Tree,
} from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { editsOf, gitSettings, repository, write } from "./Changes.test-support.ts";
import { installChanges } from "./Changes.ts";
import {
  computer,
  database,
  key,
  mounted,
  place,
  project,
  read,
  Target,
} from "./CI.test-support.ts";
import { deliveryHost, main, seeder } from "./Delivery.test-support.ts";
import { installDelivery } from "./Delivery.ts";
import { mergesOf } from "./Merges.ts";
import { isWithin } from "./Reservations.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

const poll = Duration.millis(20);
const { propose, push } = changerequest.declaration.inputs;
/** Stands in for the builder: it publishes what it is told. No `push` program exists yet. */
const builder = Program.make("builder", {
  args: {},
  inputs: { go: propose.annotate({ actions: [] }), more: push.annotate({ actions: [] }) },
  events: { opens: Schema.Struct(propose.fields), adds: Schema.Struct(push.fields) },
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
const building = Program.implement(builder, {
  inputs: {
    go: (data) => Program.emit(builder, "opens", data),
    more: (data) => Program.emit(builder, "adds", data),
  },
});
/** Stands in for the project's own script, with the steps of `land` that exist today. */
const script = `from . use builder, changerequest, deliver
from ./work use pickup, settle

args    --ticket --criterion --opening
inputs  go builder.go
        more builder.more
        ready merger.ready
outputs closed { close }
        remaining { remaining }
        rejected { why }

pickup --ticket $ticket as start
builder as builder
changerequest --repository ${repository} --branch fabrikalfa/help --target main as writer
deliver as merger
settle --ticket $ticket --criterion $criterion --opening $opening as after

@start: held       -> held
@start: blocked    -> blocked
@builder: opens    -> @writer.propose
@builder: adds     -> @writer.push
@writer: pushed    -> pushed
@writer: refused   -> refused
@writer: moved     -> moved
@merger: landed    -> @after.landed
@merger: failed    -> failed
@merger: replaced  -> replaced
@merger: withdrawn -> withdrawn
@after: closed     -> closed!
@after: remaining  -> remaining!
@after: rejected   -> rejected!
`;
/** Another person who joins the project, by the key they type with. */
const joined = Effect.fnUntraced(function* (
  file: string,
  device: Effect.Success<ReturnType<typeof key>>,
) {
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(
      RemoteLedger,
      yield* Ledger.pipe(
        Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
      ),
    ),
  );
  const [invite, own, sheet, command] = yield* Effect.all(
    ["invite", "second-device", "second-sheet", "second-command"].map((name) => key(name)),
  );
  const human = HumanId.make("second");
  const brings = { _tag: "newHuman" } as const;
  yield* members.submit(
    yield* Signed.make(
      Change.Invited.make({ project, invite: invite!.key, human, brings }),
      device,
    ),
  );
  yield* members.submit(
    yield* Signed.accept({ project, kind: "human", sheet: sheet!.key }, own!, invite!),
  );
  yield* members.submit(
    yield* Signed.make(
      Change.Granted.make({ project, key: own!.key, kind: "human", invite: invite!.key }),
      device,
    ),
  );
  yield* members.submit(
    yield* Signed.make(Change.Granted.make({ project, key: command!.key, kind: "command" }), own!),
  );
  return Sender.cases.command.make({ key: command!.key, actsFor: human });
}, Effect.scoped);
const text = (value: string) => new TextEncoder().encode(value);
const OUTER = "/packs/fabrika/land_ticket";

/** The pack with the real programs and scripts, and the two stand-ins above. */
const packed = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const real = {
    changerequest,
    deliver,
    "tickets/read_ticket": read_ticket,
    "tickets/record_evidence": record_evidence,
    "tickets/verify_landing": verify_landing,
    "work/reserve": reserve,
    builder: { declaration: builder, implementation: building },
  };
  const scripts = yield* Effect.forEach(["work/pickup.fab", "work/settle.fab"], (path) =>
    Effect.map(fs.readFile(new URL(path, source).pathname), (bytes) => ({ path, bytes })),
  );
  return yield* assemble("fabrika", [
    ...Object.entries(real).map(([path, module], n) => {
      const version = ProgramVersion.make((n + 1).toString(16).repeat(64));
      return { path: path + ".fab.ts", version, load: Effect.succeed({ ...module, version }) };
    }),
    ...scripts,
    { path: "land_ticket.fab", bytes: text(script) },
  ]);
});

/** Each nested script step can reach its parent only at the ten second recheck today (4000), and the ending needs three. */
const eventually = <A, E, R>(
  what: string,
  look: Effect.Effect<A | undefined, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.repeat(Effect.andThen(Effect.sleep("10 millis"), look), {
    until: (found): found is A & {} => found !== undefined,
  }).pipe(
    Effect.timeoutOrElse({
      duration: "45 seconds",
      orElse: () => Effect.die(what + " never came"),
    }),
  );

const scene = Effect.gen(function* () {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const file = dir + "/project.db";
  const seeded = yield* Git.tree(
    Git.empty,
    new Map([[Path.make("seed"), { mode: "100644", content: text("seed") }]]),
  );
  const root = yield* Git.commit({
    tree: seeded.id,
    parents: [],
    author: seeder,
    committer: seeder,
    message: "seed",
  });
  const store = Result.getOrThrow(
    Git.point(Result.getOrThrow(Git.add(seeded.store, root)), Ref.toRef(main), root.id),
  );
  const git = Context.get(yield* Layer.build(Git.layer(store, gitSettings)), Repository);
  const edits = editsOf(git);
  const host = yield* deliveryHost(git, Sqlite.fromNodeSqlite(yield* database(":memory:")));
  yield* host.setRule(".github/**");
  const { local } = host;
  const hosts = Context.make(QueueHosts, host.hosts).pipe(
    Context.add(
      BranchHosts,
      BranchHosts.local(repository, git, Effect.succeed(Context.get(local, CodeHost.CommitWriter))),
    ),
    Context.add(
      ChangeHosts,
      ChangeHosts.local(repository, git, {
        host: Context.get(local, CodeHost.CodeHost),
        patchSets: Context.get(local, Local.PatchSets),
        opener: Effect.succeed(Context.get(local, CodeHost.OpenWriter)),
      }),
    ),
    // The job a request names is its script's own process, and the request comes from a step inside it.
    Context.add(AcceptedEdits, {
      find: (tx, asked) =>
        isWithin(tx, Process.Id.make(asked.job), asked.issuer).pipe(
          Result.mapError(
            () => new Errors.HostUnreadable({ cause: Redacted.make("no process rows") }),
          ),
          Result.flatMap((inside) => (inside ? edits.service.find(tx, asked) : Result.succeedNone)),
        ),
    }),
  );
  const pack = yield* packed;
  const { caller, device } = yield* mounted(file, pack, true);
  const second = yield* joined(file, device!);
  let holder: Ledger["Service"] | undefined;
  const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = holder
          ? Layer.succeed(Ledger, holder)
          : Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
        const layer = Tree.layer({ project, computer: place, senders: [caller] });
        const built = yield* Effect.orDie(Layer.build(layer.pipe(Layer.provide(ledger))));
        return yield* use(Context.get(built, Tree));
      }),
    );
  const tree = Tree.of({
    open: (...args) => reading((at) => at.open(...args)),
    resume: (...args) => reading((at) => at.resume(...args)),
    check: (...args) => reading((at) => at.check(...args)),
  });
  const { changes, delivery, plan } = yield* Effect.gen(function* () {
    const repositoryRow = { repository, poll };
    return {
      changes: yield* installChanges(pack, {
        ...repositoryRow,
        target: Ref.BranchName.make("main"),
        relationships: [
          {
            subject: "program:fabrika/changerequest",
            relation: "pusher",
            object: `branches:${repository}/fabrikalfa/**`,
          },
        ],
      }),
      delivery: yield* installDelivery(pack, {
        ...repositoryRow,
        relationships: [
          { subject: "program:fabrika/deliver", relation: "queuer", object: `queue:${repository}` },
        ],
        ci: [],
      }),
      plan: yield* Script.prepare(pack, "/packs/fabrika", "land_ticket"),
    };
  }).pipe(Effect.provideService(Tree, tree), Effect.provideContext(hosts));

  // Tracker has a Ledger of its own here, since a project file cannot take its check yet (4206). It gets every row the project saves, in
  // the same order, before each call.
  const host2 = tracker();
  const tickets = yield* Ledger.pipe(
    Effect.provide(
      Memory.layer(undefined, [TicketAdmission]).pipe(
        Layer.provide(Layer.succeed(TicketAdmission, host2.admission)),
      ),
    ),
  );
  const copied = new Set<number>();
  const copy = Effect.fnUntraced(function* (from: Ledger["Service"]) {
    const names = ["processes/", "inbox/", "os/deliveries", "os/branch-outcomes"];
    const streams = yield* Effect.forEach(names, (name) => Stream.runCollect(from.streams(name)));
    const rows = yield* Effect.forEach(streams.flat(), (name) =>
      Stream.runCollect(from.read(name, Revision.make(0))),
    );
    for (const row of rows.flat().toSorted((a, b) => a.position - b.position)) {
      if (copied.has(row.position)) continue;
      copied.add(row.position);
      yield* tickets.append(row.stream, row.id, { type: row.type, body: row.body });
    }
  });
  const versionOf = (name: string) =>
    [...plan.versions].find(([program]) => Program.binding(program).name === name)![1];
  /** The request of the step that asks, as the host itself checks and names it. */
  const origin = Effect.fnUntraced(function* (
    opened: Node.ProjectHost,
    room: "tickets" | "work",
    operation: string,
    id: Program.DeliveryId,
    message: Schema.Json,
  ) {
    const registration = `/packs/fabrika/${room}/${operation}`;
    const writer = ProgramVersion.make(versionOf(registration));
    const delivery = yield* ProcessLedger.currentDelivery;
    if (!delivery) return yield* Effect.die("no delivery");
    const { recipient, senders } = yield* opened.bind(registration, writer, id, message);
    const row = yield* opened.ledger.transaction((tx) =>
      Option.getOrThrow(tx.get(InboxLedger.streamOf(delivery.name), EntryId.make(id))),
    );
    const { send, to } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
    const request = { issuer: send.issuer, local: EntryId.make(send.local) };
    const scope = {
      project,
      computer: place,
      room: to.room,
      recipient,
      writer,
      sentAt: row.arrivedAt,
      request,
    };
    yield* copy(opened.ledger);
    const door = SendDoor.of(() =>
      Result.succeed({ project, computer: place, senders, gate: { check: () => Result.void } }),
    );
    return {
      step: delivery.name,
      bound: { ...scope, senders },
      asked: {
        id: Program.DeliveryId.make(child(EntryName.make(request.issuer), request.local)),
        metadata: { identity: { _tag: "stamped", senders }, tickets: { ...scope, operation } },
      },
      live: Context.make(Ledger, tickets).pipe(
        Context.add(SendDoor, door),
        Context.merge(mergesOf(repository)),
      ),
    };
  });
  /** The outermost script a step belongs to: the job. */
  const jobOf = Effect.fnUntraced(function* (ledger: Ledger["Service"], step: string) {
    let name = step;
    for (;;) {
      const [first] = yield* read(ledger, "processes/" + name);
      const { id, parent } = Schema.decodeUnknownSync(Started)(first!.body);
      if (name.startsWith("steps/")) return id;
      name = parent.process;
    }
  });
  const ticketServices = (opened: Node.ProjectHost) =>
    Context.make(read_ticket.ReadTicket, {
      contract: read_ticket.read,
      call: ({ args, id }) =>
        Effect.gen(function* () {
          const wake = { _tag: "@wake", data: {} };
          const at = yield* origin(opened, "tickets", "read_ticket", id, wake);
          const { reading } = yield* host2
            .bind({ ...at.bound, _tag: "read_ticket", args })
            .pipe(Effect.provideContext(at.live));
          return yield* reading.call({ args, ...at.asked });
        }).pipe(Effect.orDie),
    }).pipe(
      Context.add(reserve.Reserve, {
        contract: reserve.reserve,
        call: ({ args, id, brief }) =>
          Effect.gen(function* () {
            const at = yield* origin(opened, "work", "reserve", id, {
              _tag: "take",
              data: { brief: yield* Schema.decodeUnknownEffect(Schema.Json)(brief) },
            });
            const { ticket, revision } = brief;
            const job = {
              id: yield* jobOf(opened.ledger, at.step),
              step: at.step,
              project,
              ticket,
              revision,
            };
            const { reserving } = yield* host2
              .bind({ ...at.bound, _tag: "reserve", args, brief, job })
              .pipe(Effect.provideContext(at.live));
            return yield* reserving.call({ args, brief, ...at.asked });
          }).pipe(Effect.orDie),
      }),
      Context.add(verify_landing.VerifyLanding, {
        contract: verify_landing.verify,
        call: ({ args, id, commit }) =>
          Effect.gen(function* () {
            const message = { _tag: "verify", data: { commit } };
            const at = yield* origin(opened, "tickets", "verify_landing", id, message);
            const service = yield* host2
              .bindLanding({ ...at.bound, _tag: "verify_landing", args, commit })
              .pipe(Effect.provideContext(at.live));
            return yield* service.call({ args, commit, ...at.asked });
          }).pipe(Effect.orDie),
      }),
      Context.add(record_evidence.RecordEvidence, {
        contract: record_evidence.record,
        call: ({ args, id, evidence }) =>
          Effect.gen(function* () {
            const message = { _tag: "record", data: { evidence } };
            const at = yield* origin(opened, "tickets", "record_evidence", id, message);
            const service = yield* host2
              .bindEvidence({ ...at.bound, _tag: "record_evidence", args, evidence })
              .pipe(Effect.provideContext(at.live));
            return yield* service.call({ args, evidence, ...at.asked });
          }).pipe(Effect.orDie),
      }),
    );

  /** One life of the project, with one sender at hand. No prompt is open until a law types. */
  const open = Effect.fnUntraced(function* (who: "first" | "second") {
    const senders = [who === "first" ? caller : second] as const;
    let trusted: Node.QueueingHost | undefined;
    const runner = yield* Node.openWith(
      { file, computer, programs: plan.programs, versions: plan.versions, senders },
      (opened) =>
        Effect.gen(function* () {
          trusted = opened;
          holder = opened.ledger;
          return Context.merge(
            yield* changes.services(opened),
            yield* delivery.services(opened),
          ).pipe(Context.merge(ticketServices(opened)), Context.add(Tree, tree));
        }),
    ).pipe(Effect.provideService(Tree, tree));
    yield* Effect.addFinalizer(() => Effect.sync(() => void (holder = undefined)));
    const { ledger } = trusted!;
    const door = SendDoor.bound(project, place, senders);
    const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
    /** Types the one line that starts the job, in a prompt that is closed again when this ends. */
    const start = (line: string) =>
      Effect.scoped(
        live(
          Effect.gen(function* () {
            const prompt = yield* runner
              .fabsh({
                packs: new Map([["fabrika", pack]]),
                script: () => Effect.succeed(plan.declaration),
              })
              .prompt("/public");
            const imported = yield* prompt.line("from /packs/fabrika use land_ticket");
            if (imported._tag !== "local") return yield* Effect.die(imported);
            const reply = yield* prompt.line(line);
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
    const send = (to: To, id: string, _tag: string, data: Schema.Json) =>
      Effect.map(live(runner.submit(to, Program.DeliveryId.make(id), { _tag, data })), (answer) =>
        expect(answer).toMatchObject({ _tag: "accepted" }),
      );
    /** The commit of the n-th finished publish. */
    const pushed = (n: number) =>
      eventually(
        "push " + n,
        Effect.map(read(ledger, "os/branch-outcomes"), (rows) => {
          const row = rows.filter(({ type }) => type === "answered")[n - 1];
          return row && Schema.decodeUnknownSync(Pushed)(row.body).answer;
        }),
      );
    /** Who asked for each publish. */
    const askers = Effect.map(read(ledger, "os/branch-outcomes"), (rows) =>
      rows.flatMap(({ type, body }) =>
        type === "asked" ? [Schema.decodeUnknownSync(Asked)(body).senders.map(({ id }) => id)] : [],
      ),
    );
    /** The endings the job told, in order. */
    const endings = Effect.fnUntraced(function* (target: typeof Target.Type) {
      const [program, version] = [...plan.versions].find(
        ([each]) => Program.binding(each).name === OUTER,
      )!;
      const { found } = yield* ledger.transaction((tx) => ({
        found: ProcessLedger.publications(tx, { ...target, program, version }),
      }));
      const events = Option.getOrUndefined(yield* found)?.events ?? [];
      return events.flatMap(({ event }) => (event._tag === "ending" ? [event] : []));
    });
    return { start, send, pushed, askers, endings, ledger };
  });
  const rows = Effect.map(
    Stream.runCollect(tickets.read("tracker/" + project, Revision.make(0))),
    (all) => all.map(({ type }) => type),
  );
  /** Files the ticket straight into Tracker's Ledger, as `caller`. */
  const file1 = Effect.gen(function* () {
    const request = {
      issuer: Target.fields.id.make(crypto.randomUUID()),
      local: EntryId.make("f"),
    };
    const senders = [caller] as const;
    const scope = {
      project,
      computer: place,
      room: "public",
      recipient: request.issuer,
      writer: ProgramVersion.make("f".repeat(64)),
      sentAt: 1,
      request,
    };
    const door = SendDoor.of(() =>
      Result.succeed({ project, computer: place, senders, gate: { check: () => Result.void } }),
    );
    const live = Context.make(Ledger, tickets).pipe(Context.add(SendDoor, door));
    const args = { title: "Help link", body: "", criteria: ["code", "screenshot"] };
    const { filing } = yield* host2
      .bind({ ...scope, senders, _tag: "file_ticket", args })
      .pipe(Effect.provideContext(live));
    expect(
      yield* filing.call({
        args,
        id: Program.DeliveryId.make(child(EntryName.make(request.issuer), request.local)),
        metadata: {
          identity: { _tag: "stamped", senders },
          tickets: { ...scope, operation: "file_ticket" },
        },
      }),
    ).toMatchObject({ _tag: "filed", ticket: 1 });
  });
  const passes = (commit: CommitId) =>
    Check.postCheck(repository, commit, { name: Check.CheckName.make("ci"), state: "Passed" }).pipe(
      Effect.provideContext(local),
    );
  return { ...host, edits, open, rows, file: file1, passes, tickets, base: root.id };
});
const Started = Schema.Struct({
  id: Target.fields.id,
  parent: Schema.Struct({ process: Schema.String }),
});
const Asked = Schema.Struct({ senders: Schema.Array(Schema.Struct({ id: Schema.String })) });
const Pushed = Schema.Struct({
  answer: Schema.Struct({ change: ChangeRequest.ChangeNumber, commit: CommitId }),
});

for (const down of [true, false])
  // Plants: end the job when its prompt closes; ask that the starter is among a push's senders; record under a new request at each start.
  it.effect(
    `V8 V10 scenario: a fix another sender answered lands ${down ? "while the project is down" : "with every prompt closed"}, and its evidence is recorded once`,
    () =>
      Effect.gen(function* () {
        const f = yield* scene;
        yield* f.file;
        const line = "land_ticket --ticket 1 --criterion 1 --opening 1 as t1";
        const { to, target, first } = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("first");
            const { to, target } = yield* app.start(line);
            yield* eventually(
              "the reservation",
              Effect.map(
                Stream.runCollect(f.tickets.read("reservations/" + project, Revision.make(0))),
                (all) => all[0],
              ),
            );
            const asker = { job: to.id, turn: "t1" };
            const made = [{ message: "help", edit: write("help", "1") }];
            const commits = yield* f.edits.accept(asker, f.base, made);
            const opened = { title: "Help", description: "", base: f.base, commits };
            yield* app.send(to, "go", "go", { ...asker, ...opened });
            return { to, target, first: yield* app.pushed(1) };
          }),
        );
        // Another sender answers the fix, and nobody has a prompt open from here on.
        const life = Effect.gen(function* () {
          const app = yield* f.open("second");
          const asker = { job: to.id, turn: "t2" };
          const parent = first.commit;
          const made = [{ message: "fix", edit: write("help", "2") }];
          const commits = yield* f.edits.accept(asker, parent, made);
          yield* app.send(to, "more", "more", { ...asker, parent, commits });
          const { commit } = yield* app.pushed(2);
          expect(yield* app.askers).toEqual([["member"], ["second"]]);
          yield* f.passes(commit);
          yield* app.send(to, "ready", "ready", { commit });
          yield* eventually(
            "the queue entry",
            Effect.sync(() => f.entries() || undefined),
          );
          return app;
        });
        const told = Effect.fnUntraced(function* (app: Effect.Success<typeof life>) {
          const [ending] = yield* eventually(
            "the ending",
            Effect.map(app.endings(target), (all) => (all.length ? all : undefined)),
          );
          return ending;
        });
        const end = yield* Effect.scoped(
          Effect.gen(function* () {
            let m1: CommitId | undefined;
            let app;
            if (down) {
              yield* Effect.scoped(life);
              m1 = yield* f.merge;
              app = yield* f.open("first");
            } else {
              app = yield* life;
              expect(yield* f.rows).toEqual(["file"]);
              m1 = yield* f.merge;
            }
            const ending = yield* told(app);
            expect(ending).toMatchObject({
              name: "remaining",
              data: { remaining: { ticket: 1, criteria: [{ id: 2, words: "screenshot" }] } },
            });
            return { m1, ending };
          }),
        );
        const saved = yield* Stream.runCollect(
          f.tickets.read("tracker/" + project, Revision.make(0)),
        );
        expect(saved.map(({ type }) => type)).toEqual(["file", "meet"]);
        const evidence = { kind: "merge", source: repository, reference: end.m1, opening: 1 };
        expect(saved[1]!.body).toMatchObject({ mutation: { criterion: 1, evidence } });
        // One more life of the project tells and records nothing new.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("first");
            yield* Effect.sleep(Duration.times(poll, 10));
            expect(yield* app.endings(target)).toEqual([end.ending]);
          }),
        );
        expect(yield* f.rows).toEqual(["file", "meet"]);
      }).pipe(
        Effect.scoped,
        Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
        TestClock.withLive,
      ),
    180_000,
  );
