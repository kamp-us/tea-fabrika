// What the publication laws share: branches of one repository on the local host over memory Git, a plan of
// what the next publish meets (a kill, a lost reply, a failed read), and readers that never go through the host.
import { DatabaseSync } from "node:sqlite";

import { expect } from "@effect/vitest";
import {
  ChangeRequest,
  CodeHost,
  Errors,
  HostAccount,
  Read,
  Settings,
  Write,
} from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import * as Commit from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import {
  type DiffTooLarge,
  type Edit,
  type FileTooLarge,
  type GitUnavailable,
  type NoSuchCommit,
  NotAFile,
  type NotUtf8,
  Repository,
  type TimedOut,
  type TooLarge,
  type TooMany,
  type UnreadableCommit,
} from "@kalfa/git/Repository";
import * as GitSettings from "@kalfa/git/Settings";
import { type Mode, Path } from "@kalfa/git/Tree";
import { BadEntry, EntryId, Ledger, Revision, type Transaction } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process } from "@kalfa/program";
import { InboxLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
import { isReadonlyArrayNonEmpty, type NonEmptyReadonlyArray } from "effect/Array";
import { Digest } from "effect/crypto";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import { branch, cases, lab } from "./BranchWrites.test-support.ts";
import { controls } from "./Control.ts";
import {
  type AcceptedEdit,
  AcceptedEdits,
  BranchHosts,
  ChangeHosts,
  Publications,
} from "./index.ts";
import { command, request as control } from "./Pause.test-support.ts";
import { read, wrap } from "./Send.test-support.ts";

export const depth = { arbitrary: { seed: 3828, runs: runsFor({ fast: 3, full: 6 }) } };
export const attempts = "os/branch-writes";
export const outcomes = "os/branch-outcomes";

const slot = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }));
const touched = Schema.Struct({ slot, remove: Schema.Boolean });
/** `(k)`: 1 to 4 commits. `chain` turns each into edits that surely change something. */
export const draws = {
  ...cases,
  steps: Arbitrary.array(
    Arbitrary.array(Arbitrary.schema(touched), { minLength: 1, maxLength: 3 }),
    { minLength: 1, maxLength: 4 },
  ),
  pick: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9999 }))),
};
type Draw = Parameters<typeof lab>[0] & {
  readonly steps: readonly (readonly (typeof touched.Type)[])[];
};

const settings = Schema.decodeUnknownSync(GitSettings.Settings)({
  limits: {
    commits: 100_000,
    refs: 100_000,
    bytes: 1_000_000,
    files: 100_000,
    diff: 10_000_000,
    blob: 1_000_000,
    time: "1 minute",
    remote: "1 minute",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "local host", email: "host@local.invalid" },
});
const seeder = new Commit.Signature({
  name: "seed",
  email: "seed@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});
const bytes = (text: string) => new TextEncoder().encode(text);
const base64 = (text: string) => Base64.encode(bytes(text));

type Files = ReadonlyMap<string, { readonly mode: Mode; readonly text: string }>;
/** The slots a chain edits, a special object key among them, then files no chain touches: a folder, a link and a plain file. */
const paths = ["run.sh", "a", "dir/b", "dir/new", "__proto__"] as const;
const seed: Files = new Map([
  ["run.sh", { mode: "100755", text: "run" }],
  ["a", { mode: "100644", text: "a" }],
  ["dir/b", { mode: "100644", text: "b" }],
  ["keep/file", { mode: "100644", text: "kept" }],
  ["plain", { mode: "100644", text: "plain" }],
  ["link", { mode: "120000", text: "plain" }],
]);

/** Each path's new bytes as base64 text, or `"absent"`. */
type FileEdit = Readonly<Record<string, string>>;
export interface NewCommit {
  readonly message: string;
  readonly edit: FileEdit;
}
export const write = (path: string, text: string): FileEdit => ({ [path]: base64(text) });
export const remove = (path: string): FileEdit => ({ [path]: "absent" });

type Name =
  | "head"
  | "commit"
  | "edit"
  | "check"
  | "files"
  | "changes"
  | "change"
  | "patchSet"
  | "acquire"
  | "write"
  | "opener"
  | "open"
  | "ledger";
const reads: readonly Name[] = [
  "head",
  "commit",
  "edit",
  "check",
  "files",
  "changes",
  "change",
  "patchSet",
];
export type Failing = "unavailable" | "unreadable" | "many" | "refused";

type GitFailure =
  | GitUnavailable
  | TimedOut
  | NoSuchCommit
  | TooLarge
  | UnreadableCommit
  | NotUtf8
  | TooMany
  | DiffTooLarge
  | FileTooLarge;
/** What the next publish meets. A point is one call of the host or the Ledger, counted from 0, and `kill` dies just after it. */
interface Plan {
  readonly kill?: number;
  /** `at` counts sends, a commit or an open. A late one lands just before the next send. */
  readonly lose?: { readonly at: number; readonly how: "landed" | "never" | "late" };
  readonly fail?: { readonly at: number; readonly how: Failing };
  /** What Git itself answers when the publish reads these accepted commits, instead of doing it. */
  readonly git?: (
    call: "readCommit" | "diff" | "readFiles",
    commits: readonly CommitId[],
  ) => GitFailure | undefined;
  /** This commit adds a submodule, which Git in memory cannot hold. */
  readonly submodule?: CommitId | undefined;
  /** What Git answers when it is asked whether it can read the repository itself. */
  readonly probe?: GitUnavailable | TimedOut;
  readonly lease?: "exact" | "loose";
  readonly refuse?: { readonly at: number };
  /** The type of a row the Ledger will not take. */
  readonly deny?: string;
  /** Runs when a commit starts to wait for a pause to end. */
  readonly parked?: Effect.Effect<unknown>;
  readonly before?: (name: Name, count: number) => Effect.Effect<void>;
  readonly after?: (name: Name, count: number) => Effect.Effect<void>;
  /** What a read of one change shows instead. `count` numbers those reads from 1. */
  readonly change?: (
    found: ChangeRequest.ChangeRequest,
    count: number,
  ) => ChangeRequest.ChangeRequest;
  /** What each change shows in a list of the branch's changes. */
  readonly listed?: (found: ChangeRequest.ChangeRequest) => ChangeRequest.ChangeRequest;
}

/** This world runs no program, so its inboxes take no mail. The requests are kept beside them, and are read as the inbox here. */
export const asksOf = (stream: string) => stream.replace(/^inbox\//u, "asks/");
export const withMail = (tx: Transaction): Transaction => ({
  ...tx,
  get: (stream, id) => tx.get(asksOf(stream), id),
  head: (stream) => tx.head(asksOf(stream)),
  read: (stream, after, options) => {
    const page = tx.read(asksOf(stream), after, options);
    return { ...page, entries: page.entries.map((entry) => ({ ...entry, stream })) };
  },
});

export const world = Effect.fnUntraced(function* (
  draw: Draw,
  /** Another repository to publish from, with its first commit. Left out, it is Git in memory with the seeded files. */
  given?: { readonly git: Repository["Service"]; readonly root: CommitId },
) {
  const f = yield* lab(draw);
  const { repository } = f;
  const main = branch("main");

  let store = Git.empty;
  const seeded = yield* Git.tree(
    store,
    new Map(
      [...seed].map(([path, { mode, text }]) => [Path.make(path), { mode, content: bytes(text) }]),
    ),
  );
  const first = yield* Git.commit({
    tree: seeded.id,
    parents: [],
    author: seeder,
    committer: seeder,
    message: "seed",
  });
  store = Result.getOrThrow(Git.add(seeded.store, first));
  store = Result.getOrThrow(Git.point(store, Ref.toRef(main), first.id));
  const root = { id: given?.root ?? first.id };
  const memory = yield* Layer.build(
    Git.layer(store, settings).pipe(Layer.provide(Digest.layerWebCrypto)),
  );
  const git = given?.git ?? Context.get(memory, Repository);
  const cell = Context.get(memory, Git.MemoryStore);

  const moves: { readonly branch: string; readonly to: CommitId }[] = [];
  /** Every ref that moved, in order: a branch by this project or by a person, and each patch set as the host recorded it. */
  const refs: { readonly ref: string; readonly to: CommitId; readonly by: "us" | "person" }[] = [];
  const watched = Repository.of({
    ...git,
    moveRef: (move) =>
      Effect.tap(git.moveRef(move), () =>
        Effect.sync(() => {
          if (move.ref.startsWith("refs/heads/"))
            moves.push({ branch: move.ref.slice("refs/heads/".length), to: move.to });
          refs.push({ ref: move.ref, to: move.to, by: "us" });
        }),
      ),
  });
  const db = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(":memory:")),
    (open) => Effect.sync(() => open.close()),
  );
  const local = yield* Layer.build(
    Local.layer({
      database: Sqlite.fromNodeSqlite(db),
      repositories: new Map([[repository, watched]]),
      writer: new HostAccount.HostAccount({ id: HostAccount.AccountId.make(7), name: "bot" }),
      settings: { most: Settings.Most.make(1000), pollInterval: "1 second" },
    }),
  );
  const host = Context.get(local, CodeHost.CodeHost);
  const committer = Context.get(local, CodeHost.CommitWriter);
  const opener = Context.get(local, CodeHost.OpenWriter);
  const sets = Context.get(local, Local.PatchSets);

  let plan: Plan = {};
  let late: Effect.Effect<unknown> | undefined;
  let calls: Name[] = [];
  let sends = 0;
  const meet = (next: Plan) => {
    plan = next;
    calls = [];
    sends = 0;
  };
  const counted = (name: Name) => calls.filter((call) => call === name).length;
  const around = <A, E, R>(name: Name, effect: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      const at = calls.length;
      calls.push(name);
      const count = counted(name);
      return Effect.gen(function* () {
        yield* plan.before?.(name, count) ?? Effect.void;
        const answer = yield* effect;
        yield* plan.after?.(name, count) ?? Effect.void;
        if (plan.kill === at) return yield* Effect.die("killed");
        return answer;
      });
    });
  const cause = Redacted.make("private");
  const one = (how: Failing) =>
    how === "unavailable"
      ? new Errors.HostUnavailable({ cause })
      : how === "refused"
        ? new Errors.HostRefused({ reason: "denied" })
        : new Errors.HostUnreadable({ cause });
  const many = (how: Failing) => (how === "many" ? new Errors.TooMany({ most: 1 }) : one(how));
  /** `failed` gives the failures this read's own type has: a read of one thing has no `TooMany`. */
  const reading = <A, E, R, F>(
    name: Name,
    effect: Effect.Effect<A, E, R>,
    failed: (how: Failing) => F,
  ) =>
    around(
      name,
      Effect.gen(function* () {
        if (plan.fail?.at === calls.length - 1) return yield* Effect.fail(failed(plan.fail.how));
        return yield* effect;
      }),
    );
  const sending = <A, E, R>(name: Name, effect: Effect.Effect<A, E, R>) =>
    around(
      name,
      Effect.gen(function* () {
        const at = sends++;
        const slow = late;
        late = undefined;
        if (slow) yield* slow;
        // No two tries share a second, so a second commit of the same content has its own id.
        yield* TestClock.adjust("1 second");
        if (plan.refuse?.at === at) return yield* new Errors.HostRefused({ reason: "denied" });
        if (plan.lose?.at !== at) return yield* effect;
        const context = yield* Effect.context<R>();
        const landing = Effect.exit(effect).pipe(Effect.provideContext(context));
        if (plan.lose.how === "landed") yield* landing;
        if (plan.lose.how === "late") late = landing;
        return yield* new Errors.WriteMayHaveApplied({ cause });
      }),
    );

  const branches = BranchHosts.local(
    repository,
    watched,
    around(
      "acquire",
      Effect.succeed(
        CodeHost.CommitWriter.of({ write: (ask) => sending("write", committer.write(ask)) }),
      ),
    ),
  );
  /** Git as the publish reads accepted commits through it: a law makes one of its answers a failure, and sees which commits were asked for. */
  const looked: CommitId[] = [];
  const met = <A, E, R>(
    call: Parameters<NonNullable<Plan["git"]>>[0],
    commits: readonly CommitId[],
    real: Effect.Effect<A, E, R>,
  ) =>
    Effect.suspend(() => {
      looked.push(...commits);
      const failure = plan.git?.(call, commits);
      // A law gives a call only a failure that this call has.
      return failure ? Effect.fail(failure as E) : real;
    });
  const seen = Repository.of({
    ...watched,
    readCommit: (id) => met("readCommit", [id], watched.readCommit(id)),
    diff: (from, to) =>
      met(
        "diff",
        [from, to],
        Effect.suspend(() =>
          plan.submodule === to
            ? Effect.fail(new NotAFile({ path: "odd", holds: "submodule" }))
            : watched.diff(from, to),
        ),
      ),
    readFiles: (id, paths) => met("readFiles", [id], watched.readFiles(id, paths)),
    readRefs: (under) => (plan.probe ? Effect.fail(plan.probe) : watched.readRefs(under)),
  });
  const changes = ChangeHosts.local(repository, seen, {
    host,
    patchSets: sets,
    opener: around(
      "opener",
      Effect.succeed(
        CodeHost.OpenWriter.of({ write: (ask) => sending("open", opener.write(ask)) }),
      ),
    ),
  });
  const strict = wrap(f.runner, (tx) => ({
    ...withMail(tx),
    append: (stream, key, row) =>
      row.type === plan.deny
        ? Result.fail(new BadEntry({ part: "body" }))
        : tx.append(stream, key, row),
  }));
  const log = Ledger.of({
    ...strict,
    transaction: (step) => around("ledger", strict.transaction(step)),
    wait: (stream, after) =>
      Effect.andThen(
        Effect.suspend(() => plan.parked ?? Effect.void),
        strict.wait(stream, after),
      ),
  });
  /** The edits of this project, as the rows of a build would say it: whose each one is, and whether it was verified. */
  const edits: {
    readonly owner: typeof Process.Id.Type;
    readonly job: string;
    readonly turn: string;
    readonly verified: boolean;
    readonly project: typeof f.project;
    readonly made: AcceptedEdit;
  }[] = [];
  const finds: unknown[] = [];
  const processes: string[] = [];
  const Started = Schema.Struct({ id: Process.Id, parent: Schema.Struct({ id: Process.Id }) });
  /** The script of `AcceptedEdits`: it reads who is inside whom from the saved processes of the caller's transaction. */
  const accepted = AcceptedEdits.of({
    find: (tx, asked) => {
      finds.push(asked);
      const parents = new Map(
        processes
          .flatMap((name) => tx.read("processes/" + name, Revision.make(0)).entries)
          .filter(({ type }) => type === "starting")
          .map(({ body }) => Schema.decodeUnknownSync(Started)(body))
          .map(({ id, parent }) => [id, parent.id]),
      );
      const within = (owner: string) => {
        for (let at: typeof Process.Id.Type | undefined = asked.issuer; at; at = parents.get(at))
          if (at === owner) return true;
        return false;
      };
      return Result.succeed(
        Option.fromUndefinedOr(
          edits.find(
            ({ owner, job, turn, verified, project, made }) =>
              verified &&
              project === asked.project &&
              job === asked.job &&
              turn === asked.turn &&
              within(owner) &&
              asked.commits.every((id) => made.commits.some(({ commit }) => commit === id)),
          )?.made,
        ),
      );
    },
  });
  const provided = <A, E>(
    effect: Effect.Effect<A, E, Ledger | BranchHosts | ChangeHosts | AcceptedEdits>,
  ) =>
    effect.pipe(
      Effect.provideService(Ledger, log),
      Effect.provideService(AcceptedEdits, accepted),
      Effect.provideService(BranchHosts, {
        ...branches,
        head: (path, name) => reading("head", branches.head(path, name), one),
      }),
      Effect.provideService(ChangeHosts, {
        ...changes,
        lease: plan.lease ?? "exact",
        commit: (path, id) => reading("commit", changes.commit(path, id), one),
        edit: (path, before, id) =>
          Effect.map(reading("edit", changes.edit(path, before, id), one), (view) => ({
            ...view,
            check: reading("check", view.check, one),
            files: reading("files", view.files, one),
          })),
        patchSet: (change, commit) => reading("patchSet", changes.patchSet(change, commit), many),
        host: {
          ...host,
          get: (asked) =>
            reading(
              asked.name === "changeRequest" ? "change" : "changes",
              host.get(asked),
              many,
            ).pipe(Effect.map((found) => tampered(found, plan, counted("change")))),
        },
      }),
    );

  const submit = (yield* controls({ project: f.project, place: f.computer }, [f.host])).forRunner(
    f.runner,
    f.issuer,
  );
  type Job = Effect.Success<ReturnType<typeof f.start>>;
  let serial = 0;
  /** Pauses or resumes one job, as a person does. */
  const hold = (action: "pause" | "resume", { name, id }: Pick<Job, "name" | "id">) =>
    Effect.gen(function* () {
      const to = { name, id, room: f.room, computer: f.computer };
      const ask = control(to, action, "hold-" + ++serial);
      expect((yield* submit(command(ask), "exec", ask))._tag).toBe("accepted");
    }).pipe(Effect.orDie);
  const request = () => EntryId.make("d" + draw.id + "-" + ++serial);
  /** One fresh branch and the process that will own it, started by `parent` or by the root. */
  const site = Effect.fnUntraced(function* (parent?: Pick<Job, "name" | "id">) {
    const n = ++serial;
    const process = yield* f.start(Process.Name.make("change" + n), undefined, parent);
    processes.push(process.name);
    return { branch: branch(f.prefix + "/s" + n), name: process.name, id: process.id, process };
  });
  type Site = Effect.Success<ReturnType<typeof site>>;
  type Binding = Parameters<typeof Publications.bind>[0];
  const bindingOf = (at: Pick<Site, "branch" | "name" | "id">, id: EntryId): Binding => {
    const { attempt: _attempt, ...rest } = f.binding();
    // One sender: each check replays the whole membership, and `BranchWrites` has the laws on a chain of them.
    return {
      ...rest,
      senders: [f.guest],
      branch: at.branch,
      name: at.name,
      id: at.id,
      request: id,
    };
  };
  /** Puts a request in its writer's inbox once, as the project saves it when `issuer` sends it. */
  const send = (b: Binding, issuer = f.issuer, to = b.id) =>
    f.runner
      .transaction((tx) => {
        const stream = asksOf(InboxLedger.streamOf(b.name));
        if (Option.isSome(tx.get(stream, b.request))) return;
        const body = {
          to: { name: b.name, id: to, computer: f.computer, room: f.room },
          send: { issuer, local: b.request },
          senders: [{ _tag: "human", id: "author" }],
          message: { _tag: "ask" },
        };
        Result.getOrThrow(tx.append(stream, b.request, { type: "addressed", body }));
      })
      .pipe(Effect.orDie);
  /** One call of a fresh binding, as a host that just started makes it. A request nobody sent yet is sent by the root. */
  const publish = (b: Binding, ask: unknown) =>
    Effect.andThen(
      send(b),
      Effect.suspend(() => provided(Publications.bind(b).publish(ask))),
    );
  /** Calls again with the same ask, with nothing in the way, until there is an answer. */
  const settle = Effect.fnUntraced(function* (b: Binding, ask: unknown) {
    meet({});
    for (let tries = 0; tries < 4; tries++) {
      const exit = yield* Effect.exit(publish(b, ask));
      if (Exit.isSuccess(exit)) return exit.value;
      expect(pending(exit)).toBe(true);
    }
    return yield* Effect.die(new Error("the publish never settled"));
  });

  let texts = 0;
  /** The drawn commits as edits of `from`, and the files each one leaves. */
  const chain = (from: Files = seed, steps = draw.steps) => {
    const commits: NewCommit[] = [];
    const after: Files[] = [];
    let files = from;
    for (const [index, step] of steps.entries()) {
      const next = new Map(files);
      let edit: FileEdit = {};
      for (const { slot: at, remove: gone } of step) {
        const path = paths[at]!;
        if (Object.hasOwn(edit, path)) continue;
        const held = next.get(path);
        if (gone && held) {
          next.delete(path);
          edit = { ...edit, ...remove(path) };
          continue;
        }
        const text = path + ++texts;
        next.set(path, { mode: held?.mode ?? "100644", text });
        edit = { ...edit, ...write(path, text) };
      }
      files = next;
      after.push(files);
      commits.push({ message: `commit ${index + 1}\n\nof ${++texts}`, edit });
    }
    return { commits, after };
  };
  /** A file one commit removes and the next adds back is a new file: it is not executable any more. */
  const back: ReturnType<typeof chain> = {
    commits: [
      { message: "gone", edit: remove("run.sh") },
      { message: "back", edit: write("run.sh", "again") },
    ],
    after: [
      new Map([...seed].filter(([path]) => path !== "run.sh")),
      new Map([...seed, ["run.sh", { mode: "100644", text: "again" }]]),
    ],
  };
  /** A commit someone else made. */
  const foreign = Effect.fnUntraced(function* (
    parents: readonly [CommitId, ...CommitId[]],
    edit: FileEdit,
    message: string,
  ) {
    const changed: Edit = new Map(
      Object.entries(edit).map(([path, file]) => [
        Path.make(path),
        file === "absent" ? file : Result.getOrThrow(Base64.decode(file)),
      ]),
    );
    const tree = yield* git.editTree(parents[0], changed);
    return (yield* git.writeCommit({ tree, parents, author: seeder, message })).id;
  }, Effect.orDie);
  /** Another person's commit with the parent, files and message of this one. */
  const copy = Effect.fnUntraced(function* (of: CommitId) {
    const { parents, tree, message } = yield* git.readCommit(of);
    if (!isReadonlyArrayNonEmpty(parents)) return yield* Effect.die("a first commit has no copy");
    return (yield* git.writeCommit({ tree, parents, author: seeder, message })).id;
  }, Effect.orDie);
  /** A commit made with plain Git: each path gets this file with its mode, or none. */
  const plain = Effect.fnUntraced(function* (
    parent: CommitId,
    edit: ReadonlyMap<string, { readonly mode: Mode; readonly content: Uint8Array } | undefined>,
    message: string,
  ) {
    const now = yield* cell.get;
    const files = new Map(
      [...now.trees.get(now.commits.get(parent)!.tree)!].map(([path, { mode, blob }]) => [
        path,
        { mode, content: now.blobs.get(blob)! },
      ]),
    );
    for (const [path, file] of edit)
      if (file) files.set(Path.make(path), file);
      else files.delete(Path.make(path));
    const made = yield* Git.tree(now, files).pipe(Effect.provide(Digest.layerWebCrypto));
    yield* cell.set(made.store);
    return (yield* git.writeCommit({ tree: made.id, parents: [parent], author: seeder, message }))
      .id;
  }, Effect.orDie);
  /** Saves commits the repository holds as one accepted edit. */
  const accept = Effect.fnUntraced(function* (
    ids: NonEmptyReadonlyArray<CommitId>,
    parent: CommitId,
    of: { readonly job: string; readonly turn: string } & Partial<(typeof edits)[number]>,
  ) {
    const commits = yield* Effect.forEach(ids, (id) =>
      Effect.map(git.readCommit(id), ({ tree }) => ({ commit: id, tree })),
    ).pipe(Effect.orDie);
    const made = { edit: EntryId.make("edit" + ++serial), parent, commits };
    edits.push({ owner: f.issuer, verified: true, project: f.project, made, ...of });
    return made;
  });
  /** Makes the drawn commits in the repository, one on the other. */
  const make = Effect.fnUntraced(function* (commits: readonly NewCommit[], base: CommitId) {
    const ids: CommitId[] = [];
    for (const { edit, message } of commits)
      ids.push(yield* foreign([ids.at(-1) ?? base], edit, message));
    return ids;
  });
  /** A request that names these commits, once they are made and saved as its job's accepted edit. */
  const asking = Effect.fnUntraced(function* <A extends object>(
    commits: readonly NewCommit[],
    base: CommitId,
    fields: A,
    extra: object,
  ) {
    const from = { job: "job" + draw.id, turn: "turn" + ++serial, ...extra };
    const ids = yield* make(commits, base);
    if (isReadonlyArrayNonEmpty(ids)) yield* accept(ids, base, { job: from.job, turn: from.turn });
    return { ...fields, ...from, target: "main", commits: ids, ...extra };
  });
  const propose = (commits: readonly NewCommit[], base: CommitId = root.id, extra = {}) =>
    asking(
      commits,
      base,
      { _tag: "propose", base, title: "title " + draw.word, description: "description" },
      extra,
    );
  const push = (commits: readonly NewCommit[], change: number, parent: CommitId, extra = {}) =>
    asking(commits, parent, { _tag: "push", change, parent }, extra);

  const headOf = (name: Ref.BranchName) =>
    Effect.map(cell.get, (now) => now.refs.get(Ref.toRef(name)));
  /** Points a branch with plain Git, as another person would. */
  const point = (name: Ref.BranchName, to: CommitId | undefined) =>
    Effect.gen(function* () {
      const now = yield* cell.get;
      const next = new Map(now.refs);
      if (to === undefined) next.delete(Ref.toRef(name));
      else {
        next.set(Ref.toRef(name), to);
        refs.push({ ref: Ref.toRef(name), to, by: "person" });
      }
      yield* cell.set({ ...now, refs: next });
    });
  /** The commits from `base` to the branch's head, oldest first, each with its files. */
  const history = Effect.fnUntraced(function* (name: Ref.BranchName, base: CommitId) {
    const now = yield* cell.get;
    const found: { id: CommitId; parents: readonly CommitId[]; message: string; files: Files }[] =
      [];
    for (let at = now.refs.get(Ref.toRef(name)); at !== undefined && at !== base;) {
      const { id, parents, message, tree }: Commit.Commit = now.commits.get(at)!;
      const files: Files = new Map(
        [...now.trees.get(tree)!].map(([path, { mode, blob }]) => [
          path,
          { mode, text: new TextDecoder().decode(now.blobs.get(blob)) },
        ]),
      );
      found.unshift({ id, parents, message, files });
      at = parents[0];
    }
    return found;
  });
  /** Each commit from `base` to the branch's head, oldest first, by its id and its tree. */
  const treesOf = Effect.fnUntraced(function* (name: Ref.BranchName, base: CommitId) {
    const { commits } = yield* cell.get;
    return (yield* history(name, base)).map(({ id }) => ({ id, tree: commits.get(id)!.tree }));
  });
  /** The branch holds exactly the asked commits on `base`, each made once and moved to once. Answers their ids. */
  const holds = Effect.fnUntraced(function* (
    name: Ref.BranchName,
    { commits, after }: ReturnType<typeof chain>,
    base: CommitId = root.id,
  ) {
    const found = yield* history(name, base);
    const ids = found.map(({ id }) => id);
    expect(found.map(({ message }) => message)).toEqual(commits.map(({ message }) => message));
    expect(found.map(({ parents }) => parents)).toEqual(ids.map((_, i) => [ids[i - 1] ?? base]));
    expect(found.map(({ files }) => files)).toEqual(after);
    return ids;
  });
  const movesOf = (name: Ref.BranchName) =>
    moves.filter((move) => move.branch === name).map((move) => move.to);
  const changesOf = (name: Ref.BranchName) =>
    host
      .get(
        Read.Read.changeRequests(
          repository,
          new ChangeRequest.Filter({
            source: new ChangeRequest.SourceBranch({ repository: Option.some(repository), name }),
          }),
        ),
      )
      .pipe(Effect.orDie);
  /** Opens a change by hand, as the publish itself would unless `over` says otherwise. */
  const openBy = (
    name: Ref.BranchName,
    over: { readonly target?: Ref.BranchName; readonly title?: string; readonly draft?: boolean },
  ) =>
    opener
      .write(
        Write.Write.open(
          repository,
          new ChangeRequest.OpenAsk({
            source: { repository, name },
            target: main,
            title: "title " + draw.word,
            description: "",
            draft: false,
            ...over,
          }),
        ),
      )
      .pipe(Effect.orDie);
  const rowsOf = (stream: string) => read(f.runner, stream).pipe(Effect.orDie);
  /** What the answered row of this binding's request saved beside its answer, or undefined with no such row. */
  const causeOf = (b: Binding) =>
    Effect.map(rowsOf(outcomes), (rows) => {
      const Saved = Schema.Struct({ id: Process.Id, request: EntryId, cause: Schema.Json });
      return rows
        .filter(({ type }) => type === "answered")
        .map(({ body }) => Schema.decodeUnknownSync(Saved)(body))
        .find((saved) => saved.id === b.id && saved.request === b.request)?.cause;
    });
  const idOf = (change: number) =>
    new ChangeRequest.ChangeRequestId({
      repository,
      number: ChangeRequest.ChangeNumber.make(change),
    });
  const owned = (change: number, project = f.project) =>
    f.runner.transaction((tx) => Publications.owned(tx, project, idOf(change))).pipe(Effect.orDie);
  /** The host's own number for a commit of a change. */
  const setOf = (change: number, commit: CommitId) =>
    sets.read(idOf(change)).pipe(
      Effect.orDie,
      Effect.map((all) => Option.getOrThrow(all).findLast((set) => set.commit === commit)?.number),
    );
  return {
    ...f,
    root: root.id,
    /** Another commit the repository holds, for a second parent. */
    other: yield* foreign([root.id], write("made", "other"), "other"),
    main,
    openBy,
    causeOf,
    meet,
    calls: () => calls,
    sends: () => sends,
    /** The slow send of an earlier publish lands now. */
    arrive: Effect.suspend(() => {
      const slow = late ?? Effect.void;
      late = undefined;
      return slow;
    }),
    /** The points of the last publish that were reads of the host. */
    readsAt: () => calls.flatMap((name, at) => (reads.includes(name) ? [at] : [])),
    request,
    hold,
    site,
    bindingOf,
    publish,
    settle,
    chain,
    back,
    plain,
    accept,
    make,
    send,
    propose,
    push,
    /** What `AcceptedEdits` was asked, in order. */
    finds,
    /** Every accepted commit a publish asked Git for, in order. */
    looked,
    headOf,
    point,
    copy,
    foreign,
    commitOf: (id: CommitId) => Effect.orDie(git.readCommit(id)),
    history,
    treesOf,
    holds,
    movesOf,
    refs,
    /** Runs a look of the host at this project's saved rows and at its change host. No plan touches it, and it is no point of a publish. */
    looking: <A, E>(effect: Effect.Effect<A, E, Ledger | ChangeHosts>) =>
      effect.pipe(
        Effect.provideService(Ledger, wrap(f.runner, withMail)),
        Effect.provideService(ChangeHosts, changes),
      ),
    changesOf,
    idOf,
    rowsOf,
    streams: Stream.runCollect(f.runner.streams("")).pipe(Effect.orDie),
    owned,
    setOf,
    seed,
  };
}, Effect.provide(Digest.layerWebCrypto));

function tampered<A>(found: A, { change, listed }: Plan, count: number): A {
  const one = Schema.is(ChangeRequest.ChangeRequest);
  if (change && Option.isOption(found) && Option.isSome(found)) {
    const value: unknown = found.value;
    // Only a single change request is an Option among the reads this publishes with.
    if (one(value)) Object.assign(found, { value: change(value, count) });
  }
  if (listed && Array.isArray(found))
    for (const [at, value] of found.entries()) if (one(value)) found[at] = listed(value);
  return found;
}

/** The caller must wait and call again: nobody knows yet, or the plan killed the process. */
export const pending = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) &&
  Option.match(Cause.findErrorOption(exit.cause), {
    onNone: () => Cause.squash(exit.cause) === "killed",
    onSome: (error) => Schema.is(Schema.Struct({ _tag: Schema.Literal("Pending") }))(error),
  });
