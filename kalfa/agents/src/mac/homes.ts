/** The session homes on this computer: what each job's container and volume went through, and one way in at a time. */
import { type Containers, type Guest, HOME, Refused, Spec } from "@kalfa/container";
import { ProjectId } from "@kalfa/identity";
import { EntryId, type Ledger, type Transaction } from "@kalfa/ledger";
import { Cause, Clock, Duration, Effect, Exit, Option, Schema, Semaphore } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { NotForChat } from "../internal/chat.ts";
import { bad, read, write } from "../ledger/history.ts";
import { every } from "../program/attempts.ts";
import type { Origin } from "../program/work.ts";
import { NoSession, type SessionId } from "../values.ts";
import { digestOf, originOf, owns } from "./binding.ts";
import { stopLeft, type Unseen } from "./stop.ts";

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

export interface Homes {
  /**
   * From `@kalfa/container`, made once for the process by whoever calls this. A chat's no by the image, also at a look at its
   * cut answer or at the end of its job, runs the `container` command beside it, by that name, whatever tool these were
   * made with.
   */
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

/** What starts in a home: a harness that the caller gave, or a chat. */
export interface Start<A> {
  /**
   * A chat. At its no by the image a container that this home has already is stopped, whether `admit` said that no or the
   * container package did. Where nobody sees it stop, the answer is `NotStopped`, with that first no in it.
   */
  readonly chat: boolean;
  /**
   * Asked before anything is made or started. It gives what looks at the container right after its start test, before any
   * other program, and that says what may start.
   */
  readonly admit: Effect.Effect<
    (guest: Guest) => Effect.Effect<A, NotForChat | Refused>,
    NotForChat
  >;
  readonly signIn: (home: SessionHome) => Effect.Effect<void, NoSession | Refused>;
}

/** Nothing can start right now, and that says nothing about who may. It can pass later. */
export class Unready extends Schema.TaggedError<Unready>()("Unready", {}) {}
/**
 * A chat's no by the image, and nobody saw what an earlier process left running in its home stop, so it may still run. It
 * holds the first no, so that a no which is kept or waits still says both.
 */
export class NotStopped extends Schema.TaggedError<NotStopped>()("NotStopped", {
  first: Schema.Union([NotForChat, Refused]),
  seen: Schema.String,
  /** The service listed no container of this home, so another data folder may have it. */
  unlisted: Schema.optionalKey(Schema.Literal(true)),
}) {}
/** A no that says that the image to run is another one, or that it, or the home's files for it, are not there. */
const byImage = (error: unknown): error is NotForChat | Refused =>
  Schema.is(NotForChat)(error)
    ? error.part === "image"
    : Schema.is(Refused)(error) && (error.reason === "image" || error.reason === "lost");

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

/**
 * `making` is saved before anything is made: from there a removal knows of the home, whatever was made of it. A home of an
 * older version has only `began`. `began` is saved before a container first opens: from there a volume that is missing is
 * lost, and none is made. `chat` is saved at a chat's start, before the home is made or opened: from there the home is a
 * chat's, whatever its row says later, until it is removed. An older version does not read it. `filled` is saved after `fill`: from there the files
 * are the agent's. `removing` is saved once
 * nothing in the home is needed: from there nothing starts or reads in it, and only its removal goes on. `removed` is saved
 * after the removal, or when nothing of the home is found where the image of today's settings is. A wrong data folder with
 * that image is not noticed. `one` is a trial's alone, and saved first: the home is in the one container.
 */
const Placed = Schema.Struct({ project: ProjectId });
const Empty = Schema.Struct({});
const rows = {
  one: Empty,
  making: Placed,
  began: Placed,
  chat: Empty,
  filled: Empty,
  removing: Empty,
  removed: Empty,
};
const streamOf = (kind: keyof typeof rows) => "agents/homes/" + kind;

export const makeHomes = Effect.fnUntraced(function* (
  book: Ledger["Service"],
  { containers, spec: { image, size, cpus, memory }, fill, unpublished }: Homes,
  {
    unreviewed,
    chats,
    failure,
    one,
  }: {
    /** The no of the selected image, where that is not the reviewed one. */
    readonly unreviewed: NotForChat | undefined;
    /** Whether the harness of this name is a chat now. */
    readonly chats: (harness: string) => boolean;
    /** The private log. */
    readonly failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
    /** For the disposable trial alone: the one container that holds every home, with one of them open at a time. */
    readonly one?: string | undefined;
  },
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

  const fields = (digest: string, project: ProjectId) => ({
    name: one ?? `kalfa-${digest.slice(0, 32)}`,
    labels: one
      ? { "kalfa.trial": one, "kalfa.project": project }
      : { "kalfa.session": digest, "kalfa.project": project },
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

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const locks = new Map<string, Semaphore.Semaphore>();
  /** An open guest holds its container's name, so a second open would wait for as long as the session lives. With this lock
   * and the guests below nobody but a session keeps one open. */
  const alone = (digest: string) => {
    const name = one ?? digest;
    const lock = locks.get(name) ?? Semaphore.makeUnsafe(1);
    locks.set(name, lock);
    return Semaphore.withPermit(lock);
  };
  /** The guests that sessions hold. */
  const live = new Map<string, Guest>();
  /** Whether a session of another home holds the one container. No look and no read may open it then. */
  const lent = () => one !== undefined && live.size > 0;

  const refusals = new Map<
    string,
    { readonly until: number; readonly cause: Cause.Cause<Refused | NotForChat> }
  >();
  /** Within the pause it fails the same way again, and the container tool is not asked. */
  const paced = Effect.fnUntraced(function* <A, E, R>(
    digest: string,
    open: Effect.Effect<A, E | Refused | NotForChat, R>,
  ) {
    const last = refusals.get(digest);
    if (last && (yield* Clock.currentTimeMillis) < last.until)
      return yield* Effect.failCause(last.cause);
    refusals.delete(digest);
    const keep = (cause: Cause.Cause<Refused | NotForChat>) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        refusals.set(digest, { until: now + Duration.toMillis(PAUSE), cause });
      });
    return yield* open.pipe(
      Effect.tapError((error) =>
        Schema.is(Refused)(error) || Schema.is(NotForChat)(error)
          ? keep(Cause.fail(error))
          : Effect.void,
      ),
      Effect.tapDefect((defect) => keep(Cause.die(defect))),
    );
  });

  /**
   * Whether this home is a chat's: it has the `chat` row, or its harness is a chat now. Such a home holds a person's talk, so
   * no image but the reviewed one may open it. It is asked under the lock, and a row that cannot be read fails, so nothing is
   * opened.
   */
  const chatsHome = (digest: string, harness: string) =>
    Effect.map(get("chat", digest), (marked) => marked !== undefined || chats(harness));
  /** What starts or reads asks this under the lock. Else a removal can begin after the answer. */
  const standing = Effect.fnUntraced(function* <A, E, R>(
    digest: string,
    use: Effect.Effect<A, E, R>,
  ) {
    if (yield* get("removing", digest)) return yield* new NoSession();
    return yield* use;
  });
  /** The home's container, restarted and tested, with both folders there. */
  const enter = Effect.fnUntraced(function* <A, E>(
    digest: string,
    project: ProjectId,
    look: (guest: Guest) => Effect.Effect<A, E>,
  ) {
    const guest = yield* containers.open(specOf(digest, project));
    const found = yield* look(guest);
    const home: SessionHome = { folder: folderOf(digest), scratch: SCRATCH, read: guest.read };
    yield* guest.read(
      ["/usr/bin/bash", "--norc", "-c", PREPARE, "prepare", home.folder, home.scratch],
      small,
    );
    return { guest, home, found };
  });

  /** How the last private stop of each home ended. */
  const stops = new Map<
    string,
    { readonly until: number; readonly exit: Exit.Exit<boolean, Unseen> }
  >();
  /** The private stop of one home, once in the pause however many ask. */
  const stop = Effect.fnUntraced(function* (digest: string, project: ProjectId) {
    let last = stops.get(digest);
    if (!last || (yield* Clock.currentTimeMillis) >= last.until) {
      const exit = yield* Effect.exit(stopLeft(spawner, fields(digest, project)));
      last = { until: (yield* Clock.currentTimeMillis) + Duration.toMillis(PAUSE), exit };
      stops.set(digest, last);
    }
    return yield* last.exit;
  });
  /** Whether the container of this home is there, stopped. Where that is not seen, it is said with the home's `first` no. */
  const stopped = (digest: string, project: ProjectId, first: NotForChat | Refused) =>
    stop(digest, project).pipe(Effect.mapError(({ seen }) => new NotStopped({ first, seen })));
  /** Before a chat's no by the image: what an earlier process left running in this home ends first. */
  const stopBefore = Effect.fnUntraced(function* (digest: string, first: NotForChat | Refused) {
    // Nothing was ever opened in a home without this row, so nothing runs there.
    const began = yield* get("began", digest);
    if (began) yield* stopped(digest, began.project, first);
  });
  /**
   * For a home that cannot be opened, the stop is all that says that nothing works on it. An open would refuse over another
   * data folder, so a name that is not in the list says nothing here.
   */
  const stopOnly = Effect.fnUntraced(function* (
    digest: string,
    project: ProjectId,
    first: NotForChat | Refused,
  ) {
    if (yield* stopped(digest, project, first)) return;
    const seen = "no container of this home is listed";
    return yield* new NotStopped({ first, seen, unlisted: true });
  });

  /** From a home in any state to what may start in it, with the project's files there, held until the caller's scope closes. */
  const start = Effect.fnUntraced(function* <A>(
    origin: Origin,
    project: ProjectId,
    { chat, admit, signIn }: Start<A>,
  ) {
    const digest = yield* digestOf(origin);
    /**
     * A chat's start marks its home before anything of it is made or opened, and nothing takes that back. Nothing else marks
     * one. A marked home takes no other program.
     */
    const own = Effect.gen(function* () {
      const marked = yield* get("chat", digest);
      if (chat && !marked && !unreviewed) yield* save("chat", digest, {});
      if (chat || !(marked || one)) return;
      const taken = new NotForChat({ part: "home" });
      yield* stopBefore(digest, taken);
      return yield* taken;
    });
    return yield* Effect.gen(function* () {
      if (live.has(digest)) return yield* new Unready();
      const look = yield* admit;
      if (!(yield* get("began", digest))) {
        // A refused `make` may have made some of it, and nobody else knows.
        if (one && !(yield* get("one", digest))) yield* save("one", digest, {});
        if (!(yield* get("making", digest))) yield* save("making", digest, { project });
        // The one volume held the sign-in and every talk, so once there was a home nobody makes it anew. A project whose agents had
        // containers of their own gets none either.
        const began = one
          ? yield* write(book.transaction((tx) => tx.head(streamOf("began")).revision))
          : 0;
        if (!began) yield* containers.make(specOf(digest, project));
        yield* save("began", digest, { project });
      }
      const { guest, home, found } = yield* enter(digest, project, look);
      if (!(yield* get("filled", digest))) {
        yield* fill(origin, home);
        yield* save("filled", digest, {});
      }
      yield* signIn(home);
      // It goes before the container stops, since a later finalizer runs first.
      yield* Effect.addFinalizer(() => Effect.sync(() => live.delete(digest)));
      live.set(digest, guest);
      return found;
    }).pipe(
      (opened) => standing(digest, Effect.andThen(own, paced(digest, opened))),
      // Before the no is the answer. If nobody sees it stop, that is the answer.
      Effect.tapError((error) =>
        chat && byImage(error) ? stopBefore(digest, error) : Effect.void,
      ),
      alone(digest),
    );
  });

  /**
   * Whether nothing works on this session any more. An open that passes has stopped the container and seen it stopped. A home
   * that may not be opened, or a chat's that is refused for its image or its files, gets the private stop, and the proof is
   * that it saw the container stopped. Any other refusal proves nothing. A home that is going away had its last stop before
   * that was saved.
   */
  const exited = Effect.fnUntraced(function* (id: SessionId) {
    const { session } = yield* read(book, id);
    const digest = FOLDER.exec(session.folder)?.[1];
    const began = digest && (yield* get("began", digest));
    if (!digest || !began) return false;
    // A trial says nothing of a home that the installed build made: that one has a container of its own.
    if (one && !(yield* get("one", digest))) return false;
    return yield* Effect.gen(function* () {
      if (live.has(digest)) return false;
      if (yield* get("removing", digest)) return true;
      // Whoever holds the one container now opened it after this session closed, and that open saw it stopped.
      if (lent()) return true;
      const mine = yield* chatsHome(digest, session.harness);
      if (mine && unreviewed) yield* stopOnly(digest, began.project, unreviewed);
      else
        yield* paced(digest, Effect.scoped(containers.open(specOf(digest, began.project)))).pipe(
          Effect.asVoid,
          Effect.catch(
            Effect.fnUntraced(function* (error) {
              if (!mine || !byImage(error)) return yield* Effect.fail(error);
              yield* stopOnly(digest, began.project, error);
            }),
          ),
        );
      return true;
    }).pipe(alone(digest));
  });

  const home = Effect.fnUntraced(function* (origin: Origin) {
    const digest = yield* digestOf(origin);
    const began = yield* get("began", digest);
    if (!began || !(yield* get("filled", digest))) return yield* new NoSession();
    const harness = yield* owns(book, digest, origin);
    if (!harness || (yield* get("removing", digest))) return yield* new NoSession();
    return {
      folder: folderOf(digest),
      scratch: SCRATCH,
      read: (...args) => {
        const now = (guest: Guest) => guest.read(...args);
        const opened = Effect.gen(function* () {
          if ((yield* chatsHome(digest, harness)) && unreviewed)
            return yield* new Refused({
              reason: "image",
              detail: "a chat's home is not opened in an image that was not reviewed",
            });
          if (lent())
            return yield* new Refused({ reason: "failed", detail: "another talk is open" });
          return yield* Effect.scoped(
            Effect.flatMap(containers.open(specOf(digest, began.project)), now),
          );
        });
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
    const harness = home && (yield* owns(book, digest, origin));
    if (!home || !harness) return yield* new NoSession();
    const { project } = home;
    const kept = (why: Extract<Finished, { _tag: "kept" }>["why"]): Finished => ({
      _tag: "kept",
      why,
    });
    // The one container holds the sign-in and every other talk, so no end of one job judges or removes it.
    if (one) return kept("unread");
    if (!(yield* get("removing", digest)) && !(yield* release)) return kept("open");
    return yield* Effect.gen(function* () {
      if (live.has(digest)) return kept("open");
      if (!(yield* get("removing", digest))) {
        const mine = yield* chatsHome(digest, harness);
        const judged = paced(
          digest,
          enter(digest, project, () => Effect.void),
        ).pipe(
          Effect.flatMap(({ home }) => unpublished(origin, home)),
          Effect.scoped,
        );
        // No agent program ran in a home that was never filled, so there is no work in it.
        const why = !(yield* get("filled", digest))
          ? undefined
          : yield* (mine && unreviewed ? Effect.fail(unreviewed) : judged).pipe(
              // A chat's home stays, so what an earlier process left running in it ends here.
              Effect.tapError((error) =>
                mine && byImage(error)
                  ? stopBefore(digest, error).pipe(
                      Effect.catchTag("NotStopped", (unseen) => failure(Cause.fail(unseen))),
                    )
                  : Effect.void,
              ),
            );
        if (why) return kept(why);
        yield* save("removing", digest, {});
      }
      yield* remove(digest, project);
      return { _tag: "removed" } satisfies Finished;
    }).pipe(
      Effect.catchTag("ContainerRefused", ({ reason }) => Effect.succeed(kept(reason))),
      // A chat's no by the image, now or kept from a start within the minute, so nobody looked at the work.
      Effect.catchTag("NotForChat", () => Effect.succeed(kept("unread"))),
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
  /** Goes on with every removal that was cut. One that fails holds up no other. The next `finish` or the next life tries again. */
  const goOn = (failure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>) => {
    const quiet = Effect.catchCause((cause: Cause.Cause<unknown>) =>
      Cause.hasInterruptsOnly(cause) ? Effect.interrupt : failure(cause),
    );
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
  return { standing, start, exited, home, finish, kept, goOn };
});
