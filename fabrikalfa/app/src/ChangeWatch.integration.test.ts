// O4 to O9 of https://github.com/kamp-us/tea-fabrika/issues/3838: a patch set that somebody pushes from outside, told by the real writer on a
// real project, over the local change host with Git in memory.
import { execFileSync } from "node:child_process";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ChangeRequest, CodeHost, Errors, RepositoryPath } from "@kalfa/codehost";
import * as Commit from "@kalfa/git/Commit";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import * as RealGit from "@kalfa/git/process";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import { EntryId, LedgerAdmission } from "@kalfa/ledger";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { ChangeHosts, Publications } from "@kalfa/os";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Redacted,
  Result,
  Schedule,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { become } from "./ChangeReads.test-support.ts";
import {
  changeHost,
  commitsOf,
  gitSettings,
  pack,
  prepare,
  repository,
} from "./Changes.test-support.ts";
import { database, project, read } from "./CI.test-support.ts";

const person = new Commit.Signature({
  name: "PRIVATE-AUTHOR",
  email: "person@local.invalid",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});
const poll = Duration.millis(20);
const branch = "fabrikalfa/tea";
const cause = Redacted.make("private");
const depth = { arbitrary: { seed: 3838, runs: runsFor({ fast: 4, full: 8 }) } };
/** For a law with a case of its own for each kind of trouble. */
const few = { arbitrary: { seed: 3838, runs: runsFor({ fast: 3, full: 5 }) } };
const oneOf = <const A extends readonly [string, ...string[]]>(...of: A) =>
  Arbitrary.schema(Schema.Literals(of));
const upTo = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** What goes wrong at each read of the host: it fails for a while, or it says the change is not there. */
const Down = ["change", "patch sets", "commit", "no change", "no patch sets"] as const;
type Down = (typeof Down)[number];

/** One project and one local host, over Git in memory or the repository that is given. The host stays while runners come and go. */
const sceneOf = Effect.fnUntraced(function* (given?: {
  readonly git: Repository["Service"];
  readonly root: CommitId;
}) {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const seeded = yield* Git.tree(
    Git.empty,
    new Map([[Path.make("seed"), { mode: "100644", content: new Uint8Array([1]) }]]),
  );
  const seed = yield* Git.commit({
    tree: seeded.id,
    parents: [],
    author: person,
    committer: person,
    message: "seed",
  });
  const main = Ref.toRef(Ref.BranchName.make("main"));
  const store = Result.getOrThrow(Git.add(seeded.store, seed));
  const memory = Git.layer(Result.getOrThrow(Git.point(store, main, seed.id)), gitSettings);
  const git = given?.git ?? Context.get(yield* Layer.build(memory), Repository);
  const root = given?.root ?? seed.id;
  const db = fromNodeSqlite(yield* database(":memory:"));
  let held = Effect.void;
  const host = yield* changeHost(git, db, {
    read: Effect.void,
    write: (_what, effect) =>
      Effect.andThen(
        Effect.suspend(() => held),
        effect,
      ),
  });
  const real = Context.get(host.context, ChangeHosts);
  let down: Down | undefined;
  let met = 0;
  /** What happens right after the first read of the host that a later look makes. */
  let amid: { readonly due: () => boolean; readonly happens: Effect.Effect<unknown> } | undefined;
  const meets = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      const now = amid?.due() ? amid.happens : undefined;
      if (now) amid = undefined;
      return now ? Effect.tap(effect, () => now) : effect;
    });
  /** Who the host says pushed each patch set. The local host says it of none. */
  const accounts = new Map<CommitId, string>();
  const meet = <A, E, R>(
    what: Down,
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | Errors.HostUnavailable | Errors.HostUnreadable, R> =>
    Effect.suspend((): Effect.Effect<A, E | Errors.HostUnavailable | Errors.HostUnreadable, R> => {
      if (down !== what) return effect;
      met++;
      return Effect.fail(
        met % 2 ? new Errors.HostUnavailable({ cause }) : new Errors.HostUnreadable({ cause }),
      );
    });
  const none = <A, E, R>(what: Down, effect: Effect.Effect<Option.Option<A>, E, R>) =>
    Effect.suspend(() => {
      if (down !== what) return effect;
      met++;
      return Effect.succeedNone;
    });
  const hosts = Context.add(host.context, ChangeHosts, {
    ...real,
    commit: (path, id) => meet("commit", real.commit(path, id)),
    host: CodeHost.CodeHost.of({
      ...real.host,
      get: (asked) =>
        asked.name === "changeRequest" && down === "no change"
          ? Effect.flatMap(real.host.get(asked), () => {
              met++;
              return Effect.succeed(Option.none() as never);
            })
          : meet("change", meets(real.host.get(asked))),
    }),
    patchSets: (change) =>
      none("no patch sets", meet("patch sets", meets(real.patchSets(change)))).pipe(
        Effect.map(
          Option.map((sets) =>
            sets.map((set) => ({ ...set, account: accounts.get(set.commit) ?? null })),
          ),
        ),
      ),
  });
  const installation = yield* prepare(dir + "/project.db", yield* pack, true, poll, hosts);
  const idOf = (number: number) =>
    new ChangeRequest.ChangeRequestId({
      repository: RepositoryPath.RepositoryPath.make(repository),
      number: ChangeRequest.ChangeNumber.make(number),
    });
  const ref = Ref.toRef(Ref.BranchName.make(branch));
  const headOf = Effect.map(
    git.readRefs(ref),
    (refs) => refs.find(({ name }) => name === ref)!.commit,
  );
  let texts = 0;
  return {
    ...installation,
    ...host,
    root,
    accounts,
    /** Every such read goes wrong from now on, or none does. */
    fail: (what: Down | undefined) => {
      down = what;
      met = 0;
    },
    met: () => met,
    amid: (next: typeof amid) => {
      amid = next;
    },
    /** Every write of ours waits for this first. */
    hold: (first: Effect.Effect<void>) => {
      held = first;
    },
    /** The change's one patch set after another, as Git holds them. */
    sets: Effect.map(host.changesOf(branch), ([change]) => change?.sets ?? []),
    close: (number: number, how: "Closed" | "Merged") =>
      become(db, idOf(number), how === "Closed" ? { _tag: how } : { _tag: how, mergedAs: root }),
    headOf,
    /** Moves the branch with plain Git, to a commit of this person or to one that is there already. Whoever reads next records it. */
    push: Effect.fnUntraced(function* (back?: CommitId) {
      const from = yield* headOf;
      let to = back;
      if (!to) {
        const text = new TextEncoder().encode("theirs " + ++texts);
        const tree = yield* git.editTree(from, new Map([[Path.make("theirs"), text]]));
        ({ id: to } = yield* git.writeCommit({
          tree,
          parents: [from],
          author: person,
          message: "PRIVATE-MESSAGE",
        }));
      }
      yield* git.moveRef({ ref, from: Option.some(from), to });
      return to;
    }),
  };
});
const scene = sceneOf();
type Scene = Effect.Success<typeof scene>;
type App = Effect.Success<ReturnType<Scene["open"]>>;
type Site = Effect.Success<ReturnType<App["start"]>>;

const provided = <A, E>(
  effect: Effect.Effect<A, E, Effect.Services<typeof scene | typeof onDisk>>,
): Effect.Effect<A, E> =>
  effect.pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    TestClock.withLive,
  );
/** Time for some looks. */
const rests = Effect.sleep(Duration.times(poll, 8));

/** One job's push, a propose first, sent and not waited for. */
const pushes = Effect.fnUntraced(function* (
  f: Scene,
  app: App,
  { to }: Pick<Site, "to">,
  n: number,
  parent: CommitId = f.root,
) {
  const from = { job: "job" + n, turn: "turn" };
  const commits = yield* f.edits.accept(from, parent, commitsOf("of " + n, [["tea"]]));
  const message =
    n === 1
      ? { _tag: "propose", data: { ...from, base: parent, commits } }
      : { _tag: "push", data: { ...from, parent, commits } };
  expect((yield* app.submit(to, "d" + n, message))._tag).toBe("accepted");
  return { ...from, request: "d" + n };
});
/** The event of one patch set that nobody asked for. */
const outside = (set: { number: number; commit: CommitId }, account: string | null = null) => ({
  _tag: "event",
  name: "pushed",
  data: {
    repository,
    change: 1,
    patchSet: set.number,
    commit: set.commit,
    asker: null,
    account,
  },
});
const eventsOf = Effect.fnUntraced(function* (app: App, { target }: Site, count: number) {
  const all = yield* app.events(target, count);
  yield* rests;
  expect(yield* app.events(target, count), "no more than these").toHaveLength(count);
  return all.map(({ event }) => event);
});

const isByNobody = Schema.is(Schema.Struct({ asker: Schema.Null }));
/** Whether nobody here asked for the push this event tells of. */
const isOutside = (event: Effect.Success<ReturnType<typeof eventsOf>>[number]) =>
  event._tag === "event" && event.name === "pushed" && isByNobody(event.data);
/** What was told of each patch set after the first, which is ours. */
const told = (events: Effect.Success<ReturnType<typeof eventsOf>>) =>
  events.slice(1).filter((one) => one._tag === "event" && one.name === "pushed");
/** Our second request, which ends as moved: a person pushed right before its write. Nobody can say from the rows that it left no commit. */
const loses = Effect.fnUntraced(function* (f: Scene, app: App, site: Site, theirs?: CommitId) {
  const [reached, goes] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
  f.hold(Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(goes)));
  yield* pushes(f, app, site, 2, yield* f.headOf);
  yield* Deferred.await(reached);
  yield* f.push(theirs);
  yield* Deferred.succeed(goes, undefined);
  const events = yield* eventsOf(app, site, 3);
  expect(events.filter((one) => one._tag === "event" && one.name === "moved")).toHaveLength(1);
});

const round = {
  down: oneOf(...Down),
  count: upTo(1, 2),
  back: Arbitrary.schema(Schema.Boolean),
};
/** While one read of the host goes wrong, a person pushes. The second push may go back to `ours`. Nothing is told, until `then` has run. */
const suffers = Effect.fnUntraced(function* (
  f: Scene,
  app: App,
  site: Site,
  { down, count, back }: { readonly down: Down; readonly count: number; readonly back: boolean },
  then: Effect.Effect<unknown> = Effect.void,
) {
  const [ours] = yield* f.sets;
  const before = (yield* app.events(site.target, 0)).length;
  f.fail(down);
  for (let k = 0; k < count; k++) {
    yield* f.push(back && k === 1 ? ours!.commit : undefined);
    // Each one is recorded, since somebody else reads the change.
    yield* f.sets;
  }
  const fails = Effect.suspend(() => {
    const met = f.met();
    return Effect.repeat(Effect.sleep("5 millis"), { until: () => f.met() > met + 2 }).pipe(
      Effect.timeoutOrElse({
        duration: "5 seconds",
        orElse: () => Effect.die("the host is read no more"),
      }),
    );
  });
  yield* fails;
  yield* then;
  yield* fails;
  expect(yield* app.events(site.target, 0), down).toHaveLength(before);
  f.fail(undefined);
  const events = yield* eventsOf(app, site, before + count);
  expect(told(events)).toEqual((yield* f.sets).slice(1).map((set) => outside(set)));
});
/** Nobody looks at the host for this writer any more, whatever comes. A real repository takes longer over one look. */
const stops = Effect.fnUntraced(function* (
  f: Scene,
  app: App,
  { target }: Site,
  pause: Effect.Effect<void> = rests,
) {
  yield* pause;
  const looks = app.looks();
  const { length } = yield* app.events(target, 0);
  yield* f.push();
  yield* pause;
  expect(app.looks(), "nobody looks any more").toBe(looks);
  expect(yield* app.events(target, 0)).toHaveLength(length);
});

// O5. Plants: end before the last look; read a failure as no patch sets; take a change that is not there for one with none; look on after the
// end.
for (const down of Down)
  it.effect.prop(
    `O5 what people push is told once and in order after any read of the host went wrong, also when the change ended meanwhile, and then the watch ends (${down})`,
    {
      earlier: Arbitrary.array(Arbitrary.all(round), { maxLength: 1 }),
      ...round,
      end: oneOf("Closed", "Merged"),
    },
    ({ earlier, end, ...last }) =>
      provided(
        Effect.gen(function* () {
          const f = yield* scene;
          const app = yield* f.open("caller");
          const site = yield* app.start("one", branch);
          yield* pushes(f, app, site, 1);
          yield* eventsOf(app, site, 1);
          // The watch reads a commit only once a request of ours may have left one with no row.
          if (down === "commit" || earlier.some((one) => one.down === "commit"))
            yield* loses(f, app, site);
          for (const one of earlier) yield* suffers(f, app, site, one);
          yield* suffers(f, app, site, { ...last, down }, f.close(1, end));
          yield* stops(f, app, site);
        }),
      ),
    few,
  );

// Plant: read the state of the change after its patch sets.
it.effect.prop(
  "O5 a push that comes with the end of the change between two reads of one look is told, and then the watch ends",
  { end: oneOf("Closed", "Merged") },
  ({ end }) =>
    provided(
      Effect.gen(function* () {
        const f = yield* scene;
        const app = yield* f.open("caller");
        const site = yield* app.start("one", branch);
        yield* pushes(f, app, site, 1);
        yield* eventsOf(app, site, 1);
        const from = app.looks();
        const happens = Effect.andThen(f.push(), Effect.andThen(f.sets, f.close(1, end)));
        f.amid({ due: () => app.looks() > from, happens: Effect.orDie(happens) });
        const events = yield* eventsOf(app, site, 2);
        expect(events.at(-1)).toEqual(outside((yield* f.sets).at(-1)!));
        yield* stops(f, app, site);
      }),
    ),
  few,
);

// Plants: wake with every outside set, also the ones told; look on once the writer has ended.
it.effect.prop(
  "O5 each push of a person is told by itself, before and after a next push of ours, and all ends with the writer",
  { before: upTo(0, 1), after: upTo(1, 3) },
  ({ before, after }) =>
    provided(
      Effect.gen(function* () {
        const f = yield* scene;
        const app = yield* f.open("caller");
        const site = yield* app.start("one", branch);
        yield* pushes(f, app, site, 1);
        yield* eventsOf(app, site, 1);
        const ours = yield* f.headOf;
        const wanted: unknown[] = [];
        const tells = Effect.fnUntraced(function* (count: number, own: number, back?: CommitId) {
          for (let n = 0; n < count; n++) {
            const commit = yield* f.push(back);
            wanted.push(outside({ number: wanted.length + own + 1, commit }));
            const events = yield* eventsOf(app, site, wanted.length + own);
            expect(events.filter(isOutside)).toEqual(wanted);
          }
        });
        yield* tells(before, 1);
        // The person takes their push back, so that our next one fits.
        yield* tells(before, 1, ours);
        yield* pushes(f, app, site, 2, ours);
        yield* eventsOf(app, site, wanted.length + 2);
        yield* tells(after, 2);
        yield* app.close(site.target);
        yield* stops(f, app, site);
      }),
    ),
  few,
);

// Plants: keep a loop for a change that is over; end it before the news is told; look at nothing but the change when it starts.
it.effect.prop(
  "O5 a change that ended is looked at once more after a restart: news from while the project was down is told, and with none the loop ends, also when nobody can be told",
  { end: oneOf("Closed", "Merged"), count: upTo(0, 2), lost: Arbitrary.schema(Schema.Boolean) },
  ({ end, count, lost }) =>
    provided(
      Effect.gen(function* () {
        const f = yield* scene;
        const site = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.open("caller");
            yield* app.team.add;
            const site = yield* app.start("one", branch, { room: "/public/team" });
            yield* pushes(f, app, site, 1);
            yield* eventsOf(app, site, 1);
            yield* f.push();
            yield* eventsOf(app, site, 2);
            if (lost && !count) yield* app.team.close;
            return site;
          }),
        );
        for (let n = 0; n < count; n++) {
          yield* f.push();
          yield* f.sets;
        }
        yield* f.close(1, end);
        for (const _life of ["the first after it", "one more"]) {
          const events = yield* Effect.scoped(
            Effect.gen(function* () {
              const app = yield* f.open("caller");
              const events = yield* eventsOf(app, site, count + 2);
              yield* stops(f, app, site);
              return events;
            }),
          );
          const sets = (yield* f.sets).slice(1, count + 2);
          expect(told(events)).toEqual(sets.map((set) => outside(set)));
        }
      }),
    ),
  few,
);

// Plant: read the writer's whole record at each look.
it.effect.prop(
  "O5 while nothing new comes, the looks go on and read none of the writer's record again, and the writer shows as idle while its change is open",
  { count: upTo(0, 2) },
  ({ count }) =>
    provided(
      Effect.gen(function* () {
        const f = yield* scene;
        const app = yield* f.open("caller");
        const site = yield* app.start("one", branch);
        yield* pushes(f, app, site, 1);
        yield* eventsOf(app, site, 1);
        for (let n = 0; n < count; n++) {
          yield* f.push();
          yield* eventsOf(app, site, n + 2);
        }
        const [looks, histories] = [app.looks(), app.histories()];
        yield* rests;
        expect(app.looks()).toBeGreaterThan(looks + 2);
        expect(app.histories()).toBe(histories);
        expect(yield* app.isBusy(site.target)).toBe(false);
      }),
    ),
  few,
);

// Plant: remember a look that could not judge yet as one that found nothing.
it.effect.prop(
  "O5 what people push while a request of ours is on its way is told once that request ended",
  { count: upTo(1, 2) },
  ({ count }) =>
    provided(
      Effect.gen(function* () {
        const f = yield* scene;
        const app = yield* f.open("caller");
        const site = yield* app.start("one", branch);
        yield* pushes(f, app, site, 1);
        yield* eventsOf(app, site, 1);
        const parent = yield* f.headOf;
        const [reached, goes] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
        f.hold(Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(goes)));
        const from = yield* pushes(f, app, site, 2, parent);
        yield* Deferred.await(reached);
        expect(yield* app.isBusy(site.target)).toBe(true);
        for (let n = 0; n < count; n++) {
          yield* f.push();
          yield* f.sets;
        }
        yield* rests;
        yield* Deferred.succeed(goes, undefined);
        const found = yield* f.headOf;
        const events = yield* eventsOf(app, site, count + 2);
        const told = events
          .slice(1)
          .filter((event) => event._tag === "event" && event.name === "pushed");
        expect(told).toEqual((yield* f.sets).slice(1).map((set) => outside(set)));
        expect(events).toContainEqual({
          _tag: "event",
          name: "moved",
          data: { ...from, expected: parent, found },
        });
      }),
    ),
  few,
);

/** A bare Git repository on disk with one commit on main, and commits that Git holds and no host can read. */
const onDisk = Effect.gen(function* () {
  const path = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const run = (args: readonly string[], input: string | Buffer = "") =>
    execFileSync("git", ["--git-dir", path, ...args], { input, encoding: "utf8" }).trim();
  run(["init", "--quiet", "--bare"]);
  const as = ["-c", "user.name=PRIVATE", "-c", "user.email=person@example.invalid"];
  const base = run(
    [...as, "commit-tree", run(["hash-object", "-w", "-t", "tree", "--stdin"])],
    "seed",
  );
  run(["update-ref", "refs/heads/main", base]);
  const git = Context.get(
    yield* Layer.build(RealGit.layer({ path, settings: gitSettings })),
    Repository,
  );
  const on = (parent: CommitId, message: Buffer, ...how: string[]) =>
    CommitId.make(run([...as, ...how, "commit-tree", parent + "^{tree}", "-p", parent], message));
  return {
    git,
    root: CommitId.make(base),
    latin: (parent: CommitId) =>
      on(parent, Buffer.from("caf\u00e9", "latin1"), "-c", "i18n.commitEncoding=ISO-8859-1"),
    large: (parent: CommitId) => on(parent, Buffer.alloc(gitSettings.limits.bytes + 1, "a")),
  };
});

// Plants: fail on a commit that can never be read; wait for it while a request of ours is on its way.
for (const moved of [false, true])
  it.effect.prop(
    `O5 a commit in Latin-1 and one past the size limit are each told once, a later plain push too, and then the watch ends with the change${moved ? ", also when a request of ours met the first one and ended as moved" : ""}`,
    { end: oneOf("Closed", "Merged") },
    ({ end }) =>
      provided(
        Effect.gen(function* () {
          const real = yield* onDisk;
          const f = yield* sceneOf(real);
          const app = yield* f.open("caller");
          const site = yield* app.start("one", branch);
          yield* pushes(f, app, site, 1);
          yield* eventsOf(app, site, 1);
          const latin = real.latin(yield* f.headOf);
          if (moved) yield* loses(f, app, site, latin);
          else {
            yield* f.push(latin);
            yield* eventsOf(app, site, 2);
          }
          const { length } = yield* app.events(site.target, 0);
          yield* f.push(real.large(latin));
          yield* eventsOf(app, site, length + 1);
          yield* f.push();
          const events = yield* eventsOf(app, site, length + 2);
          const sets = yield* f.sets;
          expect(sets).toHaveLength(4);
          expect(told(events)).toEqual(sets.slice(1).map((set) => outside(set)));
          yield* f.close(1, end);
          yield* stops(f, app, site, Effect.sleep("1 second"));
        }),
      ),
    few,
  );

class Gate extends Context.Service<Gate, LedgerAdmission.LedgerAdmission>()("test/Gate") {}
/** The runner tries a row that it could not save again after this long. Here it does so soon. */
const quick = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Clock.Clock, (clock) =>
    Effect.provideService(effect, Clock.Clock, {
      currentTimeMillisUnsafe: () => clock.currentTimeMillisUnsafe(),
      currentTimeMillis: clock.currentTimeMillis,
      currentTimeNanosUnsafe: () => clock.currentTimeNanosUnsafe(),
      currentTimeNanos: clock.currentTimeNanos,
      monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
      monotonicTimeNanos: clock.monotonicTimeNanos,
      sleep: (duration) => clock.sleep(Duration.toMillis(duration) === 10_000 ? poll : duration),
    }),
  );
const readTag = Schema.decodeUnknownOption(
  Schema.Struct({ message: Schema.Struct({ _tag: Schema.String }) }),
);
const readTake = Schema.decodeUnknownOption(
  Schema.Struct({ to: Schema.Struct({ name: Schema.String }), entry: EntryId }),
);
const readTool = Schema.decodeUnknownOption(Schema.Struct({ tool: Schema.String }));

/** Where the runner stands, by the row it is about to save. */
const at = {
  /** Its next message is this one, which waits in the inbox. */
  takes:
    (tag: string) => (row: LedgerAdmission.Incoming, tx: Parameters<LedgerAdmission.Admit>[1]) =>
      row.stream === "os/takes" &&
      Option.exists(readTake(row.body), ({ to, entry }) =>
        Option.exists(
          Option.flatMap(tx.get("inbox/" + to.name, entry), ({ body }) => readTag(body)),
          ({ message }) => message._tag === tag,
        ),
      ),
  /** Its step is about to use a tool. */
  uses: (row: LedgerAdmission.Incoming) =>
    row.stream === "os/handoffs" &&
    Option.exists(readTool(row.body), ({ tool }) => tool !== "changerequest.publish"),
};
/** Holds the runner right before the first such row, from when it is set until it is let go. */
const gated = Effect.sync(() => {
  let wanted: ReturnType<typeof at.takes> | undefined;
  let sees = wanted;
  let met = false;
  return {
    admissions: [
      {
        tag: Gate,
        admission: {
          admit: (row, tx) => {
            if (sees?.(row, tx)) met = true;
            if (!met || !wanted?.(row, tx)) return Result.void;
            return Result.fail("held by a law");
          },
        } satisfies LedgerAdmission.LedgerAdmission,
      },
    ],
    /** `met` waits for the held row, or for an earlier one that passes. Nothing is held before that one. */
    set: (next: typeof wanted, first = next) => {
      wanted = next;
      sees = first;
      met = false;
    },
    met: Effect.repeat(Effect.sleep("2 millis"), { until: () => met }).pipe(
      Effect.timeoutOrElse({
        duration: "5 seconds",
        orElse: () => Effect.die("the runner never came to that row"),
      }),
      Effect.asVoid,
    ),
  };
});

/** When the job that pushed loses its room, and where the runner stands at that moment. */
const moments = {
  "before the push": undefined,
  "while its own answer is taken in": "own",
  "when the news is saved": at.takes("@wake"),
  "when the news is taken": at.uses,
  "while the writer asks what is new": "asks",
  "when the news is taken, and the project stops there": at.uses,
} as const;
const ends = ["access comes back", "a second job pushes"] as const;

// O6. Plants: hand anything over in the step that takes an own answer; stop after the first accepted wake; count a refused step as told; start
// the loop only from a publish.
for (const [when, moment] of Object.entries(moments))
  for (const [k, end] of ends.entries())
    for (const restarts of [true, false]) {
      const cut = when.endsWith("stops there");
      if (cut && !restarts) continue;
      const count = when === "before the push" ? 2 : 1 + k;
      it.effect(
        `O6 access ends ${when}, then ${end}${restarts ? " after a restart" : ""}: each outside set and each push of ours is told once, and later requests go through`,
        () =>
          provided(
            Effect.gen(function* () {
              const f = yield* scene;
              const gate = yield* gated;
              const [asked, lost] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
              let asks = false;
              const opens = (who: "caller" | "alternate") =>
                quick(
                  f.open(who, {
                    admissions: gate.admissions,
                    asking: Effect.suspend(() =>
                      asks
                        ? Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(lost))
                        : Effect.void,
                    ),
                  }),
                );
              const second = end === "a second job pushes";
              const takes = (app: App) => (second ? app.revoke : app.team.close);
              /** From a job with access to one without, at the moment. */
              const loses = Effect.fnUntraced(function* (app: App, site: Site) {
                if (moment === "own") {
                  // Whatever that step hands over next has to wait until the access is gone.
                  gate.set(at.uses, at.takes("@published"));
                  yield* pushes(f, app, site, 1);
                  yield* gate.met;
                  yield* takes(app);
                  yield* f.push();
                } else if (moment === undefined) {
                  yield* takes(app);
                  yield* f.push();
                } else {
                  if (moment === "asks") asks = true;
                  else gate.set(moment);
                  yield* f.push();
                  yield* moment === "asks" ? Deferred.await(asked) : gate.met;
                  yield* takes(app);
                }
                if (cut) return;
                gate.set(undefined);
                asks = false;
                yield* Deferred.succeed(lost, undefined);
                for (let n = 1; n < count; n++) {
                  yield* f.push();
                  yield* f.sets;
                }
                yield* rests;
              });
              const own: unknown[] = [];
              const starts = Effect.fnUntraced(function* (app: App) {
                yield* app.team.add;
                return yield* app.start("one", branch, { room: "/public/team" });
              });
              const first = Effect.fnUntraced(function* (app: App, site: Site) {
                yield* pushes(f, app, site, 1);
                yield* eventsOf(app, site, 1);
              });
              const heals = Effect.fnUntraced(function* (app: App, site: Site) {
                if (!second) {
                  yield* app.team.reopen;
                  const sets = yield* f.sets;
                  yield* eventsOf(app, site, sets.length);
                }
                // The person takes their push back, so that our next one fits.
                const [ours] = yield* f.sets;
                if ((yield* f.headOf) !== ours!.commit) yield* f.push(ours!.commit);
                const { length } = yield* f.sets;
                yield* pushes(f, app, site, 2, ours!.commit);
                const events = yield* eventsOf(app, site, length + 1);
                const sets = yield* f.sets;
                expect(told(events).filter((one) => isOutside(one))).toEqual(
                  sets.slice(1, -1).map((set) => outside(set)),
                );
                // Whoever still had access when the writer asked is told. After that it is the second job's news.
                if (second && moment !== "asks")
                  for (const { event, identity } of yield* app.events(site.target, 0))
                    if (event._tag === "event" && isOutside(event))
                      expect(identity).toEqual({ _tag: "stamped", senders: [f.caller] });
                own.push(...events.filter((one) => !isOutside(one)));
                expect(own).toMatchObject([
                  { name: "pushed", data: { patchSet: 1, asker: { request: "d1" } } },
                  { name: "pushed", data: { patchSet: length + 1, asker: { request: "d2" } } },
                ]);
              });
              // A runner has one sender, so a second job always opens its own.
              const site = yield* Effect.scoped(
                Effect.gen(function* () {
                  const app = yield* opens(second ? "alternate" : "caller");
                  const site = yield* starts(app);
                  if (moment !== "own") yield* first(app, site);
                  if (!second || moment === "own") yield* loses(app, site);
                  if (!second && !restarts) yield* heals(app, site);
                  return site;
                }),
              );
              if (second && moment !== "own") {
                const later = yield* Effect.scoped(
                  Effect.gen(function* () {
                    const app = yield* opens("caller");
                    yield* loses(app, site);
                    if (!restarts) yield* heals(app, site);
                    return restarts;
                  }),
                );
                if (!later) return;
              } else if (!second && !restarts) return;
              gate.set(undefined);
              yield* heals(yield* opens("caller"), site);
            }),
          ),
      );
    }

// O9. Plant: forget how a request ended once its answer is sent.
for (const restarts of [false, true])
  it.effect(
    `O9 access ends when the answer to a request is saved and not taken in: once access is back${restarts ? " after a restart" : ""}, the next request goes through, and then nobody keeps how the first one ended`,
    () =>
      provided(
        Effect.gen(function* () {
          const f = yield* scene;
          const gate = yield* gated;
          const opens = quick(f.open("caller", { admissions: gate.admissions }));
          const next = Effect.fnUntraced(function* (app: App, site: Site) {
            yield* app.team.reopen;
            yield* Effect.repeat(app.outcomeOf(site.target, "d1"), {
              until: (known) => known !== null,
              schedule: Schedule.spaced("5 millis"),
            }).pipe(Effect.timeout("5 seconds"), Effect.orDie);
            const from = yield* pushes(f, app, site, 2, yield* f.headOf);
            const events = yield* eventsOf(app, site, 1);
            expect(events).toMatchObject([{ name: "pushed", data: { patchSet: 2, asker: from } }]);
            expect(yield* app.outcomeOf(site.target, "d1")).toBe(null);
          });
          const site = yield* Effect.scoped(
            Effect.gen(function* () {
              const app = yield* opens;
              yield* app.team.add;
              const site = yield* app.start("one", branch, { room: "/public/team" });
              gate.set(at.takes("@published"));
              yield* pushes(f, app, site, 1);
              yield* gate.met;
              yield* app.team.close;
              gate.set(undefined);
              yield* eventsOf(app, site, 0);
              if (!restarts) yield* next(app, site);
              return site;
            }),
          );
          if (restarts) yield* next(yield* opens, site);
        }),
      ),
  );

// O7 and O4. Plants: fill in the commit's author; fill in the change's author; save an `answered` row for an outside set.
it.effect.prop(
  "O7 and O4 the room hears the account the host names, or that it names none, and no name out of the commit; and the project's rows of what it pushed stay as they were",
  { names: Arbitrary.array(oneOf("octocat", "", " ", "hubot"), { minLength: 1, maxLength: 3 }) },
  ({ names }) =>
    provided(
      Effect.gen(function* () {
        const f = yield* scene;
        const app = yield* f.open("caller");
        const site = yield* app.start("one", branch);
        yield* pushes(f, app, site, 1);
        yield* app.events(site.target, 1);
        const evidence = Effect.gen(function* () {
          const change = ChangeRequest.ChangeNumber.make(1);
          const pushed = yield* app.ledger.transaction((tx) =>
            Publications.pushed(tx, { project, repository, change }),
          );
          return { pushed, rows: yield* read(app.ledger, "os/branch-outcomes") };
        });
        const before = yield* evidence;
        expect(Result.getOrThrow(before.pushed).pushes).toHaveLength(1);
        const wanted = [];
        for (const [n, name] of names.entries()) {
          f.fail("patch sets");
          const commit = yield* f.push();
          if (name !== "") f.accounts.set(commit, name);
          f.fail(undefined);
          wanted.push(outside({ number: n + 2, commit }, name.trim() || null));
          const events = yield* eventsOf(app, site, n + 2);
          expect(events.slice(1)).toEqual(wanted);
          expect(JSON.stringify(events)).not.toContain("PRIVATE");
        }
        expect(yield* evidence).toEqual(before);
      }),
    ),
  depth,
);
