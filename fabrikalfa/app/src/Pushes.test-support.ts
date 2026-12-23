// What the laws of `push` and `check_push` share: both programs beside the real `changerequest`, as steps of one typed script on the real
// project runner, over a local code host. So every saved row a law reads is one that the product wrote. By hand here are only the rows
// that a builder's turn and its check leave, and who holds a ticket.
import { Errors } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as check from "@kalfa/fabrika/work/check_push";
import * as push from "@kalfa/fabrika/work/push";
import * as Commit from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Path, type TreeId } from "@kalfa/git/Tree";
import { Change, Membership, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import {
  child,
  EntryId,
  EntryName,
  Ledger,
  RemoteLedger,
  StorageFailed,
  type Transaction,
} from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { AcceptedEdits, Script, SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Logger,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
  Scope,
} from "effect";
import * as FileSystem from "effect/FileSystem";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { changeHost, gitSettings, repository } from "./Changes.test-support.ts";
import { installChanges } from "./Changes.ts";
import {
  computer,
  database,
  mounted,
  place,
  project,
  publicationsOf,
  read,
} from "./CI.test-support.ts";
import { installPushes } from "./Pushes.ts";

type Edit = (typeof push.declaration.inputs.submit.Type)["edit"];
const text = (value: string) => new TextEncoder().encode(value);
const head = `from . use changerequest
from ./work use push, check_push

args   --reviewMaxAge push.reviewMaxAge
       --branch changerequest.branch
inputs submit publisher.submit
`;
const steps = `
push --reviewMaxAge $reviewMaxAge as publisher
changerequest --repository ${repository} --branch $branch --target main as writer
check_push as receipts

@publisher: propose -> @writer.propose
@publisher: stuck   -> stuck
@receipts: pushed   -> pushed
@receipts: stuck    -> stuck
`;
/** The lines that `build_change` will have between the three. */
const WIRED = `${head}${steps}@publisher: push    -> @writer.push
@writer: pushed      -> @receipts.pushed
@writer: refused     -> @receipts.refused
@writer: moved       -> @receipts.moved
`;
/**
 * The same, but a `push` and what the writer said go to nobody. A law hands on what it wants the writer and the check to hear, so it can
 * keep a request back, send it with another turn, or tell of a push that never was.
 */
const HANDED = `${head}       push writer.push
       pushed receipts.pushed
       refused receipts.refused
       moved receipts.moved
${steps}@publisher: push    -> asks
@writer: pushed      -> wrote
@writer: refused     -> declined
@writer: moved       -> shifted
`;
const slots = { publisher: 0, writer: 1, receipts: 2 } as const;
type Slot = keyof typeof slots;
const paths = {
  publisher: "/packs/fabrika/work/push",
  writer: "/packs/fabrika/changerequest",
  receipts: "/packs/fabrika/work/check_push",
} as const;

/** Where a law stops the project: the points between two saved rows of one push. */
export const points = [
  "submit arrived",
  "given was saved",
  "the request was sent",
  "the writer took it",
  "its reply was lost",
  "the writer's event was sent",
  "ended was saved",
] as const;
type Point = (typeof points)[number];

const seeder = new Commit.Signature({
  name: "seed",
  email: "seed@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});
const down = new StorageFailed({ cause: Redacted.make("private") });
const denied = new Errors.HostRefused({ reason: "denied", cause: Redacted.make("private") });
/** Hashes that WebCrypto has not answered. Beside them, all work of this runner is turns of Node's own loop: its files are read at once. */
const hashes = new Set<Promise<unknown>>();
{
  const { digest } = crypto.subtle;
  crypto.subtle.digest = (...asked: Parameters<typeof digest>) => {
    const answer = digest.apply(crypto.subtle, asked);
    const over = () => hashes.delete(answer);
    hashes.add(answer);
    answer.then(over, over);
    return answer;
  };
}
/** Lets everything run that can run at this time. The clock stands still, so a busy machine changes nothing. */
const still = Effect.promise(async () => {
  for (let quiet = 0; quiet < 2;) {
    await Promise.allSettled(hashes);
    await new Promise<void>((done) => setImmediate(done));
    const busy = hashes.size > 0 || process.getActiveResourcesInfo().includes("Immediate");
    quiet = busy ? 0 : quiet + 1;
  }
});
/** How often a host looks again, and how far the clock goes at once. A script hears its steps at the first look after `recheck`. */
const poll = Duration.seconds(2);
const round = Effect.andThen(TestClock.adjust(poll), still);
/** Long enough for every process to look again. */
export const quiet = Effect.andThen(still, Effect.repeat(round, { times: 11 }));
/** How long the engine waits, on a real clock, for work that is stuck when its host closes. Then it drops that work. */
const limit = 5000;
/** Closes a project whose work is stuck, as a crash leaves it. What can still end does end first, and the wait itself takes no real time. */
const closing = <A, E, R>(close: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => vi.useFakeTimers({ toFake: ["setTimeout"] })),
    () =>
      Effect.gen(function* () {
        const over = yield* Effect.forkChild(close, { startImmediately: true });
        while (over.pollUnsafe() === undefined) {
          yield* still;
          yield* Effect.sync(() => vi.advanceTimersByTime(limit));
        }
        return yield* Fiber.join(over);
      }),
    () => Effect.sync(() => vi.useRealTimers()),
  );
/** Runs `use` in one life of the project, and then ends that life, whatever it was at. */
export const living = Effect.fnUntraced(function* <A, E, R>(
  life: Scene["life"],
  use: (life: Life) => Effect.Effect<A, E, R>,
) {
  const scope = yield* Scope.make();
  const done = yield* Effect.exit(
    Effect.flatMap(Effect.provideService(life, Scope.Scope, scope), use),
  );
  yield* closing(Scope.close(scope, done));
  return yield* done;
});
/** Lets time go by until there is an answer. */
const until = <A, E, R>(what: () => string, look: Effect.Effect<A | undefined, E, R>) =>
  Effect.gen(function* () {
    for (let rounds = 0; rounds < 100; rounds++) {
      yield* still;
      const found = yield* look;
      if (found !== undefined) return found;
      yield* round;
    }
    return yield* Effect.die(new Error("this never came: " + what()));
  });
const readSend = Schema.decodeUnknownOption(
  Schema.Struct({
    send: Schema.Json,
    to: Schema.Json,
    decision: Schema.Struct({ entry: Schema.String, revision: Schema.Int }),
  }),
);
/** One accepted edit, with the ticket its job holds. */
interface Made {
  readonly edit: Edit;
  readonly check: string;
}

/** One project file with the pack, one local host, and any number of lives of the project's runner. */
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
    Git.point(
      Result.getOrThrow(Git.add(seeded.store, root)),
      Ref.toRef(Ref.BranchName.make("main")),
      root.id,
    ),
  );
  const git = Context.get(yield* Layer.build(Git.layer(store, gitSettings)), Repository);

  // ---- the code host, and what a law does to it

  /** How many more writes it takes before it refuses each one. */
  let takes = Number.POSITIVE_INFINITY;
  let gate: Deferred.Deferred<void> | undefined;
  let waits = 0;
  /** How each read of the project's rows ends for the two programs, while a law wants none to work. */
  let broken: "fails" | "dies" | undefined;
  /** What a law does in the host's place with each request that the writer hands over: it keeps it back, or refuses it with no row saved. */
  let instead: "wait" | { readonly refuse: changerequest.Why } | undefined;
  let stop: { readonly at: Point; readonly met: Deferred.Deferred<void> } | undefined;
  /** Stops here for good when the law asked for this point. */
  const pass = (at: Point) =>
    Effect.suspend(() =>
      stop?.at === at
        ? Effect.andThen(Deferred.succeed(stop.met, undefined), Effect.never)
        : Effect.void,
    );
  const host = yield* changeHost(git, Sqlite.fromNodeSqlite(yield* database(":memory:")), {
    read: Effect.void,
    write: Effect.fnUntraced(function* (_what, effect) {
      while (gate) {
        waits++;
        yield* Deferred.await(gate);
      }
      if (takes <= 0) return yield* denied;
      takes--;
      const answer = yield* effect;
      yield* pass("the writer took it");
      return answer;
    }),
  });
  const edits: Edit[] = [];
  /** Which verified edit a request may name. Its rules are laws of `Publications`, and its reader is another ticket's. */
  const accepted = AcceptedEdits.of({
    find: (_tx, { job, turn, commits }) =>
      Result.succeed(
        Option.map(
          Option.fromUndefinedOr(
            edits.findLast(
              (each) =>
                each.job === job &&
                each.turn === turn &&
                commits.every((id) => each.commits.some(({ commit }) => commit === id)),
            ),
          ),
          ({ request, job, turn, parent, commits: all }) => ({
            edit: EntryId.make(request),
            job,
            turn,
            parent: parent as CommitId,
            commits: all.map((one) => ({
              commit: one.commit as CommitId,
              tree: one.tree as TreeId,
            })) as unknown as readonly [
              { readonly commit: CommitId; readonly tree: TreeId },
              ...{ readonly commit: CommitId; readonly tree: TreeId }[],
            ],
          }),
        ),
      ),
  });
  const hosts = Context.add(host.context, AcceptedEdits, accepted);

  // ---- the pack and the project's file

  const native = (path: string, sign: string, program: object) => {
    const version = ProgramVersion.make(sign.repeat(64));
    return { path: path + ".fab.ts", version, load: Effect.succeed({ ...program, version }) };
  };
  const pack = yield* assemble("fabrika", [
    native("changerequest", "a", changerequest),
    native("work/push", "b", push),
    native("work/check_push", "c", check),
    { path: "wired.fab", bytes: text(WIRED) },
    { path: "handed.fab", bytes: text(HANDED) },
  ]);
  const { caller, alternate, device } = yield* mounted(file, pack, true);
  const people = { caller, alternate };
  /** Which job holds which ticket. */
  const slotsOf = new Map<number, { readonly holder: typeof Process.Id.Type; version: number }>();
  const logs: string[] = [];
  let made = 0;

  /** The message whose saved sender is another one than its command says, for the hosts of both steps. */
  let strange: string | undefined;
  /** How much later than its step a law lets the host hear of an edit, in milliseconds, or that the host never hears of it. */
  let late: (request: string) => number | "never" = () => 0;

  /** One life of the runner, to the end of the scope, with one person at the prompt. */
  const lifeOf = Effect.fnUntraced(
    function* (who: keyof typeof people) {
      const senders = [people[who]] as const;
      let trusted: Node.PayingHost | undefined;
      const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
        Effect.gen(function* () {
          const ledger = trusted
            ? Layer.succeed(Ledger, trusted.ledger)
            : Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
          const layer = Tree.layer({ project, computer: place, senders }).pipe(
            Layer.provide(ledger),
          );
          return yield* use(Context.get(yield* Effect.orDie(Layer.build(layer)), Tree));
        }).pipe(Effect.scoped);
      const tree = Tree.of({
        open: (...args) => reading((at) => at.open(...args)),
        resume: (...args) => reading((at) => at.resume(...args)),
        check: (...args) => reading((at) => at.check(...args)),
      });
      const { plans, changes, pushes } = yield* Effect.gen(function* () {
        return {
          plans: {
            wired: yield* Script.prepare(pack, "/packs/fabrika", "wired"),
            handed: yield* Script.prepare(pack, "/packs/fabrika", "handed"),
          },
          changes: yield* installChanges(pack, {
            repository,
            relationships: [
              {
                subject: "program:fabrika/changerequest",
                relation: "pusher",
                object: `branches:${repository}/fabrikalfa/**`,
              },
            ],
            poll,
          }),
          pushes: yield* installPushes(pack, {
            repository,
            tickets: {
              current: (_tx, { ticket }) =>
                Result.succeed(
                  Option.map(Option.fromUndefinedOr(slotsOf.get(ticket)), (slot) => ({
                    ...slot,
                    name: Process.Name.make("job"),
                    project,
                    ticket,
                    work: "land",
                  })),
                ),
            },
            poll,
          }),
        };
      }).pipe(Effect.provideService(Tree, tree), Effect.provideContext(hosts));
      const known = new Map<string, readonly [Program.Any, string]>();
      for (const [program, version] of [...plans.wired.versions, ...plans.handed.versions])
        known.set(Program.binding(program).name, [program, version]);
      /** The host with a stop after each row of ours, and before and after each answer to one of these programs. */
      const stopping = (
        real: Node.PayingHost,
        before: Point,
        answer: Point | undefined,
        saves?: Point,
      ): Node.PayingHost => ({
        ...real,
        ledger: {
          ...real.ledger,
          transaction: (step) =>
            Effect.suspend(() => {
              if (broken === "fails") return Effect.fail(down);
              let saved = false;
              const watched = (tx: Transaction): Transaction => ({
                ...tx,
                get: (stream, id) =>
                  Option.map(tx.get(stream, id), (entry) =>
                    id === strange && stream.startsWith("inbox/")
                      ? {
                          ...entry,
                          metadata: {
                            ...entry.metadata,
                            identity: {
                              _tag: "stamped",
                              senders: [{ ...alternate, actsFor: "stranger" }],
                            },
                          },
                        }
                      : entry,
                  ),
                head: (stream) => {
                  if (broken === "dies" && stream.startsWith("pushes/")) throw new Error("private");
                  return tx.head(stream);
                },
                append: (stream, ...rest) => {
                  if (stream.startsWith("pushes/")) saved = true;
                  return tx.append(stream, ...rest);
                },
              });
              return Effect.andThen(
                pass(before),
                Effect.tap(
                  real.ledger.transaction((tx) => step(watched(tx))),
                  () => (saved && saves ? pass(saves) : Effect.void),
                ),
              );
            }),
        },
        bind: (...args) =>
          Effect.map(real.bind(...args), (bound) => ({
            ...bound,
            answer: (...reply: Parameters<typeof bound.answer>) =>
              Effect.andThen(answer ? pass(answer) : Effect.void, bound.answer(...reply)),
          })),
      });
      /** The host of the writer, with a law in its place while the law wants that. */
      const hearing = Effect.fnUntraced(function* (
        real: Context.Service.Shape<typeof changerequest.Publish>,
        { bind }: Node.PayingHost,
      ) {
        const scope = yield* Effect.scope;
        const call: typeof real.call = (input) =>
          Effect.gen(function* () {
            while (instead === "wait") yield* Effect.sleep(poll);
            if (!instead) return yield* real.call(input);
            const { id, message, token } = input;
            const answer = { _tag: "refused", why: instead.refuse, head: null } as const;
            const reply = {
              _tag: "@published",
              data: Tool.succeed(token, { request: id, answer }),
            };
            const [, version] = known.get(paths.writer)!;
            const saved = yield* Schema.decodeUnknownEffect(Schema.Json)(message);
            const bound = yield* bind(paths.writer, version, id, saved);
            return yield* bound
              .answer(token.id, yield* Schema.decodeUnknownEffect(Schema.Json)(reply))
              .pipe(Effect.repeat({ while: (told) => !told, schedule: Schedule.spaced(poll) }));
          }).pipe(Effect.orDie, Effect.forkIn(scope), Effect.asVoid);
        return {
          ...real,
          call: (input) => (instead ? call(input) : real.call(input)),
        } as typeof real;
      });
      const runner = yield* Node.openWith(
        {
          file,
          computer,
          programs: [...known.values()].map(([program]) => program),
          versions: new Map(known.values()),
          senders,
          authority: { verify: () => Result.fail("denied"), policy: () => ({ project: "allow" }) },
        },
        (given) => {
          trusted = given;
          return Effect.gen(function* () {
            const publisher = yield* pushes.services(
              stopping(given, "submit arrived", undefined, "given was saved"),
            );
            const receipts = yield* pushes.services(
              stopping(given, "the writer's event was sent", undefined, "ended was saved"),
            );
            const writer = yield* changes.services(
              stopping(given, "the request was sent", "its reply was lost"),
            );
            const heard = yield* hearing(Context.get(writer, changerequest.Publish), given);
            const scope = yield* Effect.scope;
            const submit = Context.get(publisher, push.Submit);
            const later = push.Submit.of({
              ...submit,
              call: (input) => {
                const by = late(input.edit.request);
                if (by === "never") return Effect.void;
                if (by === 0) return submit.call(input);
                return Effect.sleep(by).pipe(
                  Effect.andThen(submit.call(input)),
                  Effect.forkIn(scope),
                  Effect.asVoid,
                );
              },
            });
            return writer.pipe(
              Context.add(changerequest.Publish, heard),
              Context.add(push.Submit, later),
              Context.add(check.Records, Context.get(receipts, check.Records)),
              Context.add(Tree, tree),
            );
          });
        },
      ).pipe(Effect.provideService(Tree, tree));
      const { ledger } = trusted!;
      const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.provideService(SendDoor, SendDoor.bound(project, place, senders)),
          Effect.provideService(Tree, tree),
        );
      /** One step of a job, as a process whose events can be read. */
      const stepOf = Effect.fnUntraced(function* (job: typeof Process.Id.Type, slot: Slot) {
        const name = Script.childName(job, slots[slot]);
        const id = yield* until(
          () => slot + " starts",
          Effect.map(
            read(ledger, ProcessLedger.streamOf(name)),
            (all) => all.map(({ body }) => body).find(Schema.is(ProcessLedger.Started))?.id,
          ),
        );
        const seen = publicationsOf(ledger, ...known.get(paths[slot])!);
        const target = { name, id, owner: job };
        return {
          name,
          id,
          events: Effect.map(seen.events(target), (all) => all.map(({ event }) => event)),
          /** Its first `count` events, once they are there. */
          told: (count: number) =>
            until(
              () => `event ${count} of ${slot}\n${logs.join("\n")}`,
              Effect.map(seen.events(target), (all) =>
                all.length < count ? undefined : all.slice(0, count).map(({ event }) => event),
              ),
            ),
          waits: Effect.map(seen.view(target), (view) =>
            Program.waitsFrom(check.declaration, (view?.outputs ?? {}) as Schema.JsonObject),
          ),
        };
      });
      /** Types one job. It takes its ticket, and holds it from then on. */
      const start = Effect.fnUntraced(function* (script: "wired" | "handed", ticket: number) {
        const branch = "fabrikalfa/tea-" + ticket;
        const prompt = yield* runner
          .fabsh({
            packs: new Map([["fabrika", pack]]),
            script: () => Effect.succeed(plans[script].declaration),
          })
          .prompt("/public");
        const imported = yield* prompt.line("from /packs/fabrika use " + script);
        if (imported._tag !== "local") return yield* Effect.die(imported);
        const line = yield* prompt.line(
          `${script} --reviewMaxAge 5min --branch ${branch} as job${ticket}`,
        );
        if (line._tag !== "accepted") return yield* Effect.die(line);
        const sent = (yield* runner.find()).find(
          ({ decision }) => decision._tag === "accepted" && decision.entry === line.entry,
        )!;
        const started = yield* until(() => line.entry, runner.step(sent.send));
        if (started.result._tag !== "started") return yield* Effect.die("not started");
        const {
          name,
          room,
          computer: on,
          id = yield* Effect.die("a process without an id"),
        } = started.result.to;
        const to = { name, room, computer: on, id };
        slotsOf.set(ticket, { holder: to.id, version: 1 });
        return { to, ticket, branch };
      }, Effect.scoped);
      type Job = Effect.Success<ReturnType<typeof start>>;
      return {
        ledger,
        start: (...args: Parameters<typeof start>) => live(start(...args)),
        step: stepOf,
        send: Effect.fnUntraced(function* ({ to }: Job, id: string, message: Schema.Json) {
          const { _tag } = yield* live(runner.submit(to, Program.DeliveryId.make(id), message));
          if (_tag !== "accepted") return yield* Effect.die(`${id}: ${_tag}`);
        }),
        /** Sends straight to one step, as a person who types its name. The script hears nothing of it. */
        sendTo: Effect.fnUntraced(function* (
          { to }: Job,
          slot: Slot,
          id: string,
          message: Schema.Json,
        ) {
          const step = yield* stepOf(to.id, slot);
          const { _tag } = yield* live(
            runner.submit(
              { ...to, name: step.name, id: step.id },
              Program.DeliveryId.make(id),
              message,
            ),
          );
          if (_tag !== "accepted") return yield* Effect.die(`${id}: ${_tag}`);
        }),
        rows: (stream: string) =>
          Effect.map(read(ledger, stream), (all) =>
            all.map(({ body }) => body as Schema.JsonObject & { readonly _tag: string }),
          ),
        /** The person at this prompt may use the project no more. */
        revoke: Effect.gen(function* () {
          const change = Change.Revoked.make({ project, key: people[who].key! });
          const members = yield* Membership.make.pipe(
            Effect.provide(Identity.layer),
            Effect.provideService(RemoteLedger, ledger),
          );
          yield* members.submit(yield* Signed.make(change, device!));
        }),
      };
    },
    Effect.provide(
      Logger.layer([
        Logger.make(({ message, logLevel }) => {
          if (logLevel === "Warn") logs.push(JSON.stringify(message));
        }),
      ]),
    ),
  );
  const life = lifeOf("caller");
  type Life = Effect.Success<typeof life>;
  type Job = Effect.Success<ReturnType<Life["start"]>>;

  /** Commits on `parent`, one for each text of the one file. The same text again gives the same tree. */
  const commits = Effect.fnUntraced(function* (parent: CommitId, texts: readonly string[]) {
    const all: { readonly commit: CommitId; readonly tree: TreeId }[] = [];
    for (const content of texts) {
      const on = all.at(-1)?.commit ?? parent;
      const tree = yield* git.editTree(on, new Map([[Path.make("tea"), text(content)]]));
      const message = "commit " + ++made;
      const { id } = yield* git.writeCommit({ tree, parents: [on], author: seeder, message });
      all.push({ commit: id, tree });
    }
    return all;
  }, Effect.orDie);
  const save = (
    ledger: Ledger["Service"],
    tag: string,
    body: Schema.JsonObject & { readonly request: string },
  ) =>
    ledger.append(
      "edits/" + project,
      child(EntryName.make(tag === "accepted" ? "ended" : tag), EntryId.make(body.request)),
      { type: tag, body: { _tag: tag, ...body } },
    );
  /** The rows that one paid turn and its check leave, for a job, and what `verify` then says. */
  const verified = Effect.fnUntraced(function* (
    { ledger }: Pick<Life, "ledger">,
    job: Job,
    line: readonly { readonly commit: CommitId; readonly tree: TreeId }[],
    { parent = root.id, checked = true }: { parent?: CommitId; checked?: boolean } = {},
  ) {
    const n = ++made;
    const request = "write-" + n;
    const [first, ...rest] = line;
    const edit: Edit = {
      job: job.to.id,
      turn: "turn-" + n,
      request,
      parent,
      commits: [first!, ...rest],
      tree: line.at(-1)!.tree,
    };
    yield* save(ledger, "asked", {
      request,
      job: job.to.id,
      step: job.to.id,
      agent: { _tag: "agent", id: "worker", name: "worker", actsFor: "member" },
      ticket: job.ticket,
      revision: 1,
      version: slotsOf.get(job.ticket)?.version ?? 1,
      reference: edit.turn,
      parent,
    });
    yield* save(ledger, "accepted", { request, edit: edit as unknown as Schema.JsonObject });
    const check = "check-" + n;
    if (checked) yield* save(ledger, "verified", { request: check, edit: request });
    edits.push(edit);
    return { edit, check } satisfies Made;
  });
  return {
    life,
    /** A life with the other person at the prompt. */
    another: lifeOf("alternate"),
    /** Saves what a runner saves when it sets a message of a step aside. No runner may have the file open. */
    setAside: Effect.fnUntraced(function* (id: string) {
      const ledger = yield* Ledger.pipe(
        Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
      );
      const found = (yield* read(ledger, "os/sends")).flatMap(({ id: key, body }) =>
        Option.match(readSend(body), {
          onNone: () => [],
          onSome: (saved) => (saved.decision.entry === id ? [{ key, ...saved }] : []),
        }),
      );
      const { key, send, to, decision } = found[0]!;
      const { entry, revision } = decision;
      const body = { send, to, entry, revision, reason: "denied" };
      yield* ledger.append("os/refusals", key, { type: "refused", body });
    }),
    /** One message is not the saved request any more: it names another sender. */
    mangles: (id: string) => {
      strange = id;
    },
    /** From now on the host hears of each edit this much later than its step, so its looks for them come in the order a law wants. */
    lets: (how: typeof late) => {
      late = how;
    },
    root: root.id,
    commits,
    verified,
    save,
    logs,
    historyOf: host.historyOf,
    changesOf: host.changesOf,
    /** The host takes this many writes from now on, and refuses each one after them. */
    takes: (count: number) => {
      takes = count;
    },
    /** From now on a law stands in the host's place, or the host itself does again. */
    hears: (how: typeof instead) => {
      instead = how;
    },
    /** The rows cannot be read from now on, or can be again. */
    breaks: (how: typeof broken) => {
      broken = how;
    },
    /** Each write to the host waits from now on, until `release`. */
    hold: Effect.gen(function* () {
      waits = 0;
      gate = yield* Deferred.make<void>();
    }),
    /** Waits until a write is held. */
    held: until(
      () => "a write to the host",
      Effect.sync(() => (waits > 0 ? waits : undefined)),
    ),
    release: Effect.suspend(() => {
      const open = gate;
      gate = undefined;
      return open ? Deferred.succeed(open, undefined) : Effect.void;
    }),
    /** The project stops for good when it comes to this point. The answer is done once it did. */
    stopAt: Effect.fnUntraced(function* (at: Point) {
      const met = yield* Deferred.make<void>();
      stop = { at, met };
      return until(
        () => "a stop: " + at,
        Effect.map(Deferred.isDone(met), (done) => done || undefined),
      );
    }),
    goOn: () => {
      stop = undefined;
    },
    /** The ids of the messages that one process was sent, oldest first. */
    inbox: ({ ledger }: Pick<Life, "ledger">, name: typeof Process.Name.Type) =>
      Effect.map(read(ledger, InboxLedger.streamOf(name)), (all) => all.map(({ id }) => id)),
    /** Another job has the ticket now, or the same one took it again. */
    retake: (ticket: number, holder: typeof Process.Id.Type, version: number) =>
      slotsOf.set(ticket, { holder, version }),
    /** Moves the branch with plain Git, as another person would. */
    foreign: Effect.fnUntraced(function* (branch: string) {
      const ref = Ref.toRef(Ref.BranchName.make(branch));
      const from = (yield* git.readRefs(ref)).find(({ name }) => name === ref)!.commit;
      const [one] = yield* commits(from, ["by hand"]);
      yield* git.moveRef({ ref, from: Option.some(from), to: one!.commit });
      return one!.commit;
    }),
  };
});
export type Scene = Effect.Success<typeof scene>;
export type Life = Effect.Success<Scene["life"]>;
export type Job = Effect.Success<ReturnType<Life["start"]>>;
