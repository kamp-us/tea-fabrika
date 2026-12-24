/** One way into the project's membership for a change that a connected computer hands over. */
import { Membership, type Revision, type Signed } from "@kalfa/identity";
import {
  AdmissionRefused,
  Ledger,
  type Placed,
  type Refusal,
  RevisionConflict,
} from "@kalfa/ledger";
import { Effect, Option, Result } from "effect";

import type { ConnectionFailed } from "./ConnectionFailed.ts";
import { membership } from "./MiniMember.ts";
import { access, storage } from "./ProjectFile.ts";
import { access as permissions } from "./Read.ts";
import type { Binding } from "./RoutingLedger.ts";

/** The project's Ledger, whose every append first checks, in its own transaction, that the computer is still in. */
const checked = (ledger: Ledger["Service"], { project, sender }: Binding) =>
  Ledger.of({
    ...ledger,
    append: (stream, id, entry, options) =>
      ledger
        .transaction((tx): Result.Result<Placed, Refusal> => {
          const live = permissions(tx, project, [sender]);
          if (Result.isFailure(live))
            return Result.fail(
              new AdmissionRefused({
                admission: "connected computer",
                reason: live.failure.reason,
              }),
            );
          const expected = options?.expectedRevision;
          const { revision: actual } = tx.head(stream);
          // An entry that is already kept answers where it is, as the Ledger's own append does.
          if (expected !== undefined && actual !== expected && Option.isNone(tx.get(stream, id)))
            return Result.fail(new RevisionConflict({ expected, actual }));
          return tx.append(stream, id, entry);
        })
        .pipe(Effect.flatMap((placed) => Effect.fromResult(placed))),
  });

/** The project's membership, for changes that the computer behind a verified connection hands over while it is still in. */
export const membershipOf = (ledger: Ledger["Service"], binding: Binding) =>
  membership(checked(ledger, binding)).pipe(
    Effect.map((members) =>
      Membership.of({ ...members, submit: (signed) => members.submit(signed, binding.sender) }),
    ),
  );

/**
 * Submits a signed change for the computer behind a verified connection. A signed change is taken only from a computer
 * that is still in the project: that check and the append are one Ledger transaction, on every retry too. It fails with
 * `access` for a refusal and `storage` for a Ledger that did not answer. A change that is already kept answers its first
 * revision, whoever asks, and adds nothing.
 */
export const submitSigned = (
  ledger: Ledger["Service"],
  binding: Binding,
  signed: Signed.Signed,
): Effect.Effect<Revision, ConnectionFailed> =>
  membershipOf(ledger, binding).pipe(
    Effect.flatMap((members) => members.submit(signed)),
    Effect.mapError((cause) => (cause._tag === "ChangeRefused" ? access : storage)(cause)),
  );
