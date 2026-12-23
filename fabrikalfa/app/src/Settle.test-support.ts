// What the laws of settling a ticket share: a real project file with two people, the decided `pickup` and `settle` scripts, and the ticket host
// as the app installs it. `scene` adds the real `changerequest` and `deliver`, on a code host over a Git store in memory. `projectAt` opens
// the same file without them, also in a process of its own.
import { ChangeRequest, Check, CodeHost, Errors } from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import { source } from "@kalfa/fabrika";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as deliver from "@kalfa/fabrika/deliver";
import * as assign_ticket from "@kalfa/fabrika/tickets/assign_ticket";
import * as file_ticket from "@kalfa/fabrika/tickets/file_ticket";
import * as read_ticket from "@kalfa/fabrika/tickets/read_ticket";
import * as record_evidence from "@kalfa/fabrika/tickets/record_evidence";
import * as verify_landing from "@kalfa/fabrika/tickets/verify_landing";
import * as check_plan from "@kalfa/fabrika/work/check_plan";
import * as reserve from "@kalfa/fabrika/work/reserve";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import { Change, HumanId, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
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
import { ProcessLedger } from "@kalfa/program/ledger";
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
  type Scope,
} from "effect";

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
import { isWithin } from "./Reservations.ts";
import { hold, losing } from "./Tickets.test-support.ts";
import { ticketHosts } from "./Tickets.ts";
import { tracker } from "./Tracker.ts";

export const poll = Duration.millis(20);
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

/** The pack with the real programs and scripts, the two stand-ins above, and one script more that hands on what its steps were told. */
const packed = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const real = {
    changerequest,
    deliver,
    "tickets/assign_ticket": assign_ticket,
    "tickets/file_ticket": file_ticket,
    "tickets/read_ticket": read_ticket,
    "tickets/record_evidence": record_evidence,
    "tickets/verify_landing": verify_landing,
    "work/check_plan": check_plan,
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
    { path: "hold.fab", bytes: text(hold) },
  ]);
});

/** Each nested script step can reach its parent only at the ten second recheck today (4000), and the ending needs three. */
export const eventually = <A, E, R>(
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

const PACK = "/packs/fabrika/";
/** The scripts a person here can start, by their path in the pack. */
const typed = ["land_ticket", "work/settle", "hold"] as const;
type Typed = (typeof typed)[number];
type Pack = Effect.Success<typeof packed>;
/** What a life of the project has beside its ticket host. */
type More = (host: Node.PayingHost) => Effect.Effect<Context.Context<never>, never, Scope.Scope>;
/** What stands between the project and its ticket host, and between its ticket host and a job. */
export interface Between {
  readonly host?: (host: Node.PayingHost) => Node.PayingHost;
  readonly services?: (given: Context.Context<never>) => Context.Context<never>;
}

/** The project in one file, which one life at a time has open. */
export const projectAt = Effect.fnUntraced(function* (
  file: string,
  pack: Pack,
  caller: Sender,
  more: More = () => Effect.succeed(Context.empty()),
) {
  let holder: Ledger["Service"] | undefined;
  const onFile = <A, E, R>(use: Effect.Effect<A, E, R>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const ledger = holder
          ? Layer.succeed(Ledger, holder)
          : Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
        return yield* use.pipe(Effect.provide(ledger));
      }),
    );
  const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const layer = Tree.layer({ project, computer: place, senders: [caller] });
      return yield* use(Context.get(yield* Effect.orDie(Layer.build(layer)), Tree));
    }).pipe(onFile, Effect.orDie);
  const tree = Tree.of({
    open: (...args) => reading((at) => at.open(...args)),
    resume: (...args) => reading((at) => at.resume(...args)),
    check: (...args) => reading((at) => at.check(...args)),
  });
  const programs = new Map<string, readonly [Program.Any, string]>();
  for (const path of typed) {
    const at = (PACK + path).lastIndexOf("/");
    const name = (PACK + path).slice(at + 1);
    const script = yield* Script.prepare(pack, (PACK + path).slice(0, at), name).pipe(
      Effect.provideService(Tree, tree),
    );
    // A script that is also a step of another one is installed once.
    for (const [program, version] of script.versions) {
      const { name } = Program.binding(program);
      if (!programs.has(name)) programs.set(name, [program, version]);
    }
  }
  const files = yield* pack
    .inspect(PACK + "tickets", "file_ticket")
    .pipe(Effect.flatMap(pack.resolve), Effect.provideService(Tree, tree));
  programs.set(PACK + "tickets/file_ticket", [files.program, files.version]);

  /** One life of the project, with one sender at hand. No prompt is open until a law types. */
  const open = Effect.fnUntraced(function* (sender: Sender, between: Between = {}) {
    const senders = [sender] as const;
    // A project that starts again has made its ticket host again.
    const hosts = ticketHosts(
      (path) => Effect.succeed(ProgramVersion.make(programs.get(PACK + path)![1])),
      tracker(),
    );
    const at = { project, computer: place, repository };
    let trusted: Node.PayingHost | undefined;
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        programs: [...programs.values()].map(([program]) => program),
        versions: new Map(programs.values()),
        senders,
        admissions: hosts.admissions,
      },
      (opened) =>
        Effect.gen(function* () {
          trusted = opened;
          holder = opened.ledger;
          const given = yield* hosts.install(at, between.host?.(opened) ?? opened);
          return Context.mergeAll(
            yield* more(opened),
            between.services?.(given) ?? given,
            Context.make(Tree, tree),
          );
        }).pipe(Effect.orDie),
    ).pipe(Effect.provideService(Tree, tree));
    yield* Effect.addFinalizer(() => Effect.sync(() => void (holder = undefined)));
    const { ledger } = trusted!;
    const door = SendDoor.bound(project, place, senders);
    const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
    /** Types the one line that starts a job, in a prompt that is closed again when this ends. */
    const start = (path: Typed | "tickets/file_ticket", args: string) =>
      Effect.scoped(
        live(
          Effect.gen(function* () {
            const at = (PACK + path).lastIndexOf("/");
            const name = (PACK + path).slice(at + 1);
            const prompt = yield* runner
              .fabsh({
                packs: new Map([["fabrika", pack]]),
                script: () =>
                  Effect.succeed(Program.binding(programs.get(PACK + path)![0]).declaration!),
              })
              .prompt("/public");
            const imported = yield* prompt.line(`from ${(PACK + path).slice(0, at)} use ${name}`);
            if (imported._tag !== "local") return yield* Effect.die(imported);
            const reply = yield* prompt.line(`${name} ${args}`);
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
      Effect.flatMap(
        live(runner.submit(to, Program.DeliveryId.make(id), { _tag, data })),
        (answer) => (answer._tag === "accepted" ? Effect.void : Effect.die(answer)),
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
    /** The endings one process told, in order: of a job that was typed, or of the program at this path. */
    const endings = Effect.fnUntraced(function* (
      target: typeof Target.Type,
      path: string = "land_ticket",
    ) {
      const [program, version] = programs.get(PACK + path)!;
      const { found } = yield* ledger.transaction((tx) => ({
        found: ProcessLedger.publications(tx, { ...target, program, version }),
      }));
      const events = Option.getOrUndefined(yield* found)?.events ?? [];
      return events.flatMap(({ event }) => (event._tag === "ending" ? [event] : []));
    });
    return { start, send, pushed, askers, endings, ledger };
  });
  /** Every row of one stream, from the open project or from the closed file. */
  const rows = (stream: string) => onFile(Effect.flatMap(Ledger, (ledger) => read(ledger, stream)));
  return { open, rows, tree };
});
export type Life = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof projectAt>>["open"]>>;
/** The same project with the ticket host alone, for a later process or a copy of the file. */
export const reopened = Effect.fnUntraced(function* (file: string, caller: Sender) {
  return yield* projectAt(file, yield* packed, caller);
});

export const scene = Effect.gen(function* () {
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
  let more: More;
  const { open, rows, tree } = yield* projectAt(file, pack, caller, (opened) => more(opened));
  const { changes, delivery } = yield* Effect.gen(function* () {
    const repositoryRow = { repository, poll };
    return {
      changes: yield* installChanges(pack, {
        ...repositoryRow,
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
    };
  }).pipe(Effect.provideService(Tree, tree), Effect.provideContext(hosts));
  more = (opened) =>
    Effect.orDie(
      Effect.zipWith(changes.services(opened), delivery.services(opened), (one, other) =>
        Context.merge(one, other),
      ),
    );
  /** Files a ticket with two lines, as the first person types it, in a life of the project of its own. */
  const files = Effect.scoped(
    Effect.gen(function* () {
      const life = yield* open(caller);
      const criteria = '"[\\"code\\",\\"screenshot\\"]"';
      const args = `--title "Help link" --body "" --criteria ${criteria}`;
      const { target } = yield* life.start("tickets/file_ticket", args);
      return yield* eventually(
        "the ticket",
        Effect.map(life.endings(target, "tickets/file_ticket"), ([ending]) => ending),
      );
    }),
  );
  const passes = (commit: CommitId) =>
    Check.postCheck(repository, commit, { name: Check.CheckName.make("ci"), state: "Passed" }).pipe(
      Effect.provideContext(local),
    );
  return {
    ...host,
    file,
    caller,
    edits,
    open: (who: "first" | "second", between?: Between) =>
      open(who === "first" ? caller : second, between),
    rows,
    files,
    passes,
    base: root.id,
  };
});
/** Each way the project goes on while the merge lands and its evidence is recorded. */
export type Way = "while the project is down" | "with every prompt closed" | "as an answer is lost";
/** A person's job makes a change for ticket 1, a second person answers its fix, and the change lands. The job settles criterion 1. */
export const lands = Effect.fnUntraced(function* (
  f: Effect.Success<typeof scene>,
  way: Way,
  line = "--ticket 1 --criterion 1 --opening 1 as t1",
) {
  const { to, target, first } = yield* Effect.scoped(
    Effect.gen(function* () {
      const app = yield* f.open("first");
      const { to, target } = yield* app.start("land_ticket", line);
      yield* eventually(
        "the reservation",
        Effect.map(f.rows("reservations/" + project), (all) => all[0]),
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
    yield* f.passes(commit);
    yield* app.send(to, "ready", "ready", { commit });
    yield* eventually(
      "the queue entry",
      Effect.sync(() => f.entries() || undefined),
    );
    return { app, askers: yield* app.askers };
  });
  const tickets = Effect.map(f.rows("tracker/" + project), (all) => all.map(({ type }) => type));
  return yield* Effect.scoped(
    Effect.gen(function* () {
      let { app, askers } = yield* way === "with every prompt closed" ? life : Effect.scoped(life);
      const before = yield* tickets;
      const m1 = yield* f.merge;
      if (way === "as an answer is lost") {
        let lost = 0;
        const between = { host: losing((hasSaved) => hasSaved && ++lost > 0) };
        yield* Effect.scoped(
          Effect.andThen(
            f.open("first", between),
            // The second one is of the same request, asked again.
            eventually(
              "the lost answers",
              Effect.sync(() => lost > 1 || undefined),
            ),
          ),
        );
      }
      const after = yield* tickets;
      if (way !== "with every prompt closed") app = yield* f.open("first");
      const [ending] = yield* eventually(
        "the ending",
        Effect.map(app.endings(target), (all) => (all.length ? all : undefined)),
      );
      return { target, askers, before, after, m1, ending };
    }),
  );
});

const Asked = Schema.Struct({ senders: Schema.Array(Schema.Struct({ id: Schema.String })) });
const Pushed = Schema.Struct({
  answer: Schema.Struct({ change: ChangeRequest.ChangeNumber, commit: CommitId }),
});
