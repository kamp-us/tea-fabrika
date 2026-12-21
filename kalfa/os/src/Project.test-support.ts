import type { HumanId } from "@kalfa/identity";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Secrets, Signer } from "@kalfa/secrets";
import * as Slots from "@kalfa/secrets/ledger";
import * as Store from "@kalfa/secrets/memory";
import { Effect, Layer } from "effect";
import { generate } from "selfsigned";

import { projectHost } from "./Gateway.ts";
import { keys, personal, permission } from "./Preparation.ts";
import { id, lab } from "./Send.test-support.ts";

export const laptop = Effect.fnUntraced(function* (owner: HumanId) {
  const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
  const contents = yield* Store.Contents.pipe(Effect.provide(Store.layer()));
  const secrets = yield* Secrets.Secrets.pipe(
    Effect.provide(
      keys(Store.store).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(Store.Contents, contents),
            Signer.layer,
            Slots.layer.pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger))),
          ),
        ),
      ),
    ),
  );
  const issuer = id();
  const restart = (who = owner, store = secrets) =>
    personal(ledger, issuer).pipe(
      Effect.provideService(Secrets.Secrets, store),
      Effect.provide(permission(who)),
    );
  return { ledger, contents, secrets, restart, home: yield* restart() };
});

export const room = Effect.fnUntraced(function* (draw: Parameters<typeof lab>[0]) {
  const f = yield* lab(draw);
  const host = yield* projectHost(
    f.ledger,
    { project: f.project, place: f.computer },
    f.root,
    f.programs,
  );
  const a = yield* laptop(f.member);
  const b = yield* laptop(f.owner);
  const prepared = yield* a.home.prepare(f.project, f.member, f.other);
  const second = yield* b.home.prepare(f.project, f.owner, f.device);
  return { f, host, a, b, prepared, second };
});
export const authority = (ca = true, expired = false) =>
  Effect.promise(
    async () =>
      (
        await generate([{ name: "commonName", value: "test" }], {
          algorithm: "sha256",
          keyType: "ec",
          extensions: [
            { name: "basicConstraints", cA: ca, critical: true },
            { name: "keyUsage", keyCertSign: ca, digitalSignature: true },
          ],
          ...(expired ? { notBeforeDate: new Date(0), notAfterDate: new Date(100000) } : {}),
        })
      ).cert,
  );
