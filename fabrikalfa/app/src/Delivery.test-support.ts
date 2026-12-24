// What the delivery laws share: the real `deliver` program on a real project runner, over the local host's own queue, rules and reviews.
import { randomUUID } from "node:crypto";

import {
  ChangeRequest,
  Check,
  CodeHost,
  Errors,
  HostAccount,
  type RefRule,
  Review,
  Settings,
  Write,
} from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import * as deliver from "@kalfa/fabrika/deliver";
import * as Commit from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type { Repository } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { type ControlAuthority, QueueHosts, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import type { Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Layer, Option, Redacted, Result, Schema } from "effect";

import { repository } from "./Changes.test-support.ts";
import {
  computer,
  database,
  mounted,
  place,
  project,
  publicationsOf,
  read,
  type Target,
} from "./CI.test-support.ts";
import { installDelivery } from "./Delivery.ts";
import { type Beside, handsOn } from "./Runner.test-support.ts";

export const main = Ref.BranchName.make("main");
export const seeder = new Commit.Signature({
  name: "seed",
  email: "seed@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});
const account = (id: number, name: string, kind: "person" | "bot") =>
  new HostAccount.HostAccount({ id: HostAccount.AccountId.make(id), name, kind });
/** The person who asks for each delivery here, and the one the host's rule lists. */
export const starter = account(1, "ada", "person");
export const robot = account(2, "robot", "bot");
const ci = Check.CheckName.make("ci");
const need = (...paths: [string, ...string[]]): RefRule.Need => ({
  paths,
  approvals: 1,
  from: [starter.id, robot.id],
  person: true,
});
export const review = { _tag: "review", paths: [".github/**"], person: true } as const;
export const waiting = (...missing: readonly object[]) => ({ _tag: "waiting", missing, more: 0 });
export const queued = (commit: string) => ({ _tag: "queued", commit, missing: [] });
export const landed = (commit: string | undefined) => ({ _tag: "landed", commit });
const row = {
  subject: "program:fabrika/deliver",
  relation: "queuer",
  object: `queue:${repository}`,
} as const;

export const lost = new Errors.WriteMayHaveApplied({ cause: Redacted.make("private") });
type Sent = Effect.Effect<ChangeRequest.QueueEntry, Errors.QueueError>;
type Taken = Effect.Effect<ChangeRequest.Withdrawal, Errors.WithdrawError>;

/** The local host over one repository and one SQLite database, with each request to queue handed to `send` first. */
export const deliveryHost = Effect.fnUntraced(function* (
  git: Repository["Service"],
  db: Local.Database,
  send: (request: Sent) => Sent = (request) => request,
  /** Every name the host serves this repository by. */
  names: readonly (typeof repository)[] = [repository],
  /** Gets each request to take an entry out. */
  take: (request: Taken) => Taken = (request) => request,
) {
  const local = yield* Layer.build(
    Local.layer({
      database: db,
      repositories: new Map(names.map((name) => [name, git])),
      writer: account(7, "bot", "bot"),
      settings: { most: Settings.Most.make(100), pollInterval: "1 second" },
    }),
  );
  const reviews = Context.get(local, Local.Reviews);
  const rules = Context.get(local, Local.RefRules);
  const queue = Context.get(local, Local.Queue);
  const writer = Context.get(local, CodeHost.QueueWriter);
  const withdrawer = Context.get(local, CodeHost.WithdrawWriter);
  const hosts = QueueHosts.local(repository, git, {
    host: Context.get(local, CodeHost.CodeHost),
    patchSets: Context.get(local, Local.PatchSets),
    queue,
    rules,
    writer: Effect.succeed(
      CodeHost.QueueWriter.of({ write: (write) => send(writer.write(write)) }),
    ),
    withdrawer: Effect.succeed(
      CodeHost.WithdrawWriter.of({ write: (write) => take(withdrawer.write(write)) }),
    ),
  });
  const headOf = (name: Ref.BranchName) =>
    Effect.map(
      git.readRefs(Ref.toRef(name)),
      (refs) => refs.find((ref) => ref.name === Ref.toRef(name))?.commit,
    );
  let serial = 0;
  /** Opens a change of these files with its check passed and no review given. */
  const change = Effect.fnUntraced(function* (files: Readonly<Record<string, string>>) {
    const n = ++serial;
    const base = (yield* headOf(main))!;
    const tree = yield* git.editTree(
      base,
      new Map(
        Object.entries(files).map(([path, text]) => [
          Path.make(path),
          new TextEncoder().encode(text),
        ]),
      ),
    );
    const message = "change " + n;
    const { id: c1 } = yield* git.writeCommit({ tree, parents: [base], author: seeder, message });
    const name = Ref.BranchName.make("work/s" + n);
    yield* git.moveRef({ ref: Ref.toRef(name), from: Option.none(), to: c1 });
    const { id } = yield* Context.get(local, CodeHost.OpenWriter).write(
      Write.Write.open(
        repository,
        new ChangeRequest.OpenAsk({
          source: { repository, name },
          target: main,
          title: message,
          description: "",
          draft: false,
        }),
      ),
    );
    yield* Check.postCheck(repository, c1, { name: ci, state: "Passed" }).pipe(
      Effect.provideContext(local),
    );
    /** A push to the change's branch, as a person does it. */
    const push = Effect.gen(function* () {
      const next = yield* git.writeCommit({
        tree,
        parents: [c1],
        author: seeder,
        message: message + ", again",
      });
      yield* git.moveRef({ ref: Ref.toRef(name), from: Option.some(c1), to: next.id });
      return next.id;
    });
    /** Puts the branch back on the first commit. */
    const undo = (from: CommitId) =>
      git.moveRef({ ref: Ref.toRef(name), from: Option.some(from), to: c1 });
    return { change: id, c1, name, push, undo };
  });
  return {
    local,
    hosts,
    headOf,
    change,
    /** The host's rule: the check, and a listed person's review of a change to these paths. */
    setRule: (...paths: [string, ...string[]]) =>
      rules.set(repository, main, { checks: [ci], needs: [need(...paths)] }),
    approve: (change: ChangeRequest.ChangeRequestId, commit: CommitId, reviewer = starter) =>
      reviews.add(change, new Review.Approve({ reviewer, commit }), randomUUID()),
    /** The host's own merge of the next entry: the merge commit, or none. */
    merge: Effect.map(queue.merge(repository), (made) => Option.getOrUndefined(made)?.mergedAs),
    /** How many entries the host keeps, waiting or merged. */
    entries: () => db.run("SELECT position FROM queue_entries", []).length,
  };
});

// Every member may pause and resume here. No law of this file is about who may.
const authority: ControlAuthority = {
  verify: () => Result.fail("denied"),
  policy: () => ({ project: "allow" }),
};

export type File = Parameters<typeof assemble>[1][number];
// The reviewed program itself, under a fixed version, so every process of one law installs the same one.
const version = ProgramVersion.make("c".repeat(64));
/** The reviewed program, beside what else a law puts in its room. */
export const packWith = (others: readonly File[] = []) =>
  assemble("fabrika", [
    { path: "deliver.fab.ts", version, load: Effect.succeed({ ...deliver, version }) },
    ...others,
  ]);
type Pack = Effect.Success<ReturnType<typeof packWith>>;
const readAnswer = Schema.decodeUnknownOption(
  Schema.TaggedStruct("@followed", {
    data: Schema.Struct({
      result: Schema.Struct({ value: Schema.Struct({ look: Schema.Json }) }),
    }),
  }),
);
type Question = Parameters<Context.Service.Shape<typeof deliver.Follow>["call"]>[0];
type Installed = Effect.Success<ReturnType<typeof installDelivery>>;

/** One project file with the reviewed pack mounted. Each `open` is a fresh runner on it, for one of two senders. */
export const prepare = Effect.fnUntraced(function* (
  file: string,
  pack: Pack,
  initial: boolean,
  poll: Duration.Duration,
  hosts: QueueHosts["Service"],
) {
  const { caller, alternate, device } = yield* mounted(file, pack, initial);
  const people = { caller, alternate };
  /** The Ledger of the runner that has the file open: nobody else can read the file then. */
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
  /** The project's tree as its owner reads it, before a runner opens the file and while one has it. */
  const tree = Tree.of({
    open: (...args) => reading((at) => at.open(...args)),
    resume: (...args) => reading((at) => at.resume(...args)),
    check: (...args) => reading((at) => at.check(...args)),
  });
  const select = (from: Pack = pack, relationships: readonly (typeof row)[] = [row]) =>
    installDelivery(from, { repository, relationships, ci: [], poll }).pipe(
      Effect.provideService(QueueHosts, hosts),
      Effect.provideService(Tree, tree),
    );
  const open = Effect.fnUntraced(function* (
    who: keyof typeof people,
    {
      rows = [row],
      answering = (answer) => answer,
      beside = { programs: [], versions: new Map() },
      given,
      settling = (round) => round,
    }: {
      readonly rows?: readonly (typeof row)[];
      /** What becomes of each answer the installer sends. */
      readonly answering?: (
        answer: ReturnType<Effect.Success<ReturnType<Node.QueueingHost["bind"]>>["answer"]>,
      ) => ReturnType<Effect.Success<ReturnType<Node.QueueingHost["bind"]>>["answer"]>;
      /** Other programs this runner holds. */
      readonly beside?: Beside;
      /** What becomes of each round over the ended jobs that the installer runs. */
      readonly settling?: (
        round: Node.QueueingHost["settleEnded"],
      ) => Node.QueueingHost["settleEnded"];
      /** Gets what the installer hands the runner for its programs. */
      readonly given?: (context: Effect.Success<ReturnType<Installed["services"]>>) => void;
    } = {},
  ) {
    const { program, version, services } = yield* select(pack, rows);
    const sender = people[who];
    let trusted: Node.QueueingHost | undefined;
    let reads = 0;
    let looks = 0;
    const questions: Question[] = [];
    let real: Context.Service.Shape<typeof deliver.Follow> | undefined;
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        programs: [program, ...beside.programs],
        versions: new Map<Program.Any, string>([[program, version], ...beside.versions]),
        senders: [sender],
        authority,
      },
      (host) => {
        trusted = host;
        const counted: Ledger["Service"] = {
          ...host.ledger,
          transaction: (step) => {
            reads++;
            return host.ledger.transaction(step);
          },
        };
        return Effect.map(
          services({
            ...host,
            ledger: counted,
            settleEnded: settling(host.settleEnded),
            queue: (...args) => {
              looks++;
              return host.queue(...args);
            },
            bind: (...args) =>
              Effect.map(host.bind(...args), (bound) => ({
                ...bound,
                answer: (...reply: Parameters<typeof bound.answer>) =>
                  answering(bound.answer(...reply)),
              })),
          }),
          (context) => {
            given?.(context);
            const follow = Context.get(context, deliver.Follow);
            real = follow;
            return Context.add(context, deliver.Follow, {
              ...follow,
              call: (question) =>
                Effect.suspend(() => {
                  questions.push(question);
                  return follow.call(question);
                }),
            }).pipe(Context.add(Tree, tree));
          },
        );
      },
    );
    if (!trusted || !real) return yield* Effect.die("installer missing");
    const { ledger } = trusted;
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        holder = ledger;
      }),
      () =>
        Effect.sync(() => {
          holder = undefined;
        }),
    );
    const hands = handsOn({
      runner,
      ledger,
      pack,
      name: "deliver",
      program,
      version,
      sender,
      alternate,
      device,
    });
    const { view } = publicationsOf(ledger, program, version);
    /** Each event of this name that the process told, with its sender, once there are `count` of them. An exit is published too, and is left out. */
    const saidOf = (target: typeof Target.Type, count: number, name: string) =>
      view(target).pipe(
        Effect.map((seen) =>
          (seen?.events ?? []).flatMap(({ event, metadata }) =>
            event._tag === "event" && event.name === name
              ? [{ data: event.data, identity: metadata.identity }]
              : [],
          ),
        ),
        Effect.tap(() => Effect.sleep("5 millis")),
        Effect.repeat({ until: (found) => found.length >= count }),
        Effect.timeoutOrElse({
          duration: "8 seconds",
          orElse: () => Effect.die(`fewer than ${count} of ${name} came`),
        }),
      );
    const landings = (target: typeof Target.Type, count: number) => saidOf(target, count, "landed");
    /** Each look this process was answered with, as its inbox holds them. */
    const told = ({ name }: typeof Target.Type) =>
      Effect.map(read(ledger, InboxLedger.streamOf(name)), (rows) =>
        rows.flatMap(({ body }) =>
          Option.toArray(
            Option.flatMap(Schema.decodeUnknownOption(ProcessLedger.Addressed)(body), (mail) =>
              readAnswer(mail.message),
            ),
          ).map(({ data }) => data.result.value.look),
        ),
      );
    /** What the program shows now. */
    const shown = (target: typeof Target.Type) => Effect.map(view(target), (seen) => seen?.outputs);
    return {
      ...hands,
      runner,
      ledger,
      landings,
      saidOf,
      told,
      shown,
      /** Waits until the program shows this look. */
      shows: Effect.fnUntraced(function* (target: typeof Target.Type, look: object) {
        const same = (outputs: unknown) =>
          Schema.is(Schema.Struct({ look: Schema.Json }))(outputs) &&
          JSON.stringify(outputs.look) === JSON.stringify(look);
        yield* Effect.repeat(Effect.andThen(Effect.sleep("5 millis"), shown(target)), {
          until: same,
        }).pipe(
          Effect.timeoutOrElse({
            duration: "8 seconds",
            orElse: () =>
              Effect.flatMap(shown(target), (last) =>
                Effect.die(`${JSON.stringify(look)} is not shown: ${JSON.stringify(last)}`),
              ),
          }),
        );
      }),
      /** Each question the program asked this runner, and the installer's own answer to one. */
      questions,
      follow: real.call,
      /** How often the installer read its Ledger, and how often it looked at the host. */
      reads: () => reads,
      looks: () => looks,
      /** What is saved of every delivery: the type of each row, in order. */
      rows: Effect.map(read(ledger, "os/deliveries"), (all) => all.map(({ type }) => type)),
    };
  });
  return { open, select, tree, ...people };
});
