// E1, Identity's sign-in inside the Ledger object's class (ticket 2091): the class's gateway, as the class builds it, on Transport's stand-in Durable Object
// over the Ledger's stand-in storage, with Identity's admission and `MembershipLedger.signIn`. The membership log is written into the object's own Ledger,
// and a client signs in with a valid proof of each class of key, then appends. The Ledger's connection helpers are test support, reached by path: an
// allowed edge of the layer rules names it, and this package's vitest.config.ts aliases `cloudflare:workers` as the Ledger's does. It runs in Node on
// every pull request.
import { expect, it } from "@effect/vitest";
import { EntryId, Revision } from "@kalfa/ledger";
import { Effect, Exit, Option, Stream } from "effect";

import { connected, signedInWith } from "../../ledger/src/cloudflare/Connections.test-support.ts";
import { standInScoped } from "../../ledger/src/cloudflare/Storage.test-support.ts";
import { finalFixture, kept, N, sceneTexture } from "./History.test-support.ts";
import { SEED } from "./Keys.test-support.ts";
import { rawAppend } from "./Ledger.test-support.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import { CLASSES, expectedFor, validProof } from "./SignIn.test-support.ts";

/** The stream a signed-in client appends to. */
const STREAM = "e1/s";

// E1. Plant: let `hands` in (decisions 1878 and 1882 broken: a hands key is let in and its append is kept).
it.live.prop(
  "E1 on the Ledger object's class with Identity's signIn, a valid proof of each class of key of the fixture: a live key of a client kind is answered SignedIn with its sender and its append is kept; a hands key, a key that is out and an unknown key are answered Refused, and nothing they send is kept",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const fixture = finalFixture(scene);
        const { ctx } = fixture;
        const standIn = yield* standInScoped();
        const { object, remote } = yield* connected(standIn, MembershipLedger.signIn, {
          admissions: { list: [MembershipLedger.Admission], layer: MembershipLedger.admission },
        });

        for (const signed of fixture.signed) {
          yield* Effect.orDie(rawAppend(remote, kept(signed)));
        }

        // Every connection gets an otherwise admissible write, so only the handshake separates them.
        const author = expectedFor(ctx, fixture.model, N.W, true);
        if (author._ !== "sender") return expect.fail("a live window");
        const metadata = { identity: { _tag: "stamped", senders: [author.sender] } };
        const seen = new Set<string>();

        for (const n of new Set([...CLASSES.q1, ...CLASSES.q2, N.H, N.W])) {
          const pair = ctx.world(n);
          const model = expectedFor(ctx, fixture.model, n, true);
          const letIn = model._ === "sender" && model.sender._tag !== "hands";
          const id = `k-${n}`;
          const hello = yield* signedInWith(object, MembershipLedger.signIn, (challenge) =>
            validProof(pair, ctx.project, challenge),
          );

          expect(hello.answer, `key ${n}: the answer`).toEqual(
            letIn ? { _tag: "SignedIn", sender: model.sender } : { _tag: "Refused" },
          );
          seen.add(model._ === "sender" ? model.sender._tag : model._);

          // Each client tries to append, let in or not: a refused one's frames reach nothing.
          const appended = yield* Effect.exit(
            Effect.flatMap(hello.open, (ledger) =>
              ledger.append(STREAM, EntryId.make(id), {
                type: "T",
                body: {},
                metadata,
              }),
            ).pipe(Effect.timeoutOption("2 seconds")),
          );
          const ids = (yield* Effect.orDie(
            Stream.runCollect(remote.read(STREAM, Revision.make(0))),
          )).map((entry) => entry.id);

          expect(
            ids.includes(EntryId.make(id)),
            `key ${n}: its append is kept exactly when it was let in`,
          ).toBe(letIn);

          if (letIn) {
            expect(
              Exit.isSuccess(appended) && Option.isSome(appended.value),
              `key ${n}: its append answers`,
            ).toBe(true);
          }
        }

        expect(
          seen.has("window") && seen.has("hands"),
          "a window key and a hands key were both tried",
        ).toBe(true);
      }),
    ),
  { arbitrary: { runs: 15, seed: SEED }, timeout: 120_000 },
);
