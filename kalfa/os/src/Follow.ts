import type { ProjectId, Sender } from "@kalfa/identity";
import { type Entry, EntryId, type Ledger, Revision, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { type Array, Effect, Equal, Option, Result, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { readersOf } from "./Access.ts";
import { Boundary, capture, Lost, Revoked, Scope, Stop } from "./FollowLedger.ts";
import { project } from "./FollowSteps.ts";
import type { Rooms } from "./RoomFlow.ts";
import { authenticate, digest, failure, SendFailed } from "./Send.ts";
import { SendDoor } from "./Tree.ts";
import { rows, strict } from "./TreeLedger.ts";

type Request = typeof Program.FollowRequest.Type;
type Reply = typeof Program.FollowReply.Type;
const unavailable = (cause: unknown) =>
  Schema.is(SendFailed)(cause) ? cause : failure("unavailable", cause);
const key = (after?: Program.DeliveryId) => EntryId.make(after ?? "open");
const uuid = () => Program.DeliveryId.make(SecureRandom.uuidV4Unsafe());

function saved(tx: Transaction, stream: string, scope: typeof Scope.Type, request: Request) {
  const all = Result.getOrThrow(rows(tx, stream));
  const batches: Boundary[] = [];
  let stop: typeof Stop.Type | undefined;
  const seen = new Set<string>();
  for (const row of all) {
    if (stop) throw failure("unavailable");
    if (row.type === "ended") {
      stop = Schema.decodeUnknownSync(Stop, strict)(row.body);
      if (
        row.id !== "ended" ||
        !Equal.equals(Schema.decodeUnknownSync(Scope)(stop), scope) ||
        stop.target !== request.target
      )
        throw failure("conflict");
      continue;
    }
    const value = Schema.decodeUnknownSync(Boundary, strict)(row.body);
    const prior = batches.at(-1);
    if (
      row.type !== "boundary" ||
      row.id !== key(value.after) ||
      value.after !== prior?.through ||
      prior?.finished ||
      seen.has(value.through) ||
      value.sources[0].id !== value.target ||
      value.name !== value.sources[0].name ||
      !Equal.equals(Schema.decodeUnknownSync(Scope)(value), scope)
    )
      throw failure("unavailable");
    if (value.target !== request.target || ("name" in request && request.name !== value.name))
      throw failure("conflict");
    seen.add(value.through);
    batches.push(value);
  }
  const after = "after" in request ? request.after : undefined;
  const previous = after ? batches.find((b) => b.through === after) : undefined;
  if (after && !previous) throw failure("conflict");
  const winner = batches.find((b) => b.after === after);
  return { stop, winner, previous, first: batches[0] };
}

type Snapshot = {
  boundary: Boundary;
  data: ReturnType<typeof capture>;
  previous?: Boundary;
  drained: boolean;
};
type Release = { snapshot: Snapshot; reply: Reply };
type Read = Snapshot | Reply | undefined;
type Picture = Effect.Success<ReturnType<typeof project>>;
/** What the host itself may read beside a released reply. None of it is part of the reply. */
type Seen =
  | {
      readonly _tag: "seen";
      readonly reply: Reply;
      readonly picture?: Picture;
      readonly end?: Entry;
    }
  /** Access was checked, and nothing was saved since the last place. */
  | { readonly _tag: "quiet" }
  /** Access was checked, and the steps cannot be read right now. */
  | { readonly _tag: "later" };

/** The place just before a job's first step, for a reader whose access has held since the job was claimed. */
function beginning(scope: typeof Scope.Type, root: Boundary["sources"][0]): Boundary | undefined {
  if (!root.reads.every(({ since }) => since <= root.start)) return;
  const zero = Revision.make(0);
  return {
    ...scope,
    target: root.id,
    name: root.name,
    through: scope.id,
    sources: [{ ...root, facts: root.before, journal: zero, inbox: zero }],
    finished: false,
  };
}

// Read and validate outside the store. Only the final synchronous step can
// install a successor. A concurrent winner is read again at its original cut.
function observe(
  ledger: Ledger["Service"],
  computer: { project: ProjectId; place: typeof Process.Place.Type },
  senders: Array.NonEmptyReadonlyArray<Sender>,
  follower: typeof Process.Id.Type,
  executable: Rooms["executable"] | undefined,
  watcher: { stream: string; initiating: Program.DeliveryId } | undefined,
  whole: boolean,
) {
  return Effect.fn("os.follow")(
    function* (input: Request): Effect.fn.Return<Seen, SendFailed, SendDoor> {
      const request = yield* Schema.decodeUnknownEffect(
        Program.FollowRequest,
        strict,
      )(input).pipe(Effect.mapError((cause) => failure("invalid", cause)));
      const { id, target } = request;
      const scope = Scope.make({
        project: computer.project,
        place: computer.place,
        readers: readersOf(senders),
        follower,
        ...(watcher ? { initiating: watcher.initiating } : {}),
        id,
      });
      const stream = watcher?.stream ?? "os/follows/" + (yield* digest(scope));
      const door = yield* SendDoor;
      const transact = (release?: Release) =>
        ledger
          .transaction((tx): Result.Result<Read, SendFailed> =>
            Result.try({
              try: (): Read => {
                const authenticated = authenticate(tx, door, computer, senders);
                if (Result.isFailure(authenticated)) throw authenticated.failure;
                const { first, previous, winner, stop } = saved(tx, stream, scope, request);
                const end = (reason: (typeof Stop.Type)["reason"]): Reply => {
                  if (!stop)
                    Result.getOrThrow(
                      tx.append(stream, EntryId.make("ended"), {
                        type: "ended",
                        body: { ...scope, target, reason },
                      }),
                    );
                  return { _tag: "ended", id, target, reason };
                };
                if (stop) return end(stop.reason);
                if (request._tag === "leave") {
                  return end("left");
                }
                const name = request._tag === "open" ? request.name : previous!.name;
                const bound =
                  winner ?? (previous?.finished ? previous : release?.snapshot.boundary);
                if (release && release.snapshot.boundary.through !== bound?.through) return;
                try {
                  const read = (from: Boundary | undefined) =>
                    capture(
                      tx,
                      authenticated.success,
                      senders,
                      scope,
                      name,
                      target,
                      executable,
                      from,
                      bound,
                    );
                  const current = read(previous);
                  const from = whole && !previous ? beginning(scope, current.points[0]) : undefined;
                  const data = from ? read(from) : current;
                  if (release) {
                    const { snapshot, reply } = release;
                    if (!Equal.equals(data.points, snapshot.data.points)) return;
                    if (!winner && previous?.through !== snapshot.boundary.through) {
                      const value = { ...snapshot.boundary, finished: reply._tag === "finished" };
                      Result.getOrThrow(
                        tx.append(stream, key(value.after), { type: "boundary", body: value }),
                      );
                    }
                    return reply;
                  }
                  // An unchanged poll has no successor to save. A real quiet
                  // journal record still changes its source point.
                  const unchanged = previous && Equal.equals(previous.sources, data.points);
                  const boundary =
                    bound ??
                    (unchanged ? previous : undefined) ??
                    Boundary.make({
                      ...scope,
                      name,
                      target,
                      through: uuid(),
                      sources: data.points,
                      finished: false,
                      ...(previous ? { after: previous.through } : {}),
                    });
                  return {
                    boundary,
                    data,
                    ...(previous ? { previous } : {}),
                    drained: !!previous?.finished,
                  };
                } catch (cause) {
                  if (cause instanceof Revoked) {
                    if (!first) throw failure("denied", cause);
                    return end("access");
                  }
                  if (cause instanceof Lost && first) return end("history");
                  throw cause;
                }
              },
              catch: unavailable,
            }),
          )
          .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
      for (;;) {
        const snapshot = yield* transact();
        if (!snapshot) continue;
        if ("_tag" in snapshot) {
          if (!whole || snapshot._tag !== "ended") return { _tag: "seen", reply: snapshot };
          const end = yield* ledger
            .transaction((tx) => Option.getOrUndefined(tx.get(stream, EntryId.make("ended"))))
            .pipe(Effect.mapError(unavailable));
          return { _tag: "seen", reply: snapshot, ...(end ? { end } : {}) };
        }
        const { data, boundary, previous, drained } = snapshot;
        // That one transaction checked access and found the same places. There is no history to read again.
        if (whole && !drained && boundary === previous) return { _tag: "quiet" };
        const projected = yield* project(data.sources, boundary, previous).pipe(
          Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
          Effect.result,
        );
        if (Result.isFailure(projected)) {
          if (whole) return { _tag: "later" };
          return yield* projected.failure;
        }
        const picture = projected.success;
        const { steps, changes, finished } = picture;
        const reply: Reply = {
          _tag: finished ? "finished" : previous ? "updated" : "opened",
          id,
          target,
          through: boundary.through,
          steps,
          changes: drained ? [] : changes,
        };
        const ready = yield* transact({ snapshot, reply });
        if (!ready || !("_tag" in ready)) continue;
        // The access check can end the follow here, after the steps were read.
        return { _tag: "seen", reply: ready, ...("steps" in ready ? { picture } : {}) };
      }
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
}

export function followOn(
  ledger: Ledger["Service"],
  computer: { project: ProjectId; place: typeof Process.Place.Type },
  senders: Array.NonEmptyReadonlyArray<Sender>,
  follower: typeof Process.Id.Type,
  executable: Rooms["executable"] | undefined,
  watcher?: { stream: string; initiating: Program.DeliveryId },
) {
  const run = observe(ledger, computer, senders, follower, executable, watcher, false);
  return Effect.fnUntraced(function* (input: Request) {
    const seen = yield* run(input);
    // Only a whole follow answers quiet or later.
    if (seen._tag !== "seen") return yield* failure("unavailable");
    return seen.reply;
  });
}

/**
 * The same follow for a host that shows one job to one person. It opens at the job's first step, so its opening has
 * changes. A program's follow never does, since its opening must start no reaction.
 */
export const followWhole = (
  ...[ledger, computer, senders, follower, executable]: Parameters<typeof followOn>
) => observe(ledger, computer, senders, follower, executable, undefined, true);
