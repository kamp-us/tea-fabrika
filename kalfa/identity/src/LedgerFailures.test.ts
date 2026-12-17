// LG4, a failed Ledger: each failure of each call comes out, through the port and through Membership, as IdentityUnavailable holding the very failure the
// Ledger gave; a row that is no kept change, or one the project refuses, is BadRow. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Context, Effect, Exit, Layer, Schema, Stream } from "effect";

import { createdSigned, sceneTexture, submittedFor } from "./History.test-support.ts";
import { Revision } from "./Ids.ts";
import { Kept } from "./Kept.ts";
import { SEED } from "./Keys.test-support.ts";
import { CALLS, failingRemote, failures, rawAppend } from "./Ledger.test-support.ts";
import { unavailability } from "./Log.test-support.ts";
import { Membership } from "./Membership.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import { MembershipLog } from "./MembershipLog.ts";

/** A log over a stand-in of a new memory ledger with no admission, and the ledger itself. */
const logOver = (wrap: (inner: RemoteLedger["Service"]) => RemoteLedger["Service"]) =>
  Effect.gen(function* () {
    const ledger = yield* Layer.build(MemoryLedger.layer());
    const remote = Context.get(ledger, RemoteLedger);
    const log = yield* Layer.build(
      MembershipLedger.layer.pipe(Layer.provide(Layer.succeed(RemoteLedger, wrap(remote)))),
    );

    return { remote, log: Context.get(log, MembershipLog) };
  });

// LG4. Plant: every failure wrapped as `BadRow`; a new failure made in place of the Ledger's own; a broken row skipped.
it.effect.prop(
  "LG4 a failed Ledger: on read, append and wait, through the port and through Membership, each failure of each class is IdentityUnavailable whose reason is the very failure and whose cause is that reason, and a row that is no kept change or that the project refuses is BadRow",
  { scene: sceneTexture, text: Schema.String },
  ({ scene, text }) =>
    Effect.gen(function* () {
      const created = new Kept({ signed: createdSigned(submittedFor(scene).ctx), keptAt: 0 });

      for (const failure of failures(text)) {
        for (const call of CALLS) {
          const label = `${failure._tag} on ${call}`;
          const { log } = yield* logOver((inner) => failingRemote(inner, call, failure));
          const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));
          const port =
            call === "read"
              ? yield* Effect.exit(log.read(Revision.make(0)))
              : call === "append"
                ? yield* Effect.exit(log.append(created, Revision.make(0)))
                : yield* Effect.exit(log.wait(Revision.make(0)));
          const through =
            call === "read"
              ? yield* Effect.exit(membership.view)
              : call === "append"
                ? yield* Effect.exit(membership.submit(created.signed))
                : yield* Effect.exit(Stream.runCollect(membership.changes));

          const exits: ReadonlyArray<readonly [string, Exit.Exit<unknown, unknown>]> = [
            ["the port", port],
            ["Membership", through],
          ];

          for (const [where, exit] of exits) {
            const found = unavailability(exit);

            expect(found?.reason, `${label}, through ${where}: the very failure`).toBe(failure);
            expect(found?.cause, `${label}, through ${where}: its cause is the reason`).toBe(
              failure,
            );
          }
        }
      }

      // (b): a ledger with no admission holds the created, then a broken row: a body that is no kept change, or the created again, which the project
      // refuses.
      const broken = [
        { name: "no-kept-change", body: { kept: text } },
        { name: "refused", body: undefined },
      ];

      for (const row of broken) {
        const { remote, log } = yield* logOver((inner) => inner);
        const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));

        yield* rawAppend(remote, created);
        yield* rawAppend(remote, new Kept({ signed: created.signed, keptAt: 1 }), {
          id: `broken:${row.name}`,
          ...(row.body === undefined ? {} : { body: row.body }),
        });

        const viewed = yield* Effect.exit(membership.view);

        expect(Exit.isFailure(viewed), `${row.name}: the view fails`).toBe(true);
        expect(unavailability(viewed)?.reason._tag, `${row.name}: BadRow`).toBe("BadRow");
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 50, seed: SEED }, timeout: 120_000 },
);
