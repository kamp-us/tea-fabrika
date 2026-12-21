// What the change laws share: the real `changerequest` program on a real project runner, over the local change host.
import {
  ChangeRequest,
  CodeHost,
  type Errors,
  HostAccount,
  Read,
  RepositoryPath,
  Settings,
} from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import * as changerequest from "@kalfa/fabrika/changerequest";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type { Repository } from "@kalfa/git/Repository";
import * as GitSettings from "@kalfa/git/Settings";
import type { Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger, LedgerMiddleware } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { BranchHosts, ChangeHosts, SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Layer, Option, Schema } from "effect";
import { Base64 } from "effect/encoding";

import { installChanges } from "./Changes.ts";
import { computer, database, mounted, place, project, read } from "./CI.test-support.ts";

export const repository = RepositoryPath.RepositoryPath.make("local/try");
export const account = "bot";
export const gitSettings = Schema.decodeUnknownSync(GitSettings.Settings)({
  limits: {
    commits: 1000,
    refs: 1000,
    bytes: 100_000,
    files: 1000,
    diff: 100_000,
    blob: 100_000,
    time: "1 minute",
    remote: "1 minute",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "local host", email: "host@local.invalid" },
});

// The reviewed program itself, under a fixed version, so every process of one law installs the same one.
const version = ProgramVersion.make("c".repeat(64));
export const pack = assemble("fabrika", [
  { path: "changerequest.fab.ts", version, load: Effect.succeed({ ...changerequest, version }) },
]);
type Pack = Effect.Success<typeof pack>;

/** What the host does around a call: a law makes it fail, or stops the process just after it. */
export interface Meets {
  readonly read: Effect.Effect<void, Errors.HostUnavailable>;
  readonly write: <A, E, R>(
    what: "commit" | "open",
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Errors.HostUnavailable, R>;
}

/** The local change host over one repository and one SQLite database. */
export const changeHost = Effect.fnUntraced(function* (
  git: Repository["Service"],
  db: Local.Database,
  meets: Meets,
) {
  const local = yield* Layer.build(
    Local.layer({
      database: db,
      repositories: new Map([[repository, git]]),
      writer: new HostAccount.HostAccount({ id: HostAccount.AccountId.make(7), name: account }),
      settings: { most: Settings.Most.make(100), pollInterval: "1 second" },
    }),
  );
  const host = Context.get(local, CodeHost.CodeHost);
  const patchSets = Context.get(local, Local.PatchSets);
  const committer = Context.get(local, CodeHost.CommitWriter);
  const opener = Context.get(local, CodeHost.OpenWriter);
  const branches = BranchHosts.local(
    repository,
    git,
    Effect.succeed(
      CodeHost.CommitWriter.of({ write: (ask) => meets.write("commit", committer.write(ask)) }),
    ),
  );
  const context = Context.make(BranchHosts, {
    ...branches,
    head: (path, branch) => Effect.andThen(meets.read, branches.head(path, branch)),
  }).pipe(
    Context.add(
      ChangeHosts,
      ChangeHosts.local(repository, git, {
        host,
        patchSets,
        opener: Effect.succeed(
          CodeHost.OpenWriter.of({ write: (ask) => meets.write("open", opener.write(ask)) }),
        ),
      }),
    ),
  );
  /** Every change request of a branch, each with its patch sets, as the host itself holds them. */
  const changesOf = Effect.fnUntraced(function* (branch: string) {
    const source = new ChangeRequest.SourceBranch({
      repository: Option.some(repository),
      name: Ref.BranchName.make(branch),
    });
    const found = yield* host.get(
      Read.Read.changeRequests(repository, new ChangeRequest.Filter({ source })),
    );
    return yield* Effect.forEach(found, (change) =>
      Effect.map(patchSets.read(change.id), (sets) => ({
        number: change.id.number,
        title: change.title,
        sets: Option.getOrThrow(sets).map(({ number, commit }) => ({ number, commit })),
      })),
    );
  });
  /** The commits a branch adds to `base`, oldest first. */
  const historyOf = Effect.fnUntraced(function* (branch: string, base: CommitId) {
    const ref = Ref.toRef(Ref.BranchName.make(branch));
    const found: { readonly id: CommitId; readonly message: string }[] = [];
    let at = (yield* git.readRefs(ref)).find(({ name }) => name === ref)?.commit;
    while (at !== undefined && at !== base) {
      const { id, message, parents } = yield* git.readCommit(at);
      found.unshift({ id, message });
      at = parents[0];
    }
    return found;
  });
  return { context, changesOf, historyOf };
});

class Writer extends LedgerMiddleware.Service<Writer>()("test/Writer", { slot: "writer" }) {}
/**
 * Stands in for the runner's own Ledger, which `ProjectHost` does not hand out yet: the raw Ledger with the two
 * stamps the runner puts on what it writes.
 */
const runnerOf = Effect.fnUntraced(function* (ledger: Ledger["Service"], sender: Sender) {
  const stamps = Layer.merge(
    LedgerMiddleware.layer(
      Writer,
      Effect.succeed(() => Option.some({ _tag: "runner" })),
    ),
    Identity.stamp.pipe(
      Layer.provide(Layer.succeed(Identity.Senders, Effect.succeed([sender] as const))),
    ),
  );
  const built = yield* Layer.build(
    LedgerMiddleware.wrap(Writer, Identity.Stamp).pipe(
      Layer.provide(Layer.merge(stamps, Layer.succeed(Ledger, ledger))),
    ),
  );
  return Context.get(built, Ledger);
});

export const Target = Schema.Struct({ name: Process.Name, id: Process.Id, owner: Process.Id });
/** One use of the publish tool as the program hands it over, with the host's own binding for its process. A law that asks for these has
 * each use handed over twice. */
export interface Handed {
  readonly token: { readonly id: string };
  readonly recipient: string;
  readonly bound: Effect.Success<ReturnType<Node.ProjectHost["bind"]>>;
}

/** One project file with the reviewed pack mounted. Each `open` is a fresh runner on it, for one of two senders. */
export const prepare = Effect.fnUntraced(function* (
  file: string,
  installed: Pack,
  initial: boolean,
  poll: Duration.Duration,
) {
  const people = yield* mounted(file, installed, initial);
  const tree = Tree.layer({ project, computer: place, senders: [people.caller] });
  const selected = yield* Effect.scoped(
    Effect.gen(function* () {
      const db = Sqlite.fromNodeSqlite(yield* database(file));
      return yield* installChanges(installed, {
        repository,
        relationships: [
          {
            subject: "program:fabrika/changerequest",
            relation: "pusher",
            object: `branches:${repository}/fabrikalfa/**`,
          },
        ],
        poll,
      }).pipe(Effect.provide(tree.pipe(Layer.provide(Sqlite.layer(db)))));
    }),
  );
  const { program } = selected;
  const open = Effect.fnUntraced(function* (
    who: keyof typeof people,
    handed?: (use: Handed) => void,
  ) {
    const sender = people[who];
    const senders = [sender] as const;
    const door = SendDoor.bound(project, place, senders);
    let trusted: Node.ProjectHost | undefined;
    const runner = yield* Node.openWith(
      { file, computer, programs: [program], versions: new Map([[program, version]]), senders },
      (host) => {
        trusted = host;
        return Effect.gen(function* () {
          const provided = yield* selected.services({
            ...host,
            runner: yield* runnerOf(host.ledger, sender),
          });
          const real = Context.get(provided, changerequest.Publish);
          return Context.add(provided, changerequest.Publish, {
            ...real,
            call: Effect.fnUntraced(function* (input) {
              if (handed) {
                const message = yield* Schema.decodeUnknownEffect(Schema.Json)(input.message);
                const bound = yield* host.bind(
                  "/packs/fabrika/changerequest",
                  version,
                  input.id,
                  message,
                );
                handed({ token: input.token, recipient: bound.recipient, bound });
              }
              yield* real.call(input);
              // A program that wakes hands its unanswered use over again, with the same token.
              if (handed) yield* real.call(input);
            }, Effect.orDie),
          });
        });
      },
    );
    if (!trusted) return yield* Effect.die("installer missing");
    const { ledger } = trusted;
    /** The program's published events, once there are `count` of them. */
    const events = Effect.fnUntraced(function* (target: typeof Target.Type, count: number) {
      const started = (yield* read(ledger, ProcessLedger.streamOf(target.name)))
        .map((row) => row.body)
        .filter(Schema.is(ProcessLedger.Started))
        .find((row) => row.id === target.id);
      if (!started) return yield* Effect.die("missing process journal");
      const stream = "journal/" + started.journal;
      for (;;) {
        const revision = yield* ledger.transaction((tx) => tx.head(stream).revision);
        const { found } = yield* ledger.transaction((tx) => ({
          found: ProcessLedger.publications(tx, { ...target, program, version }),
        }));
        const rows = Option.getOrUndefined(yield* found)?.events ?? [];
        if (rows.length >= count)
          return rows.map(({ event, metadata }) => ({ event, identity: metadata.identity }));
        yield* ledger.wait(stream, revision).pipe(
          Effect.timeoutOrElse({
            duration: "8 seconds",
            orElse: () => Effect.die(`${rows.length} of ${count} events came`),
          }),
        );
      }
    });
    /** Starts one `changerequest` process for a branch. */
    const start = Effect.fnUntraced(
      function* (
        alias: string,
        branch: string,
        { target = "main", path = String(repository) } = {},
      ) {
        const prompt = yield* runner
          .fabsh({ packs: new Map([["fabrika", installed]]) })
          .prompt("/public");
        const imported = yield* prompt.line("from /packs/fabrika use changerequest");
        if (imported._tag !== "local") return yield* Effect.die(imported);
        const line = yield* prompt.line(
          `changerequest --repository ${path} --branch ${branch} --target ${target} as ${alias}`,
        );
        if (line._tag !== "accepted") return yield* Effect.die(line);
        const accepted = (yield* runner.find()).find(
          (row) => row.decision._tag === "accepted" && row.decision.entry === line.entry,
        )!;
        const step = yield* Effect.repeat(runner.step(accepted.send), {
          until: (value) => !!value,
        });
        if (step?.result._tag !== "started") return yield* Effect.die("no started decision");
        const { to } = step.result;
        return { to, target: Target.make({ name: to.name, id: to.id, owner: step.to.id }) };
      },
      Effect.provideService(SendDoor, door),
    );
    const submit = (to: Parameters<typeof runner.submit>[0], id: string, message: Schema.Json) =>
      runner
        .submit(to, Program.DeliveryId.make(id), message)
        .pipe(Effect.provideService(SendDoor, door));
    return { events, start, submit };
  });
  return { open, ...people };
});

export const write = (path: string, text: string) =>
  ({ _tag: "write", path, base64: Base64.encode(new TextEncoder().encode(text)) }) as const;

/** The drawn paths as commits that each surely change something. */
export const commitsOf = (name: string, drawn: readonly (readonly string[])[]) =>
  drawn.map((paths, k) => ({
    message: `${name} commit ${k}`,
    edits: [...new Set(paths)].map((path) => write("new/" + path, `${name} ${k}`)),
  }));

/** A3's one request: three commits, then the open. The messages have a body and a last line end, as Git's own tools write them. */
export const asker = { job: "job", turn: "turn" };
export const commits = commitsOf("tea", [["a"], ["a", "b"], ["c"]]).map((commit) => ({
  ...commit,
  message: commit.message + "\n\nWhy it changed.\n",
}));
export const propose = (base: string) => ({
  _tag: "propose",
  data: { ...asker, base, title: "Tea", description: "", commits },
});
