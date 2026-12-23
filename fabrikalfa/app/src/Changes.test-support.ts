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
import * as Commit from "@kalfa/git/Commit";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import type { Repository } from "@kalfa/git/Repository";
import * as GitSettings from "@kalfa/git/Settings";
import { Path, TreeId } from "@kalfa/git/Tree";
import type { Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger, Revision, StorageFailed } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { AcceptedEdits, BranchHosts, ChangeHosts, type ControlAuthority, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { type Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Layer, Option, Redacted, Result, Schema } from "effect";
import { Base64 } from "effect/encoding";

import { installChanges } from "./Changes.ts";
import { computer, database, mounted, place, project, read, Target } from "./CI.test-support.ts";
import { type Beside, besideFrom, handsOn } from "./Runner.test-support.ts";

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
/** The reviewed program, beside what else a law puts in its room. */
export const packWith = (others: readonly Parameters<typeof assemble>[1][number][] = []) =>
  assemble("fabrika", [
    { path: "changerequest.fab.ts", version, load: Effect.succeed({ ...changerequest, version }) },
    ...others,
  ]);
export const pack = packWith();
type Pack = Effect.Success<typeof pack>;

/** One accepted edit, with the job and turn that may name it. */
const Accepted = Schema.Struct({
  job: Schema.String,
  turn: Schema.String,
  edit: EntryId,
  parent: CommitId,
  commits: Schema.NonEmptyArray(Schema.Struct({ commit: CommitId, tree: TreeId })),
});
type Accepted = typeof Accepted.Type;
/** The accepted edits as text, for a later process to start from. */
export const Edits = Schema.fromJsonString(Schema.Array(Accepted));

/**
 * What a build and its check leave behind: commits in the repository, saved as the edit of one job and turn. Whoever sends the request may
 * name it, since the laws of `Publications` say who may, and a member sends each request here.
 */
export const editsOf = (git: Repository["Service"], known: readonly Accepted[] = []) => {
  const all = [...known];
  const service = AcceptedEdits.of({
    find: (_tx, { job, turn, commits }) =>
      Result.succeed(
        Option.fromUndefinedOr(
          all.findLast(
            (each) =>
              each.job === job &&
              each.turn === turn &&
              commits.every((id) => each.commits.some(({ commit }) => commit === id)),
          ),
        ),
      ),
  });
  /** Makes the drawn commits on `parent` and gives their ids. */
  const make = Effect.fnUntraced(function* (parent: CommitId, commits: Drawn) {
    const made: { readonly commit: CommitId; readonly tree: TreeId }[] = [];
    for (const { message, edit } of commits) {
      const on = made.at(-1)?.commit ?? parent;
      const tree = yield* git.editTree(
        on,
        new Map(
          Object.entries(edit).map(([path, text]) => [
            Path.make(path),
            text === "absent" ? text : Result.getOrThrow(Base64.decode(text)),
          ]),
        ),
      );
      const { id } = yield* git.writeCommit({ tree, parents: [on], author: builder, message });
      made.push({ commit: id, tree });
    }
    return made;
  }, Effect.orDie);
  return {
    service,
    /** The accepted edits so far. */
    all: (): readonly Accepted[] => all,
    /** Commits that nobody accepted, by id. */
    unaccepted: (parent: CommitId, commits: Drawn) =>
      Effect.map(make(parent, commits), (made) => made.map(({ commit }) => commit)),
    /** Makes the commits, saves them as this job's accepted edit, and gives the ids a request names. `from` is the parent it is saved with. */
    accept: Effect.fnUntraced(function* (
      { job, turn }: { readonly job: string; readonly turn: string },
      parent: CommitId,
      commits: Drawn,
      from: CommitId = parent,
    ) {
      const [first, ...rest] = yield* make(parent, commits);
      if (first)
        all.push({
          job,
          turn,
          edit: EntryId.make("edit" + all.length),
          parent: from,
          commits: [first, ...rest],
        });
      return first ? [first, ...rest].map(({ commit }) => commit) : [];
    }),
  };
};
/**
 * Saves the newest accepted edit as `edit` and `verify` save one, for a project whose own `find` reads the rows. That real rows look like
 * these is what N12 in `AcceptedEdits.integration.test.ts` shows. No ticket is asked about here, so the row of the request is left out.
 */
export const saveNewest = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  { all }: ReturnType<typeof editsOf>,
) {
  const { job, turn, edit, parent, commits } = all().at(-1)!;
  const { tree } = commits.at(-1)!;
  const rows = {
    accepted: { request: edit, edit: { job, turn, request: edit, parent, commits, tree } },
    verified: { request: EntryId.make("check-" + edit), edit },
  };
  for (const [type, row] of Object.entries(rows))
    yield* ledger.append("edits/" + project, child(EntryName.make(type), row.request), {
      type,
      body: { _tag: type, ...row },
    });
});
const builder = new Commit.Signature({
  name: "builder",
  email: "builder@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});
type Drawn = readonly {
  readonly message: string;
  readonly edit: Readonly<Record<string, string>>;
}[];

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
  known: readonly Accepted[] = [],
) {
  const edits = editsOf(git, known);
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
    Context.add(AcceptedEdits, edits.service),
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
  return { context, changesOf, historyOf, edits };
});

/** One use of the publish tool as the program hands it over, with the host's own binding for its process. A law that asks for
 * these makes the call itself. */
export interface Handed {
  readonly input: Parameters<Context.Service.Shape<typeof changerequest.Publish>["call"]>[0];
  readonly recipient: string;
  readonly bound: Effect.Success<ReturnType<Node.PublishingHost["bind"]>>;
}

const readAnswer = Schema.decodeUnknownOption(
  Schema.TaggedStruct("@published", {
    data: Schema.Struct({ result: Schema.Struct({ value: Schema.JsonObject }) }),
  }),
);

type Resolved = Effect.Success<ReturnType<Pack["resolve"]>>;
/** The pack, with some of what it resolves to replaced. */
export const swapped = (from: Pack, other: Partial<Resolved>): Pack => ({
  ...from,
  resolve: (...args) => Effect.map(from.resolve(...args), (loaded) => ({ ...loaded, ...other })),
});

const down = new StorageFailed({ cause: Redacted.make("private") });
/** How a read of the installer's Ledger goes wrong: each one, or only each second one. */
interface Broken {
  readonly at: "every" | "second";
  readonly how: "fails" | "dies";
}

/** A project that its own approved file set up: who opens it, and what the setup gave. */
export interface SetUp {
  readonly people: Record<"caller" | "alternate", typeof Sender.cases.command.Type>;
  readonly access: Effect.Success<ReturnType<typeof Node.setUp>>;
  readonly verify: ControlAuthority["verify"];
}

/** One project file with the reviewed pack mounted. Each `open` is a fresh runner on it, for one of two senders. */
export const prepare = Effect.fnUntraced(function* (
  file: string,
  installed: Pack,
  initial: boolean,
  poll: Duration.Duration,
  hosts: Context.Context<BranchHosts | ChangeHosts | AcceptedEdits>,
  given?: SetUp,
) {
  const { caller, alternate, device } = given
    ? { ...given.people, device: undefined }
    : yield* mounted(file, installed, initial);
  const people = { caller, alternate };
  const tree = Tree.layer({ project, computer: place, senders: [people.caller] });
  /** Runs on the project's tree, while no runner has the file open. */
  const onTree = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const db = Sqlite.fromNodeSqlite(yield* database(file));
        return yield* effect.pipe(Effect.provide(tree.pipe(Layer.provide(Sqlite.layer(db)))));
      }),
    );
  /** What the app's installer makes of a pack. */
  const select = (from: Pack) =>
    onTree(
      installChanges(from, {
        repository,
        target: Ref.BranchName.make("main"),
        relationships: given?.access.relationships ?? [
          {
            subject: "program:fabrika/changerequest",
            relation: "pusher",
            object: `branches:${repository}/fabrikalfa/**`,
          },
        ],
        poll,
      }).pipe(Effect.provideContext(hosts)),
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
      asking,
      admissions = [],
      as,
      beside = { programs: [], versions: new Map() },
    }: {
      /** Runs just before the installer sends an answer, when its publish is over. */
      readonly answering?: Effect.Effect<void>;
      /** Runs when a woken writer asks what others pushed, before it hears it. */
      readonly asking?: Effect.Effect<void>;
      /** More rules on what the project saves. One that refuses a row holds the runner right before it, since it tries again. */
      readonly admissions?: Parameters<typeof Node.openWith>[0]["admissions"];
      readonly handed?: (
        use: Handed,
        call: (input: Handed["input"]) => Effect.Effect<void>,
      ) => Effect.Effect<void>;
      /** The installer holds the program under another name or version than the runner does. */
      readonly as?: "name" | "version";
      readonly beside?: Beside;
    } = {},
  ) {
    const sender = people[who];
    const senders = [sender] as const;
    let trusted: Node.PublishingHost | undefined;
    let outcome: Context.Service.Shape<typeof changerequest.Outcome> | undefined;
    const ports: string[] = [];
    let looks = 0;
    let histories = 0;
    let broken: Broken | undefined;
    let early = false;
    /** The installer's Ledger, with each of its reads counted, and one of them out of order while a law says so. */
    const watched = (ledger: Ledger["Service"]): Ledger["Service"] => ({
      ...ledger,
      transaction: (step) => {
        looks++;
        if (!broken || (broken.at === "second" && looks % 2 === 1))
          return ledger.transaction((tx) =>
            step({
              ...tx,
              read: (...args) => {
                if (args[0].startsWith("journal/")) histories++;
                const page = tx.read(...args);
                if (!early) return page;
                return { ...page, entries: page.entries.filter(({ type }) => type !== "started") };
              },
              head: (stream) => {
                const head = tx.head(stream);
                if (!early) return head;
                const hidden = tx
                  .read(stream, Revision.make(0))
                  .entries.filter(({ type }) => type === "started").length;
                return { ...head, revision: Revision.make(head.revision - hidden) };
              },
            }),
          );
        return broken.how === "fails" ? Effect.fail(down) : Effect.die("private");
      },
      // A row that is not there yet wakes nobody.
      wait: (stream, seen) =>
        Effect.repeat(Effect.sleep("5 millis"), { until: () => !early }).pipe(
          Effect.andThen(ledger.wait(stream, seen)),
        ),
    });
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        programs: [program, ...beside.programs],
        versions: new Map<Program.Any, string>([[program, version], ...beside.versions]),
        senders,
        admissions,
        authority: given ? { ...authority, verify: given.verify } : authority,
        ...(given ? { access: given.access } : {}),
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
          ports.push(...provided.mapUnsafe.keys());
          const real = Context.get(provided, changerequest.Publish);
          outcome = Context.get(provided, changerequest.Outcome);
          const found = Context.get(provided, changerequest.Outside);
          return Context.add(provided, changerequest.Outside, {
            ...found,
            call: (input) => Effect.andThen(asking ?? Effect.void, found.call(input)),
          }).pipe(
            Context.add(changerequest.Publish, {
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
            }),
          );
        });
      },
    );
    if (!trusted) return yield* Effect.die("installer missing");
    const { ledger } = trusted;
    const hands = handsOn({
      runner,
      ledger,
      pack: installed,
      name: "changerequest",
      program,
      version,
      sender,
      alternate,
      device,
    });
    /** Starts one `changerequest` process for a branch. */
    const start = (
      alias: string,
      branch: string,
      { target = "main", path = String(repository), room = "/public" } = {},
    ) =>
      hands.start(
        `changerequest --repository ${path} --branch ${branch} --target ${target} as ${alias}`,
        room,
      );
    /** Starts the program in a room under a name of its own, with nothing asked of it. */
    const begin = (name: typeof Process.Name.Type, room: string) =>
      runner
        .start(
          { name, room, id: Program.DeliveryId.make(name) },
          {
            name,
            program,
            version,
            args: { repository: String(repository), branch: "work/" + name, target: "main" },
          },
        )
        .pipe(
          Effect.provide(Tree.layer({ project, computer: place, senders })),
          Effect.provideService(Ledger, ledger),
        );
    /** Ends a process for good, by the line a member types. */
    const kill = Effect.fnUntraced(function* (to: Parameters<typeof runner.submit>[0]) {
      const { pid } = yield* Effect.flatMap(runner.whereis(to.name), Effect.fromOption);
      return yield* runner.control(`kill @${to.name} --yes`, "prompt", {
        action: "kill",
        to: { ...to, pid },
        local: Program.DeliveryId.make(crypto.randomUUID()),
        confirmation: "confirmed",
      });
    });
    const answersTo = ({ name }: typeof Target.Type) =>
      Effect.map(read(ledger, InboxLedger.streamOf(name)), (rows) =>
        rows.flatMap(({ body }) => {
          const mail = Schema.decodeUnknownOption(ProcessLedger.Addressed)(body);
          return Option.toArray(Option.flatMap(mail, ({ message }) => readAnswer(message))).map(
            ({ data }) => data.result.value,
          );
        }),
      );
    return {
      ...hands,
      begin,
      kill,
      /** What the host tells this process about one of its requests. */
      outcomeOf: ({ id }: typeof Target.Type, request: string) =>
        outcome!
          .call({ request: Program.DeliveryId.make(request) })
          .pipe(Effect.provideService(ProcessLedger.Recipient, id)),
      /** Each answer its inbox holds, as the host sent it. */
      answersTo,
      /** Whether a room shows this process at work, and not as idle: a message of it is not over, or a question of it is open. */
      isBusy: Effect.fnUntraced(function* ({ name, id }: typeof Target.Type) {
        const { read } = yield* ledger.transaction((tx) => {
          const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, name));
          const owner = holder?.parent?.id;
          const source = { name, id, version, program, ...(owner ? { owner } : {}) };
          return { read: ProcessLedger.observation(tx, source, undefined, "history") };
        });
        const { handoff, busy } = Option.getOrThrow(yield* read);
        return handoff || busy.size > 0;
      }),
      start,
      /** Starts one process of any program in the pack. */
      startOther: hands.start,
      /** What the installer handed the runner for its programs, by name. */
      ports,
      ledger,
      /** How often the installer read its Ledger or asked to bind. */
      looks: () => looks,
      /** How often it read a page of a process's whole record. */
      histories: () => histories,
      /** The installer reads its processes as they were before their life was saved as started, until it is told that they are. */
      starting: (still = true) => {
        early = still;
      },
      /** The installer's Ledger answers no call of this kind until told otherwise. */
      upset: (how: Broken | undefined) => {
        broken = how;
        looks = 0;
      },
    };
  });
  return { open, select, beside: (name: string) => onTree(besideFrom(installed, name)), ...people };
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
export const propose = (base: string, ids: readonly string[]) => ({
  _tag: "propose",
  data: { ...asker, base, title: "Tea", description: "", commits: ids },
});
