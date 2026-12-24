// What the change read laws share: jobs that hold tickets as Tracker itself saved it, the rows that a send, a writer and a publish leave,
// written here one at a time in the shapes the product saves, and the local code host over memory Git and SQLite.
import { createHash } from "node:crypto";

import { ChangeRequest, Check, CodeHost, type Errors, type RefRule, Write } from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import * as changerequest from "@kalfa/fabrika/changerequest";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Path, type TreeId } from "@kalfa/git/Tree";
import { EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { BranchHosts, ChangeHosts, QueueHosts, Script } from "@kalfa/os";
import { Journal, Process, Program } from "@kalfa/program";
import { InboxLedger, JournalLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Option, Result, Schema, Stream } from "effect";

import { look } from "./ChangeReads.ts";
import { gitSettings } from "./Changes.test-support.ts";
import { database } from "./CI.test-support.ts";
import { deliveryHost, main, robot, seeder, starter } from "./Delivery.test-support.ts";
import { repository, scene } from "./Merges.test-support.ts";
import { key, project, request } from "./Tracker.test-support.ts";
import { fact } from "./Work.test-support.ts";

type Id = typeof Process.Id.Type;
const text = (value: string) => new TextEncoder().encode(value);
/** What a waiting row keeps of its message, worked out here by hand: a digest of the whole send, with the keys of every object in order. */
const printOf = (value: Schema.Json) =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_key, v: unknown) =>
        v !== null && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1)))
          : v,
      ),
    )
    .digest("hex");
const written = "/packs/fabrika/changerequest";
const version = "installed";
const program = Result.getOrThrow(
  Program.bind(
    { declaration: changerequest.declaration, implementation: changerequest.implementation },
    { name: written },
  ),
);
/** Each read that a look makes, in its order. `head` comes only for a branch with no change, and `commit` for each step back from there. */
export type Read = "records" | "changes" | "place" | "patch set" | "head" | "commit";
/** The same program with a step that hands its publish over and then fails, as one does whose own save is refused. */
const failing = Result.getOrThrow(
  Program.bind(
    {
      declaration: changerequest.declaration,
      implementation: Program.implement(changerequest.declaration, {
        inputs: {
          propose: () =>
            Program.gen(function* () {
              yield* (yield* changerequest.Publish).call({} as never);
              return yield* new Program.Refused({ reason: "denied" });
            }),
          push: () => Effect.void,
          "@published": () => Effect.void,
          "@wake": () => Effect.void,
        },
        outputs: () =>
          Effect.succeed({
            change: null,
            head: null,
            patchSets: [],
            unsettled: null,
            moved: null,
          }),
      }),
    },
    { name: written },
  ),
);
/** What happens just before a read. `gone`: the host then knows nothing of the change or its commit, or can never read that commit's text. */
export type Meet = (read: Read) => Effect.Effect<void | "gone", Errors.ReadError>;
const nothing: Meet = () => Effect.void;

type Change = ChangeRequest.ChangeRequestId;
/** Changes the host's own saved row of a change, as a person's click on its page does. */
export const become = (db: Local.Database, change: Change, state: Schema.JsonObject) =>
  Effect.sync(() => {
    const at = [change.repository, change.number];
    const [row] = db.run("SELECT row FROM changes WHERE repository = ? AND number = ?", at);
    const saved = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject))(row?.["row"]);
    db.run("UPDATE changes SET row = ? WHERE repository = ? AND number = ?", [
      JSON.stringify({ ...saved, ...state }),
      ...at,
    ]);
  });
const rule: RefRule.RefRule = {
  checks: [Check.CheckName.make("ci")],
  needs: [{ paths: [".github/**"], approvals: 1, from: [starter.id, robot.id], person: true }],
};
/** Asks the host to queue a change at this commit. */
export const queueAs = (
  local: Context.Context<CodeHost.QueueWriter>,
  request: string,
  change: Change,
  expected: CommitId,
) =>
  Context.get(local, CodeHost.QueueWriter).write(
    Write.Write.queue({ request, change, expected, terms: { rule, ci: [".github/**"] } }),
  );

export const world = Effect.gen(function* () {
  const s = yield* scene;
  const { ledger } = s.db;
  const seeded = yield* Git.tree(
    Git.empty,
    new Map([[Path.make("README"), { mode: "100644", content: text("seed") }]]),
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
  const db = fromNodeSqlite(yield* database(":memory:"));
  const host = yield* deliveryHost(git, db);
  yield* host.setRule(".github/**");
  const { local } = host;
  const branches = BranchHosts.local(
    repository,
    git,
    Effect.succeed(Context.get(local, CodeHost.CommitWriter)),
  );
  const changes = ChangeHosts.local(repository, git, {
    host: Context.get(local, CodeHost.CodeHost),
    patchSets: Context.get(local, Local.PatchSets),
    opener: Effect.succeed(Context.get(local, CodeHost.OpenWriter)),
  });
  /** `loose`: a host that cannot promise that a branch moves only from the commit a write names. */
  const hosts = (meet: Meet, lease: "exact" | "loose" = "exact") =>
    Context.make(BranchHosts, {
      ...branches,
      head: (...at) =>
        Effect.andThen(Effect.catchTag(meet("head"), "TooMany", Effect.die), branches.head(...at)),
    }).pipe(
      Context.add(ChangeHosts, {
        ...changes,
        lease,
        host: {
          ...changes.host,
          get: (read) => Effect.andThen(meet("changes"), changes.host.get(read)),
        },
        patchSet: (...at) =>
          Effect.flatMap(meet("patch set"), (met) =>
            met ? Effect.succeedNone : changes.patchSet(...at),
          ),
        commit: (path, id) =>
          Effect.flatMap(Effect.catchTag(meet("commit"), "TooMany", Effect.die), (met) =>
            // The tag of `NoText`, which `kalfa/os` keeps to itself.
            met ? Effect.fail({ _tag: "NoText", commit: id } as never) : changes.commit(path, id),
          ),
      }),
      Context.add(QueueHosts, {
        ...host.hosts,
        place: (id) =>
          Effect.flatMap(meet("place"), (met) => (met ? Effect.succeedNone : host.hosts.place(id))),
      }),
    );
  let serial = 0;
  const append = (stream: string, id: string, type: string, body: Schema.Json) =>
    ledger.append(stream, EntryId.make(id), { type, body });

  // ---- the project's own rows

  type Job = Effect.Success<ReturnType<typeof s.job>>;
  type Actor = Job["owner"];
  const exited = (who: Actor, more: Schema.JsonObject = {}) =>
    fact(ledger, who, { _tag: "exited", pid: who.pid, reason: { _tag: "normal" }, ...more });
  const closing = (who: Pick<Actor, "name" | "id">) =>
    append(ProcessLedger.streamOf(who.name), "closing:" + who.id, "closing", {
      _tag: "closing",
      process: who.name,
      id: who.id,
    });
  const released = (who: Pick<Actor, "name" | "id">) =>
    append(ProcessLedger.streamOf(who.name), "released:" + who.id, "released", {
      _tag: "released",
      process: who.name,
      id: who.id,
    });
  /** A person stops it. Its host has not closed it yet. */
  const stopping = (who: Pick<Actor, "name" | "id">) =>
    append(ProcessLedger.streamOf(who.name), "stopping:" + who.id, "stopping", {
      _tag: "stopping",
      process: who.name,
      id: who.id,
      operation: "stop",
    });
  /** The three rows a job leaves when it ends by itself, in the order the registry saves them, and the one of a stop. */
  const endings = { ended: exited, closing, released, stopping };

  /** The room that every writer and job here was started in. */
  const parent = {
    process: "rooms/1",
    id: "00000000-0000-4000-8000-000000000010",
    pid: "pid-10",
  };
  /** One `changerequest` process for a branch, or for the one it gets from its own id. Its rows name that branch, also when `args` does not. */
  const writer = Effect.fnUntraced(function* (
    to: string | ((id: Id) => string),
    other: {
      readonly version?: string;
      readonly repository?: string;
      /** What it was started with, in place of the repository, the branch and the target. Null is a start that saved no arguments. */
      readonly args?: Schema.JsonObject | null;
      /** Another program, as a step that this process of a script started. */
      readonly step?: { readonly program: string; readonly of: Actor; readonly slot: number };
    } = {},
  ) {
    const { step } = other;
    const n = ++serial;
    const id = Process.Id.make(
      String(n).padStart(8, "0") + "-0000-4000-a000-" + String(n).padStart(12, "0"),
    );
    const branch = typeof to === "string" ? to : to(id);
    const who = {
      name: step ? Script.childName(step.of.id, step.slot) : Process.Name.make("writer" + n),
      id,
      pid: Process.Pid.make("pid-writer" + n),
      branch,
      version: other.version ?? version,
      args: { repository: other.repository ?? repository, branch, target: "main" },
    };
    const starter = step ? { process: step.of.name, id: step.of.id, pid: step.of.pid } : parent;
    const common = {
      process: who.name,
      id,
      place: s.origin.computer,
      program: step?.program ?? written,
      journal: who.name + "#" + id,
      parent: starter,
    };
    yield* fact(ledger, who, {
      ...common,
      _tag: "starting",
      version: who.version,
      room: s.origin.room,
      shutdown: 1,
      request: JSON.stringify([starter.id, "start" + n]),
      ...(other.args === null ? {} : { args: other.args ?? who.args }),
    });
    const start = (pid: typeof who.pid) => fact(ledger, who, { ...common, _tag: "started", pid });
    yield* start(who.pid);
    /** The same process under a new pid, as a restart starts it. */
    /** Its first publish on a branch takes that branch for good. */
    const claims = (branch: string, repository = who.args.repository) =>
      append("os/branch-outcomes", "claimed" + ++serial, "claimed", {
        _tag: "claimed",
        project,
        repository,
        branch,
        name: who.name,
        id,
      });
    return { ...who, claims, rise: start(Process.Pid.make(who.pid + "-again")) };
  });
  type Writer = Effect.Success<ReturnType<typeof writer>>;

  /** One request to a writer. Each call below saves one more row of its life. */
  const ask = <
    To extends Pick<Writer, "name" | "id" | "branch" | "version" | "args"> & {
      readonly room?: string;
    },
  >(
    to: To,
    issuer: Id,
    job: string,
    commits: readonly { readonly tree: string; readonly message: string }[] = [],
    message: Schema.JsonObject = { _tag: "propose", data: { job, turn: "turn" } },
  ) => {
    const send = request("change" + ++serial, issuer);
    const id = key(send);
    const [sender] = s.origin.senders;
    const reader = { _tag: "human", id: sender.actsFor };
    const claimed = {
      send: { issuer: send.issuer, local: send.local },
      project,
      home: s.origin.computer,
      requester: reader,
      senders: [reader],
      to: { name: to.name, id: to.id, computer: s.origin.computer, room: to.room ?? s.origin.room },
    };
    const claim = { ...claimed, fingerprint: printOf({ ...claimed, message }) };
    const saved = Effect.fnUntraced(function* (tag: string, body: Schema.JsonObject) {
      yield* append("os/branch-outcomes", tag + ++serial, tag, {
        _tag: tag,
        project,
        repository: to.args.repository,
        branch: to.branch,
        name: to.name,
        id: to.id,
        request: id,
        ...body,
      });
    });
    const sent = append("os/sends", id, "decision", {
      ...claim,
      decision: {
        _tag: "accepted",
        stream: InboxLedger.streamOf(to.name),
        entry: id,
        revision: 1,
        position: 1,
      },
    });
    /** Whether its first commit makes the branch or goes on a held one, and the commit it goes on. */
    const askedOn = (branchIs: "new" | "held", parent: CommitId) =>
      saved("asked", {
        content: "content",
        program: written,
        version: to.version,
        job,
        turn: "turn",
        senders: [reader],
        target: "main",
        title: null,
        branchIs,
        parent,
        edit: commits.length ? "edit" : null,
        commits: commits.map((each) => ({ ...each, accepted: "e".repeat(40) })),
      });
    const answered = (answer: Schema.JsonObject) =>
      saved("answered", { content: "content", answer, cause: null });
    type Commits = Extract<changerequest.Message, { _tag: "push" }>["data"]["commits"];
    /** Runs the real program on its own journal with this one request. */
    const propose = (
      commits: Commits,
      call: Effect.Effect<void>,
      runs: typeof program | typeof failing = program,
      args: typeof to.args = to.args,
    ) =>
      Stream.make(
        Program.deliver(
          { _tag: "propose", data: { job, turn: "turn", base: root.id, commits } } as const,
          { id: Program.DeliveryId.make(id), metadata: {} },
        ),
      ).pipe(
        runs(args),
        Stream.runDrain,
        Effect.provideService(changerequest.Publish, {
          contract: changerequest.publish,
          call: () => call,
        }),
        Effect.provideService(changerequest.Outcome, {
          contract: changerequest.outcome,
          call: () => Effect.succeed(null),
        }),
        Effect.provideService(changerequest.Outside, {
          contract: changerequest.outside,
          call: () => Effect.succeed(null),
        }),
        Effect.provide(
          Layer.effect(
            Journal,
            Effect.map(Journal, (journal) =>
              Journal.of({ open: () => journal.open(to.name + "#" + to.id) }),
            ),
          ).pipe(
            Layer.provide(JournalLedger.layer()),
            Layer.provide(Layer.succeed(RemoteLedger, ledger)),
          ),
        ),
      );
    return {
      id,
      to,
      /** Its writer is down, so it is saved as still to be accepted. */
      held: append("os/pending", id, "pending", claim),
      /** The message itself goes in the writer's inbox with it. */
      accepted: Effect.gen(function* () {
        const stream = InboxLedger.streamOf(to.name);
        const { revision, position } = yield* ledger.append(stream, EntryId.make(id), {
          type: "addressed",
          body: { send: claim.send, to: claim.to, senders: claim.senders, message },
          metadata: { identity: { _tag: "stamped", senders: s.origin.senders } },
        });
        yield* append("os/sends", id, "decision", {
          ...claim,
          decision: { _tag: "accepted", stream, entry: id, revision, position },
        });
      }),
      /** The same without the message, which the product never saves alone. */
      sent,
      /** Nobody took it: its writer or its sender is closed. */
      denied: append("os/sends", id, "decision", {
        ...claim,
        decision: { _tag: "refused", reason: "denied" },
      }),
      /** Its writer turned it away before a step of it ran. */
      turnedAway: append("os/refusals", id, "refused", {}),
      asked: askedOn("new", root.id),
      askedOn,
      settled: (commit: CommitId, step = 1) => saved("settled", { step, commit, recovered: false }),
      opened: (change: number) => saved("opened", { change, recovered: false }),
      pushed: (change: number, commit: CommitId) =>
        answered({ _tag: "pushed", change, patchSet: 1, commit, account: "bot" }),
      refused: answered({ _tag: "refused", why: "host", head: null }),
      /** The real program refuses it by itself, since a change cannot go from a branch to itself. Only its journal says so. */
      refusedAlone: propose([], Effect.void, program, { ...to.args, target: to.args.branch }),
      /** Its step fails after it handed the publish to the host. It gives how many times it was handed over. */
      failed: Effect.gen(function* () {
        let handed = 0;
        const call = Effect.sync(() => void handed++);
        yield* propose([root.id], call, failing);
        return handed;
      }),
    };
  };

  /** The message a program is started with, from the one who started it. Its host sends the same one later, when it has news. */
  const wake = (to: Writer, issuer: Id) => ask(to, issuer, issuer, [], { _tag: "@wake", data: {} });

  // ---- the code host

  /** Puts one more commit on a branch, and makes the branch when there is none. */
  const commit = Effect.fnUntraced(function* (
    branch: string,
    more: {
      readonly folder?: string;
      readonly ci?: "Passed" | "Failed";
      /** It takes the place of the newest one, as a forced push does. */
      readonly amends?: true;
    } = {},
  ) {
    const name = Ref.BranchName.make(branch);
    const head = yield* host.headOf(name);
    const newest = head ?? root.id;
    const parent = more.amends ? (yield* git.readCommit(newest)).parents[0]! : newest;
    const n = ++serial;
    const tree = yield* git.editTree(
      parent,
      new Map([[Path.make((more.folder ?? "src/") + n), text("" + n)]]),
    );
    const message = "commit " + n;
    const made = { tree, parents: [parent], author: seeder, message };
    const { id } = yield* git.writeCommit(made);
    yield* git.moveRef({ ref: Ref.toRef(name), from: Option.fromUndefinedOr(head), to: id });
    yield* Check.postCheck(repository, id, {
      name: Check.CheckName.make("ci"),
      state: more.ci ?? "Passed",
    }).pipe(Effect.provideContext(local));
    return id;
  });
  /** Writes a commit that is on no branch yet. Without `tree` it has one more file than its first parent. */
  const write = Effect.fnUntraced(function* (made: {
    readonly parents: readonly [CommitId, ...CommitId[]];
    readonly message: string;
    readonly tree?: TreeId;
  }) {
    const file = new Map([[Path.make("src/" + ++serial), text("" + serial)]]);
    const tree = made.tree ?? (yield* git.editTree(made.parents[0], file));
    const { id } = yield* git.writeCommit({ ...made, tree, author: seeder });
    return { id, tree, message: made.message };
  });
  /** Moves a branch to a commit from wherever it is, and makes it when there is none. */
  const point = Effect.fnUntraced(function* (branch: string, to: CommitId) {
    const name = Ref.BranchName.make(branch);
    const from = Option.fromUndefinedOr(yield* host.headOf(name));
    yield* git.moveRef({ ref: Ref.toRef(name), from, to });
  });
  const open = (branch: string, draft = false) =>
    Effect.map(
      Context.get(local, CodeHost.OpenWriter).write(
        Write.Write.open(
          repository,
          new ChangeRequest.OpenAsk({
            source: { repository, name: Ref.BranchName.make(branch) },
            target: main,
            title: branch,
            description: "",
            draft,
          }),
        ),
      ),
      ({ id }) => id,
    );
  /** One whole look, by a step of a job, as the installed reader makes it. */
  const looks = (
    ticket: number,
    asker: Id,
    meet: Meet = nothing,
    from: Ledger["Service"] = ledger,
    lease: "exact" | "loose" = "exact",
  ) =>
    look(
      Ledger.of({
        ...from,
        transaction: (step) =>
          Effect.andThen(Effect.orDie(meet("records")), from.transaction(step)),
      }),
      hosts(meet, lease),
      { project, repository, writer: { name: written, version, program }, ticket, asker },
    ).pipe(Effect.map(({ found }) => found));
  return {
    ...s,
    ledger,
    git,
    local,
    hosts,
    writes: program,
    root: root.id,
    endings,
    exited,
    writer,
    ask,
    wake,
    commit,
    write,
    point,
    open,
    close: (change: Change) => become(db, change, { _tag: "Closed" }),
    /** Merged by hand, so the queue never had it. */
    mergeByHand: (change: Change, as: CommitId) =>
      become(db, change, { _tag: "Merged", mergedAs: as }),
    queue: (change: Change, commit: CommitId) => queueAs(local, "queue" + ++serial, change, commit),
    approve: (change: Change, commit: CommitId) => host.approve(change, commit),
    merge: host.merge,
    looks,
  };
});
export type World = Effect.Success<typeof world>;
