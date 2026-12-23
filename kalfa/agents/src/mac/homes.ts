/** The session homes on this computer: what each job's container and volume went through, and one way in at a time. */
import { type Containers, type Guest, HOME, Refused, Spec } from "@kalfa/container";
import { ProjectId } from "@kalfa/identity";
import { EntryId, type Ledger, type Transaction } from "@kalfa/ledger";
import { Cause, Clock, Duration, Effect, Option, Schema, Semaphore } from "effect";

import { type AgentsUnavailable, bad, read, write } from "../ledger/history.ts";
import { every, stoppedIn } from "../program/attempts.ts";
import type { Origin } from "../program/work.ts";
import { NoSession, type SessionId } from "../values.ts";
import { digestOf, originOf, owns } from "./binding.ts";

/** Where one private session works: two folders on its own volume, and one way to run a program there. */
export interface SessionHome<E = Refused> {
  /** The session's folder, `/session/<digest>`. It is there, and empty before the first `fill`. */
  readonly folder: string;
  /** For a take: `/session/scratch`, outside `folder`, on the volume. Emptied at every session start. */
  readonly scratch: string;
  /** Runs one program as the agent's user, with `HOME=/session`. */
  readonly read: (...args: Parameters<Guest["read"]>) => Effect.Effect<Uint8Array, E>;
}

/** What of a job's work is not published: commits, changes that are in no commit, work that `strays` finds, or nobody can say. */
export type Leftover = "commits" | "changes" | "branches" | "unread";
export type Finished =
  | { readonly _tag: "removed" }
  | { readonly _tag: "kept"; readonly why: Leftover | Refused["reason"] | "open" };

/** A home that a look left on this computer, by its container's name. `work` is work that may not be published. */
export interface Left {
  readonly name: string;
  readonly why: "work" | Refused["reason"];
}
/** What a look at the homes asks and says. */
export interface Looking {
  /** Whether this session was asked for to make work that somebody publishes. A failure is no answer, so the home stays. */
  readonly edits: (origin: Origin) => Effect.Effect<boolean, AgentsUnavailable>;
  /** Hears once in this process that a home stays, and why. */
  readonly say: (left: Left) => Effect.Effect<void>;
}

export interface Homes {
  /** From `@kalfa/container`, made once for the process by whoever calls this. */
  readonly containers: Containers;
  /**
   * The approved image, `name@sha256:...`, and how large one session may be. `memory` has to be above 256M, which
   * its `/tmp` may take, and is a number with `M` or `G`. A spec that no container can be made from is a defect of
   * `Mac.make`. An open session holds its memory until it closes. Leave about 2 GB free beside what all open sessions may
   * use: checking an agent's commits can take about 1.3 GB in one process outside the containers.
   */
  readonly spec: Pick<Spec, "image"> & Partial<Pick<Spec, "size" | "cpus" | "memory">>;
  /**
   * Puts the project's files into `folder`. It runs in the job's own container, after its start test and before any agent
   * program. After a crash or a failure it runs again, on whatever it left, and once it answered never again. `Refused`
   * and a defect make the turn wait, and only `Refused` is told to the asker. `NoSession` refuses the turn for good. A
   * change of the settings never waits: it is refused, and the next request asks again. Use the home it is given:
   * `home(origin)` of the same job answers `NoSession` until this is done.
   */
  readonly fill: (origin: Origin, home: SessionHome) => Effect.Effect<void, NoSession | Refused>;
  /**
   * What of this job's work is not published, or nothing when its home may go with all its files. `finish` asks it, with the
   * job's session closed and its container open. No agent program runs then. Answer `unread` when you cannot say. Use the home
   * it is given: `home(origin).read` of the same job waits for this answer, and so for ever. Nothing else looks at the files:
   * whatever you leave out, such as those beside the project's folder in the session's volume, goes with the home.
   */
  readonly unpublished: (
    origin: Origin,
    home: SessionHome,
  ) => Effect.Effect<Leftover | undefined, Refused>;
}

/** Nothing can start right now, and that says nothing about who may. It can pass later. */
export class Unready extends Schema.TaggedError<Unready>()("Unready", {}) {}

const SCRATCH = `${HOME}/scratch`;
export const folderOf = (digest: string) => `${HOME}/${digest}`;
const FOLDER = new RegExp(`^${HOME}/([0-9a-f]{64})$`);

/**
 * Right after a restart no program runs, so whatever holds a lock of Git is gone. `-delete` would make `find` look into the
 * object store after all, and a branch's name never ends in `.lock`. A lock that cannot be removed is the agent's own doing
 * and stops its Git alone, so it refuses no start.
 */
const PREPARE = `
/usr/bin/chmod -R u+rwX -- "$2" 2>/dev/null
/usr/bin/rm -rf -- "$2" && /usr/bin/mkdir -p -m 700 -- "$1" "$2" || exit
[ -d "$1/.git" ] || exit 0
/usr/bin/find "$1/.git" -path "$1/.git/objects" -prune -o -name '*.lock' -type f -exec /usr/bin/rm -f -- {} +
exit 0`;
const small = { bytes: 1000, time: Duration.seconds(30) };

/** How long a refused start is not tried again. A waiting turn asks every few seconds, and each try restarts a container. */
const PAUSE = Duration.minutes(1);

/** `making` is saved before anything is made: from there a removal knows of the home, whatever was made of it. A home of an
 * older version has only `began`. `began` is saved before a container first opens: from there a volume that is missing is lost, and none is made. `filled`
 * is saved after `fill`: from there the files are the agent's. `removing` is saved once nothing in the home is needed: from
 * there nothing starts or reads in it, and only its removal goes on. `removed` is saved after the removal, or when nothing of
 * the home is found where the image of today's settings is. A wrong data folder with that image is not noticed. */
const Placed = Schema.Struct({ project: ProjectId });
const Empty = Schema.Struct({});
const rows = { making: Placed, began: Placed, filled: Empty, removing: Empty, removed: Empty };
const streamOf = (kind: keyof typeof rows) => "agents/homes/" + kind;

export const makeHomes = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  { containers, spec: { image, size, cpus, memory }, fill, unpublished }: Homes,
) {
  const get = Effect.fnUntraced(function* <K extends keyof typeof rows>(kind: K, digest: string) {
    const row = yield* write(
      book.transaction((tx) => tx.get(streamOf(kind), EntryId.make(digest))),
    );
    if (Option.isNone(row)) return;
    if (row.value.type !== kind) return yield* bad(row);
    const schema: Schema.Codec<(typeof rows)[K]["Type"], unknown> = rows[kind];
    return yield* Schema.decodeUnknownEffect(schema)(row.value.body, {
      onExcessProperty: "error",
    }).pipe(Effect.mapError(bad));
  });
  /** Whose project a home is of, once anything of it may be on this computer. */
  const placed = Effect.fnUntraced(function* (digest: string) {
    return (yield* get("making", digest)) ?? (yield* get("began", digest));
  });
  const save = (kind: keyof typeof rows, digest: string, body: { project?: ProjectId }) =>
    write(book.append(streamOf(kind), EntryId.make(digest), { type: kind, body }));

  const nameOf = (digest: string) => `kalfa-${digest.slice(0, 32)}`;
  const fields = (digest: string, project: ProjectId) => ({
    name: nameOf(digest),
    labels: { "kalfa.session": digest, "kalfa.project": project },
    image,
    ...(size === undefined ? {} : { size }),
    ...(cpus === undefined ? {} : { cpus }),
    ...(memory === undefined ? {} : { memory }),
  });
  const specOf = (digest: string, project: ProjectId) => Spec.make(fields(digest, project));

  // Checked here once, so that a wrong one stops the caller. Inside a turn it would only make that turn wait.
  yield* Spec.makeEffect(fields("0".repeat(64), ProjectId.make("any"))).pipe(
    Effect.mapError((issue) => new Schema.SchemaError(issue)),
    Effect.orDie,
  );

  const locks = new Map<string, Semaphore.Semaphore>();
  /** An open guest holds its container's name, so a second open would wait for as long as the session lives. With this lock
   * and the guests below nobody but a session keeps one open. */
  const lockOf = (digest: string) => {
    const lock = locks.get(digest) ?? Semaphore.makeUnsafe(1);
    locks.set(digest, lock);
    return lock;
  };
  const alone = (digest: string) => Semaphore.withPermit(lockOf(digest));
  /** The guests that sessions hold. */
  const live = new Map<string, Guest>();

  const refusals = new Map<
    string,
    { readonly until: number; readonly cause: Cause.Cause<Refused> }
  >();
  /** Within the pause it fails the same way again, and the container tool is not asked. */
  const paced = Effect.fnUntraced(function* <A, E, R>(
    digest: string,
    open: Effect.Effect<A, E | Refused, R>,
  ) {
    const last = refusals.get(digest);
    if (last && (yield* Clock.currentTimeMillis) < last.until)
      return yield* Effect.failCause(last.cause);
    refusals.delete(digest);
    const keep = (cause: Cause.Cause<Refused>) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        refusals.set(digest, { until: now + Duration.toMillis(PAUSE), cause });
      });
    return yield* open.pipe(
      Effect.tapError((error) =>
        Schema.is(Refused)(error) ? keep(Cause.fail(error)) : Effect.void,
      ),
      Effect.tapDefect((defect) => keep(Cause.die(defect))),
    );
  });

  /** What starts or reads asks this under the lock. Else a removal can begin after the answer. */
  const standing = Effect.fnUntraced(function* <A, E, R>(
    digest: string,
    use: Effect.Effect<A, E, R>,
  ) {
    if (yield* get("removing", digest)) return yield* new NoSession();
    return yield* use;
  });
  /** The home's container, restarted and tested, with both folders there. */
  const enter = Effect.fnUntraced(function* (digest: string, project: ProjectId) {
    const guest = yield* containers.open(specOf(digest, project));
    const home: SessionHome = { folder: folderOf(digest), scratch: SCRATCH, read: guest.read };
    yield* guest.read(
      ["/usr/bin/bash", "--norc", "-c", PREPARE, "prepare", home.folder, home.scratch],
      small,
    );
    return { guest, home };
  });

  /** From a home in any state to a guest with the project's files in it, held until the caller's scope closes. */
  const start = Effect.fnUntraced(function* (
    origin: Origin,
    project: ProjectId,
    signIn: (home: SessionHome) => Effect.Effect<void, NoSession | Refused>,
  ) {
    const digest = yield* digestOf(origin);
    return yield* Effect.gen(function* () {
      if (live.has(digest)) return yield* new Unready();
      if (!(yield* get("began", digest))) {
        // A refused `make` may have made some of it, and nobody else knows.
        if (!(yield* get("making", digest))) yield* save("making", digest, { project });
        yield* containers.make(specOf(digest, project));
        yield* save("began", digest, { project });
      }
      const { guest, home } = yield* enter(digest, project);
      if (!(yield* get("filled", digest))) {
        yield* fill(origin, home);
        yield* save("filled", digest, {});
      }
      yield* signIn(home);
      // It goes before the container stops, since a later finalizer runs first.
      yield* Effect.addFinalizer(() => Effect.sync(() => live.delete(digest)));
      live.set(digest, guest);
      return guest;
    }).pipe((opened) => standing(digest, paced(digest, opened)), alone(digest));
  });

  /**
   * Whether nothing works on this session any more. An open begins with a stop and sees that the container stopped, so one
   * that passes is the proof. A refused one proves nothing. A home that is going away had its last stop before that was saved.
   */
  const exited = Effect.fnUntraced(function* (id: SessionId) {
    const { session } = yield* read(book, id);
    const digest = FOLDER.exec(session.folder)?.[1];
    const began = digest && (yield* get("began", digest));
    if (!digest || !began) return false;
    return yield* Effect.gen(function* () {
      if (live.has(digest)) return false;
      if (!(yield* get("removing", digest)))
        yield* paced(digest, Effect.scoped(containers.open(specOf(digest, began.project))));
      return true;
    }).pipe(alone(digest));
  });

  const home = Effect.fnUntraced(function* (origin: Origin) {
    const digest = yield* digestOf(origin);
    const began = yield* get("began", digest);
    if (!began || !(yield* get("filled", digest)) || !(yield* owns(book, digest, origin)))
      return yield* new NoSession();
    if (yield* get("removing", digest)) return yield* new NoSession();
    return {
      folder: folderOf(digest),
      scratch: SCRATCH,
      read: (...args) => {
        const now = (guest: Guest) => guest.read(...args);
        const opened = Effect.scoped(
          Effect.flatMap(containers.open(specOf(digest, began.project)), now),
        );
        const held = <E>(otherwise: Effect.Effect<Uint8Array, E>) =>
          Effect.suspend((): Effect.Effect<Uint8Array, E | Refused> => {
            const guest = live.get(digest);
            return guest ? now(guest) : otherwise;
          });
        // An open session is read past the lock. Else this read keeps a start waiting until it is done.
        return held(held(standing(digest, opened)).pipe(alone(digest))).pipe(
          Effect.catchTag(["AgentsUnavailable", "AgentsRefused"], Effect.die),
          Effect.withTracerEnabled(false),
        );
      },
    } satisfies SessionHome<Refused | NoSession>;
  });

  /** The container, then the volume with the files, then the network. After a cut it begins again with what is left. */
  const remove = Effect.fnUntraced(function* (digest: string, project: ProjectId) {
    if (yield* get("removed", digest)) return;
    if ((yield* containers.remove(specOf(digest, project))) === "unsure")
      return yield* new Refused({
        reason: "image",
        detail: "nothing of this home is here, and neither is the approved image",
      });
    yield* save("removed", digest, {});
  });
  /** `release` closes the job's session, and answers false while that has something to do. */
  const finish = Effect.fnUntraced(function* <E>(
    origin: Origin,
    release: Effect.Effect<boolean, E>,
  ) {
    const digest = yield* digestOf(origin);
    const home = yield* placed(digest);
    if (!home || !(yield* owns(book, digest, origin))) return yield* new NoSession();
    const { project } = home;
    const kept = (why: Extract<Finished, { _tag: "kept" }>["why"]): Finished => ({
      _tag: "kept",
      why,
    });
    if (!(yield* get("removing", digest)) && !(yield* release)) return kept("open");
    return yield* Effect.gen(function* () {
      if (live.has(digest)) return kept("open");
      if (!(yield* get("removing", digest))) {
        // No agent program ran in a home that was never filled, so there is no work in it.
        const why = (yield* get("filled", digest))
          ? yield* paced(digest, enter(digest, project)).pipe(
              Effect.flatMap(({ home }) => unpublished(origin, home)),
              Effect.scoped,
            )
          : undefined;
        if (why) return kept(why);
        yield* save("removing", digest, {});
      }
      yield* remove(digest, project);
      return { _tag: "removed" } satisfies Finished;
    }).pipe(
      Effect.catchTag("ContainerRefused", ({ reason }) => Effect.succeed(kept(reason))),
      alone(digest),
    );
  });
  /** The homes with a row of one of these kinds and none of `removed`. */
  const left = <A>(
    kinds: ReadonlyArray<"making" | "began" | "removing">,
    use: (tx: Transaction, digest: EntryId) => A,
  ) =>
    write(
      book.transaction((tx) => {
        const ids = new Set(kinds.flatMap((kind) => every(tx, streamOf(kind)).map(({ id }) => id)));
        return [...ids]
          .filter((id) => Option.isNone(tx.get(streamOf("removed"), id)))
          .map((id) => use(tx, id));
      }),
    );
  /** The jobs of which something may be on this computer, by the book alone. */
  const kept = left(["began", "making"], originOf).pipe(
    Effect.flatMap(
      Effect.forEach(
        Option.match({
          onNone: () => Effect.fail(bad("a home without its job")),
          onSome: Effect.succeed,
        }),
      ),
    ),
  );
  type Failure = (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
  const quietly = (failure: Failure) =>
    Effect.catchCause((cause: Cause.Cause<unknown>) =>
      Cause.hasInterruptsOnly(cause) ? Effect.interrupt : failure(cause),
    );
  /** Goes on with every removal that was cut. One that fails holds up no other. The next look or `finish`, or the next life, tries
   * again. */
  const goOn = (failure: Failure) => {
    const quiet = quietly(failure);
    return left(["removing"], (_, digest) => digest.toString()).pipe(
      Effect.flatMap(
        Effect.forEach(
          (digest) =>
            Effect.flatMap(placed(digest), (home) =>
              home ? remove(digest, home.project) : bad("a home that was never made"),
            ).pipe(alone(digest), quiet),
          { discard: true },
        ),
      ),
      quiet,
    );
  };
  const stopped = stoppedIn(book);
  /** The homes whose container an earlier process may have left running, and this one has stopped. From there our own code stops
   * whatever it opens. */
  const quieted = new Set<string>();
  /** What was said of a home, so that a look each minute does not say it again. */
  const told = new Set<string>();
  /** One look at one home, under its lock. It answers why a home of a stopped agent stays, if somebody should know. */
  const settle = Effect.fnUntraced(function* (
    digest: string,
    origin: Origin,
    edits: Looking["edits"],
  ) {
    // The session's own end stops its container. The next look finds it closed.
    if (live.has(digest)) return;
    const { project } = (yield* placed(digest)) ?? (yield* bad("a home that was never made"));
    if (!(yield* get("removing", digest))) {
      if (!quieted.has(digest)) {
        yield* containers.stop(specOf(digest, project));
        quieted.add(digest);
      }
      if (!(yield* stopped(origin.start))) return;
      // No agent program ran in a home that was never filled, so there is no work in it.
      if (yield* get("filled", digest)) {
        // Nobody can be asked now, and that is never a yes.
        const work = yield* edits(origin).pipe(
          Effect.catchTag("AgentsUnavailable", () => Effect.undefined),
        );
        if (work === undefined) return;
        if (work) return "work" as const;
      }
      yield* save("removing", digest, {});
    }
    yield* remove(digest, project);
  });
  /**
   * One look at every home in the book. It stops what an earlier process left running, and removes what a stopped agent left,
   * unless that may hold work. It asks the container tool nothing about a home that needs neither. One that fails holds up no
   * other, and a home that a turn or a removal is busy with is left to the next look, so nothing waits.
   */
  const clear = (failure: Failure, { edits, say }: Looking) => {
    const quiet = quietly(failure);
    const one = Effect.fnUntraced(function* (digest: EntryId, origin: Option.Option<Origin>) {
      if (Option.isNone(origin)) return yield* bad("a home without its job");
      const stays = yield* settle(digest, origin.value, edits).pipe(
        Effect.catchTag("ContainerRefused", (refusal) => Effect.succeed(refusal)),
        lockOf(digest).withPermitsIfAvailable(1),
        Effect.map(Option.getOrUndefined),
      );
      if (!stays) return;
      const why = stays === "work" ? stays : stays.reason;
      const over = yield* stopped(origin.value.start);
      const words = [digest, over, why].join();
      if (told.has(words)) return;
      told.add(words);
      // A living agent's container is only not stopped yet. That is for the private log.
      if (!over && stays !== "work") return yield* stays;
      yield* say({ name: nameOf(digest), why });
    });
    return left(["began", "making"], (tx, digest) => ({
      digest,
      origin: originOf(tx, digest),
    })).pipe(
      Effect.flatMap(
        Effect.forEach(({ digest, origin }) => quiet(one(digest, origin)), { discard: true }),
      ),
      quiet,
    );
  };
  return { standing, start, exited, home, finish, kept, goOn, clear };
});
