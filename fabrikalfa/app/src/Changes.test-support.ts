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
import { Change, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, type Ledger, LedgerMiddleware, RemoteLedger, StorageFailed } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { BranchHosts, ChangeHosts, type ControlAuthority, SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  type Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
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

// Every member may pause and resume here. No law of this file is about who may.
const authority: ControlAuthority = {
  verify: () => Result.fail("denied"),
  policy: () => ({ project: "allow" }),
};

// The reviewed program itself, under a fixed version, so every process of one law installs the same one.
const version = ProgramVersion.make("c".repeat(64));
export const pack = assemble("fabrika", [
  { path: "changerequest.fab.ts", version, load: Effect.succeed({ ...changerequest, version }) },
]);
type Pack = Effect.Success<typeof pack>;

/** What the host does around a call: a law makes it fail, or stops the process just after it. */
interface Meets {
  readonly read: Effect.Effect<void, Errors.HostUnavailable>;
  readonly write: <A, E, R>(
    what: "commit" | "open",
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | Errors.HostUnavailable | Errors.HostRefused, R>;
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
        description: change.description,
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

export const Target = Schema.Struct({ name: Process.Name, id: Process.Id, owner: Process.Id });
/** One use of the publish tool as the program hands it over, with the host's own binding for its process. A law that asks for
 * these makes the call itself. */
export interface Handed {
  readonly input: Parameters<Context.Service.Shape<typeof changerequest.Publish>["call"]>[0];
  readonly recipient: string;
  readonly bound: Effect.Success<ReturnType<Node.PublishingHost["bind"]>>;
}

type Resolved = Effect.Success<ReturnType<Pack["resolve"]>>;
/** The pack, with some of what it resolves to replaced. */
export const swapped = (from: Pack, other: Partial<Resolved>): Pack => ({
  ...from,
  resolve: (...args) => Effect.map(from.resolve(...args), (loaded) => ({ ...loaded, ...other })),
});

const down = new StorageFailed({ cause: Redacted.make("private") });
/** How a read of the installer's Ledger goes wrong. */
interface Broken {
  readonly at: "streams" | "transaction";
  readonly how: "fails" | "dies";
}

/** One project file with the reviewed pack mounted. Each `open` is a fresh runner on it, for one of two senders. */
export const prepare = Effect.fnUntraced(function* (
  file: string,
  installed: Pack,
  initial: boolean,
  poll: Duration.Duration,
) {
  const { caller, alternate, device } = yield* mounted(file, installed, initial);
  const people = { caller, alternate };
  const tree = Tree.layer({ project, computer: place, senders: [people.caller] });
  /** What the app's installer makes of a pack. */
  const select = (from: Pack) =>
    Effect.scoped(
      Effect.gen(function* () {
        const db = Sqlite.fromNodeSqlite(yield* database(file));
        return yield* installChanges(from, {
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
  const selected = yield* select(installed);
  const others = {
    name: yield* select(swapped(installed, { name: "/packs/fabrika/other" })),
    version: yield* select(swapped(installed, { version: ProgramVersion.make("d".repeat(64)) })),
  };
  const { program } = selected;
  const open = Effect.fnUntraced(function* (
    who: keyof typeof people,
    {
      handed,
      answering,
      as,
    }: {
      /** Runs just before the installer sends an answer, when its publish is over. */
      readonly answering?: Effect.Effect<void>;
      readonly handed?: (
        use: Handed,
        call: (input: Handed["input"]) => Effect.Effect<void>,
      ) => Effect.Effect<void>;
      /** The installer holds the program under another name or version than the runner does. */
      readonly as?: "name" | "version";
    } = {},
  ) {
    const sender = people[who];
    const senders = [sender] as const;
    const door = SendDoor.bound(project, place, senders);
    let trusted: Node.PublishingHost | undefined;
    let looks = 0;
    let broken: Broken | undefined;
    let early = false;
    /** The installer's Ledger, with each of its reads counted, and one of them out of order while a law says so. */
    const watched = (ledger: Ledger["Service"]): Ledger["Service"] => ({
      ...ledger,
      read: (...args) =>
        ledger.read(...args).pipe(Stream.filter(({ type }) => !early || type !== "started")),
      streams: (...args) => {
        looks++;
        if (broken?.at !== "streams") return ledger.streams(...args);
        return broken.how === "fails" ? Stream.fail(down) : Stream.die("private");
      },
      transaction: (...args) => {
        looks++;
        if (broken?.at !== "transaction") return ledger.transaction(...args);
        return broken.how === "fails" ? Effect.fail(down) : Effect.die("private");
      },
    });
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        programs: [program],
        versions: new Map([[program, version]]),
        senders,
        authority,
      },
      (host) => {
        trusted = host;
        return Effect.gen(function* () {
          const provided = yield* (as ? others[as] : selected).services({
            ...host,
            ledger: watched(host.ledger),
            bind: (...args) => {
              looks++;
              return host.bind(...args).pipe(
                Effect.map((bound) => ({
                  ...bound,
                  answer: (...reply: Parameters<typeof bound.answer>) =>
                    Effect.andThen(answering ?? Effect.void, bound.answer(...reply)),
                })),
              );
            },
          });
          const real = Context.get(provided, changerequest.Publish);
          return Context.add(provided, changerequest.Publish, {
            ...real,
            call: Effect.fnUntraced(function* (input) {
              if (!handed) return yield* real.call(input);
              const message = yield* Schema.decodeUnknownEffect(Schema.Json)(input.message);
              const bound = yield* host.bind(
                "/packs/fabrika/changerequest",
                version,
                input.id,
                message,
              );
              yield* handed({ input, recipient: bound.recipient, bound }, real.call);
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
        { target = "main", path = String(repository), room = "/public" } = {},
      ) {
        const prompt = yield* runner
          .fabsh({ packs: new Map([["fabrika", installed]]) })
          .prompt(room);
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
    /** Pauses or resumes the process a `start` gave this alias. */
    const control = (
      action: "pause" | "resume",
      alias: string,
      to: Parameters<typeof runner.submit>[0],
    ) =>
      runner.control(`${action} @${alias}`, "prompt", {
        _tag: action,
        name: Process.Name.make(alias),
        to,
        local: Program.DeliveryId.make(crypto.randomUUID()),
      });
    /** Changes the project's rooms, as this runner's sender. */
    const change = Effect.fnUntraced(function* (body: Schema.Json) {
      const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
        Effect.provide(Identity.stamp),
        Effect.provideService(Identity.Senders, Effect.succeed(senders)),
      );
      yield* ledger.append(
        Tree.stream,
        EntryId.make(crypto.randomUUID()),
        stamp({ type: "changed", body, metadata: { tree: { project, sentAt: 1 } } }),
      );
    });
    /** A room whose use a law can take away. Every member may always use `/public` itself. */
    const team = {
      add: change({
        _tag: "added",
        parent: "public",
        entry: { name: "team", kind: "room", id: "team" },
        access: "inherited",
      }),
      /** From now on nobody may use the room, though all stay members. */
      close: change({ _tag: "restricted", room: "team" }),
      /** Every member may use the closed room again. */
      reopen: Effect.gen(function* () {
        const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
          Effect.provide(Identity.stamp),
          Effect.provideService(Identity.Senders, Effect.succeed(senders)),
        );
        const subject = "human:" + sender.actsFor;
        for (const relation of ["owner", "reader", "user"])
          yield* ledger.append(
            Permissions.STREAM,
            EntryId.make(crypto.randomUUID()),
            stamp({
              type: relation === "owner" ? "First" : "Write",
              body: { object: "room:team", relation, subject },
              metadata: { tree: { project, sentAt: 1 } },
            }),
          );
      }),
    };
    /** Takes the alternate sender's key away for good. The caller stays a member. */
    const revoke = Effect.gen(function* () {
      if (!device || !Sender.guards.command(alternate)) return yield* Effect.die("no device");
      const members = yield* Membership.make.pipe(
        Effect.provide(Identity.layer),
        Effect.provideService(RemoteLedger, ledger),
      );
      const change = Change.Revoked.make({ project, key: alternate.key });
      yield* members.submit(yield* Signed.make(change, device));
    });
    /** Closes a process for good, by the fact the runner itself writes when it stops one. */
    const close = Effect.fnUntraced(function* (
      { name, id }: typeof Target.Type,
      type: "closing" | "released" = "closing",
    ) {
      const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
        Effect.provide(Identity.stamp),
        Effect.provideService(Identity.Senders, Effect.succeed(senders)),
      );
      yield* ledger.append(
        ProcessLedger.streamOf(name),
        EntryId.make(type + ":" + id),
        stamp({
          type,
          body: { _tag: type, process: name, id },
          metadata: { writer: { _tag: "runner" } },
        }),
      );
    });
    return {
      events,
      start,
      submit,
      control,
      ledger,
      close,
      team,
      revoke,
      /** How often the installer read its Ledger or asked to bind. */
      looks: () => looks,
      /** The installer reads its processes as they were before their life was saved as started. */
      starting: () => {
        early = true;
      },
      /** The installer's Ledger answers no call of this kind until told otherwise. */
      upset: (how: Broken | undefined) => {
        broken = how;
        looks = 0;
      },
    };
  });
  return { open, select, ...people };
});

export const write = (path: string, text: string) => ({
  [path]: Base64.encode(new TextEncoder().encode(text)),
});

/** The drawn paths as commits that each surely change something. */
export const commitsOf = (name: string, drawn: readonly (readonly string[])[]) =>
  drawn.map((paths, k) => ({
    message: `${name} commit ${k}`,
    edit: Object.fromEntries(
      paths.flatMap((path) => Object.entries(write("new/" + path, `${name} ${k}`))),
    ),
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
