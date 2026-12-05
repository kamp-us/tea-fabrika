/**
 * The Ledger on a Durable Object's own SQLite, as `layer` gives it, with how a reader leaves its parked rows: the class's connections take theirs out when
 * they close. `LedgerObject.ts` gives an app all of it but `Leaving`, which only the class's gateway needs. Its Waker is joined: a wake for a connection's
 * reader is pushed to that connection, and any other goes to the app's Waker.
 */
import { Context, Effect, Layer, Option } from "effect";
import type { Revision } from "../../Entry.ts";
import type { StorageFailed } from "../../Errors.ts";
import * as Provider from "../../internal/provider.ts";
import { Ledger, RemoteLedger } from "../../Ledger.ts";
import type { AnyAdmission } from "../../LedgerAdmission.ts";
import { defaults, type Settings } from "../../Settings.ts";
import * as SqliteLedger from "../../SqliteLedger.ts";
import type { ObjectState } from "../LedgerObject.ts";
import { ParkedWaits } from "../Parked.ts";
import { Waker } from "../Waker.ts";
import * as Parking from "./parking.ts";
import { connectionOf } from "./readers.ts";
import { database } from "./storage.ts";

/** The platform's row limit: a Durable Object's SQLite keeps no string, BLOB or row above 2 MB. */
export const ROW_LIMIT = 2_000_000;

/**
 * How a wake reaches a connection the object holds: pushed to it by its id, as the stream and the head when the wake was taken. The class pushes through its
 * gateway; a class with no sign-in holds no connection, and drops it.
 */
export class Pushes extends Context.Service<
  Pushes,
  {
    readonly push: (
      id: string,
      wake: { readonly stream: string; readonly revision: Revision },
    ) => Effect.Effect<void, unknown>;
  }
>()("@kalfa/ledger/cloudflare/internal/Pushes") {}

/** No connection to push to: a class with no sign-in, or an app's own class from `layer`, which holds none. Its wake is dropped. */
export const NO_PUSHES: Layer.Layer<Pushes> = Layer.succeed(Pushes, Pushes.of({ push: () => Effect.void }));

/** `layer`, with how a reader leaves its parked rows, which the class's connections take out when they close. */
export const objectLayer = <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  state: ObjectState,
  settings: Settings = defaults,
  admissions?: Admissions,
): Layer.Layer<
  Ledger | RemoteLedger | ParkedWaits | Parking.Leaving,
  StorageFailed,
  Waker | Pushes | Admissions[number]["Identifier"]
> =>
  Layer.unwrap(
    Effect.gen(function* () {
      yield* Provider.ready(settings, admissions ?? []);

      if (settings.limits.bytes > ROW_LIMIT) {
        return yield* Effect.die(
          new Error(
            `settings: limits.bytes is ${settings.limits.bytes}, above the platform's row limit of 2,000,000 bytes: an entry that big would not fit one row`,
          ),
        );
      }

      const db = database(state.storage);

      return Layer.effectContext(
        Effect.gen(function* () {
          const app = yield* Waker;
          const pushes = yield* Pushes;
          // A connection's reader is no program object: its wake is pushed to that connection, and never reaches the app's Waker, which would reach an
          // object of that name.
          const waker = Waker.of({
            wake: (wake) =>
              Option.match(connectionOf(wake.reader), {
                onNone: () => app.wake(wake),
                onSome: (id) => pushes.push(id, { stream: wake.stream, revision: wake.revision }),
              }),
          });
          // The work runs in the context of the write that handed it over, so a wake's span is in the writer's trace and its clock is the write's.
          const background = (work: Effect.Effect<void>) =>
            Effect.flatMap(Effect.context<never>(), (context) =>
              // oxlint-disable-next-line fabrika/no-effect-run-outside-edge -- edge: the platform's `waitUntil` takes a promise, kept after the call answered
              Effect.sync(() => state.waitUntil(Effect.runPromiseWith(context)(work))),
            );
          const parking = yield* Parking.make(db, waker, background);
          const ledger = parking.wrap(yield* Ledger);

          return Context.make(Ledger, ledger).pipe(
            Context.add(RemoteLedger, ledger),
            Context.add(ParkedWaits, ParkedWaits.of({ wait: parking.wait })),
            Context.add(Parking.Leaving, Parking.Leaving.of({ leave: parking.leave })),
          );
        }),
      ).pipe(Layer.provide(SqliteLedger.layer(db, settings, admissions)));
    }),
  );
