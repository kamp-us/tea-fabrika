// What the sync laws on a real project file share.
import { child, EntryId, EntryName, Ledger } from "@kalfa/ledger";
import { SendDoor } from "@kalfa/os";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { Context, Effect, Result, Schedule } from "effect";

import { place, project } from "./CI.test-support.ts";
import type { tracker } from "./Tracker.ts";

type Host = ReturnType<typeof tracker>;
type Senders = Parameters<Host["bind"]>[0]["senders"];

export const until = <A, E, R>(
  what: string,
  found: Effect.Effect<A, E, R>,
  fits: (value: A) => boolean,
) =>
  Effect.repeat(found, { until: fits, schedule: Schedule.spaced("20 millis") }).pipe(
    Effect.timeoutOrElse({
      duration: "20 seconds",
      orElse: () => Effect.die(new Error("never came: " + what)),
    }),
  );

/** The project's own Ledger, with Tracker's check on its rows. A project can't install that check yet (4206). */
export const checkedBy = (host: Host, ledger: Ledger["Service"], looked = () => {}) =>
  Ledger.of({
    ...ledger,
    transaction: (step) =>
      ledger.transaction((tx) => {
        looked();
        return step({
          ...tx,
          append: (stream, id, entry) => {
            const row = { stream, id, metadata: {}, ...entry };
            Result.getOrThrow(host.admission.admit(row, tx));
            return tx.append(stream, id, entry);
          },
        });
      }),
  });

const issuer = Process.Id.make("00000000-0000-4000-8000-0000000000b1");
/** Files a ticket through Tracker itself, as `file_ticket` does. */
export const filer = (host: Host, ledger: Ledger["Service"], senders: Senders) =>
  Effect.fnUntraced(function* (local: string) {
    const request = { issuer, local: EntryId.make(local) };
    const scope = {
      project,
      computer: place,
      room: "public",
      recipient: issuer,
      writer: ProgramVersion.make("1".repeat(64)),
      sentAt: 1,
      request,
    };
    const args = { title: "Help link", body: "", criteria: ["code"] };
    const door = SendDoor.of(() =>
      Result.succeed({
        project,
        computer: place,
        senders,
        gate: { check: () => Result.void },
      }),
    );
    const live = Context.make(Ledger, ledger).pipe(Context.add(SendDoor, door));
    const { filing } = yield* host
      .bind({ ...scope, senders, _tag: "file_ticket", args })
      .pipe(Effect.provideContext(live));
    return yield* filing.call({
      args,
      id: Program.DeliveryId.make(child(EntryName.make(request.issuer), request.local)),
      metadata: {
        identity: { _tag: "stamped", senders },
        tickets: { ...scope, operation: "file_ticket" },
      },
    });
  });
