/** The session homes on this computer: what each job's container and volume went through, and one way in at a time. */
import { type Containers, type Guest, HOME, Refused, Spec } from "@kalfa/container";
import { ProjectId } from "@kalfa/identity";
import { EntryId, type Ledger } from "@kalfa/ledger";
import { Cause, Clock, Duration, Effect, Option, Schema, Semaphore } from "effect";

import { bad, read, write } from "../ledger/history.ts";
import type { Origin } from "../program/work.ts";
import { NoSession, type SessionId } from "../values.ts";
import { digestOf, owns } from "./binding.ts";

/** Where one private session works: two folders on its own volume, and one way to run a program there. */
export interface SessionHome<E = Refused> {
  /** The session's folder, `/session/<digest>`. It is there, and empty before the first `fill`. */
  readonly folder: string;
  /** For a take: `/session/scratch`, outside `folder`, on the volume. Emptied at every session start. */
  readonly scratch: string;
  /** Runs one program as the agent's user, with `HOME=/session`. */
  readonly read: (...args: Parameters<Guest["read"]>) => Effect.Effect<Uint8Array, E>;
}

export interface Homes {
  /** From `@kalfa/container`, made once for the process by whoever calls this. */
  readonly containers: Containers;
  /**
   * The approved image, `name@sha256:...`, and how large one session may be. An open session holds its memory for as long
   * as its job lives. Leave about 2 GB free beside what all open sessions may use: checking an agent's commits can take
   * about 1.3 GB in one process outside the containers.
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

/** `began` is saved before a container first opens: from there a volume that is missing is lost, and none is made. `filled`
 * is saved after `fill`: from there the files are the agent's. */
const Began = Schema.Struct({ project: ProjectId });
const Filled = Schema.Struct({});
const rows = { began: Began, filled: Filled };

export const makeHomes = (
  book: Ledger["Service"],
  { containers, spec: { image, size, cpus, memory }, fill }: Homes,
) => {
  const get = Effect.fnUntraced(function* <K extends keyof typeof rows>(kind: K, digest: string) {
    const row = yield* write(
      book.transaction((tx) => tx.get("agents/homes/" + kind, EntryId.make(digest))),
    );
    if (Option.isNone(row)) return;
    if (row.value.type !== kind) return yield* bad(row);
    const schema: Schema.Codec<(typeof rows)[K]["Type"], unknown> = rows[kind];
    return yield* Schema.decodeUnknownEffect(schema)(row.value.body, {
      onExcessProperty: "error",
    }).pipe(Effect.mapError(bad));
  });
  const save = (kind: keyof typeof rows, digest: string, body: { project?: ProjectId }) =>
    write(book.append("agents/homes/" + kind, EntryId.make(digest), { type: kind, body }));

  const specOf = (digest: string, project: ProjectId) =>
    Spec.make({
      name: `kalfa-${digest.slice(0, 32)}`,
      labels: { "kalfa.session": digest, "kalfa.project": project },
      image,
      ...(size === undefined ? {} : { size }),
      ...(cpus === undefined ? {} : { cpus }),
      ...(memory === undefined ? {} : { memory }),
    });

  const locks = new Map<string, Semaphore.Semaphore>();
  /** An open guest holds its container's name, so a second open would wait for as long as the session lives. With this lock
   * and the guests below nobody but a session keeps one open. */
  const alone = (digest: string) => {
    const lock = locks.get(digest) ?? Semaphore.makeUnsafe(1);
    locks.set(digest, lock);
    return Semaphore.withPermit(lock);
  };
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

  /** From a home in any state to a guest with the project's files in it, held until the caller's scope closes. */
  const start = Effect.fnUntraced(function* (
    origin: Origin,
    project: ProjectId,
    signIn: (home: SessionHome) => Effect.Effect<void, NoSession | Refused>,
  ) {
    const digest = yield* digestOf(origin);
    return yield* Effect.gen(function* () {
      if (live.has(digest)) return yield* new Unready();
      const spec = specOf(digest, project);
      if (!(yield* get("began", digest))) {
        yield* containers.make(spec);
        yield* save("began", digest, { project });
      }
      const guest = yield* containers.open(spec);
      const home: SessionHome = { folder: folderOf(digest), scratch: SCRATCH, read: guest.read };
      yield* guest.read(
        ["/usr/bin/bash", "--norc", "-c", PREPARE, "prepare", home.folder, home.scratch],
        small,
      );
      if (!(yield* get("filled", digest))) {
        yield* fill(origin, home);
        yield* save("filled", digest, {});
      }
      yield* signIn(home);
      // It goes before the container stops, since a later finalizer runs first.
      yield* Effect.addFinalizer(() => Effect.sync(() => live.delete(digest)));
      live.set(digest, guest);
      return guest;
    }).pipe((opened) => paced(digest, opened), alone(digest));
  });

  /**
   * Whether nothing works on this session any more. An open begins with a stop and sees that the container stopped, so one
   * that passes is the proof. A refused one proves nothing.
   */
  const exited = Effect.fnUntraced(function* (id: SessionId) {
    const { session } = yield* read(book, id);
    const digest = FOLDER.exec(session.folder)?.[1];
    const began = digest && (yield* get("began", digest));
    if (!digest || !began) return false;
    return yield* Effect.suspend(() =>
      live.has(digest)
        ? Effect.succeed(false)
        : paced(digest, Effect.scoped(containers.open(specOf(digest, began.project)))).pipe(
            Effect.as(true),
          ),
    ).pipe(alone(digest));
  });

  const home = Effect.fnUntraced(function* (origin: Origin) {
    const digest = yield* digestOf(origin);
    const began = yield* get("began", digest);
    if (!began || !(yield* get("filled", digest)) || !(yield* owns(book, digest, origin)))
      return yield* new NoSession();
    return {
      folder: folderOf(digest),
      scratch: SCRATCH,
      read: (...args) => {
        const now = (guest: Guest) => guest.read(...args);
        const opened = Effect.scoped(
          Effect.flatMap(containers.open(specOf(digest, began.project)), now),
        );
        const held = (otherwise: typeof opened) =>
          Effect.suspend(() => {
            const guest = live.get(digest);
            return guest ? now(guest) : otherwise;
          });
        // An open session is read past the lock. Else this read keeps a start waiting until it is done.
        return held(held(opened).pipe(alone(digest))).pipe(Effect.withTracerEnabled(false));
      },
    } satisfies SessionHome<Refused | NoSession>;
  });
  return { start, exited, home };
};
