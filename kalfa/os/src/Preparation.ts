import {
  Change,
  Device,
  DeviceUnavailable,
  HumanId,
  KeyId,
  ProjectId,
  Signed,
  type Signer,
} from "@kalfa/identity";
import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Model, Permission, Relation, RelationshipStore } from "@kalfa/permissions";
import * as Permissions from "@kalfa/permissions/memory";
import { Process } from "@kalfa/program";
import {
  Secrets,
  SecretsSettings,
  Signature,
  SigningKey,
  type Store,
  Version,
} from "@kalfa/secrets";
import { Effect, Layer, Schema, Semaphore, Stream } from "effect";

import { access, storage, strict } from "./ProjectFile.ts";

const model = Model.make("computer")
  .type("human", {})
  .type("secret", {
    relations: { owner: Relation.one(["human"]) },
    permissions: { generate: (r) => r.union("owner"), sign: (r) => r.union("owner") },
  });
class Generate extends Permission<Generate>()("@kalfa/os/Generate", {
  model,
  on: "secret",
  permission: "generate",
}) {}
class Sign extends Permission<Sign>()("@kalfa/os/Sign", {
  model,
  on: "secret",
  permission: "sign",
}) {}
const options = {
  place: "memory",
  sign: Sign,
  rotate: Generate,
  algorithm: Signature.ed25519,
} as const;
const key = SigningKey.make("os/computer", options);
const setup = {
  "os/device": SigningKey.make("os/device", options),
  "os/command": SigningKey.make("os/command", options),
  "os/invite": SigningKey.make("os/invite", options),
};
type Slot = typeof key | (typeof setup)[keyof typeof setup];
// Only the owner recorded on the personal computer can use this slot.
export const permission = (owner: HumanId, slot: Slot = key) =>
  Permissions.layer(model, [{ object: slot.object, relation: "owner", subject: `human:${owner}` }]);
export const keys = <S extends Store.Any>(store: S, slot: Slot = key) => {
  const routes = Schema.decodeSync(SecretsSettings.Routes)({
    [slot.name]: { store: store.id, item: slot.name },
  });
  return Secrets.layer({
    stores: [store],
    declared: [slot],
    settings: store.id === "file" ? { routes: [], privateRoutes: routes } : { routes },
  });
};
const Identity = Schema.Struct({
  project: ProjectId,
  human: HumanId,
  issuer: Process.Id,
  author: KeyId,
});
export const Prepared = Schema.Struct({
  ...Identity.fields,
  key: KeyId,
  version: Version,
  grant: Schema.NonEmptyString,
});
export type Prepared = typeof Prepared.Type;
const slot = "os/preparation";
const publicId = (spki: Uint8Array) =>
  Effect.tryPromise({
    try: async () => {
      const imported = await crypto.subtle.importKey(
        "spki",
        Uint8Array.from(spki),
        "Ed25519",
        true,
        ["verify"],
      );
      return KeyId.make(
        "ed25519:" +
          Buffer.from(await crypto.subtle.exportKey("raw", imported)).toString("base64url"),
      );
    },
    catch: storage,
  });

export const grantOf = Effect.fnUntraced(function* (p: Prepared) {
  const grant = yield* Schema.decodeUnknownEffect(
    Signed.Json,
    strict,
  )(p.grant).pipe(Effect.mapError(access));
  if (
    grant.key !== p.author ||
    Schema.encodeSync(Signed.Json)(grant) !== p.grant ||
    grant.body !==
      Change.text(Change.Granted.make({ project: p.project, key: p.key, kind: "computer" }))
  )
    return yield* access();
  return grant;
});

export const personal = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  issuer: typeof Process.Id.Type,
) {
  const context = yield* Effect.context<Secrets.Secrets | RelationshipStore>();
  const permit = yield* Semaphore.make(1);
  const rows = Stream.runCollect(ledger.read(slot, Revision.make(0))).pipe(
    Effect.mapError(storage),
  );
  const saved = Effect.gen(function* () {
    const history = yield* rows;
    if (history.length !== 2) return yield* access();
    const data = yield* Schema.decodeUnknownEffect(
      Prepared,
      strict,
    )(history[1]?.body).pipe(Effect.mapError(storage));
    if (data.issuer !== issuer) return yield* access();
    yield* grantOf(data);
    return data;
  });
  const check = Effect.fnUntraced(function* (p: Prepared) {
    const current = yield* key.publicKey.pipe(
      Effect.provideContext(context),
      Effect.mapError(access),
    );
    if (current.version !== p.version || (yield* publicId(current.spki)) !== p.key)
      return yield* access();
  });
  const signer = Effect.fnUntraced(function* (p: Prepared) {
    yield* check(p);
    return {
      key: p.key,
      sign: Effect.fnUntraced(function* (bytes: Uint8Array) {
        const signed = yield* key
          .sign(bytes)
          .pipe(
            Sign.guard(`human:${p.human}`, key.object),
            Effect.provideContext(context),
            Effect.mapError(access),
          );
        if (signed.version !== p.version) return yield* access();
        return signed.signature;
      }),
    };
  });
  const prepare = Effect.fnUntraced(function* <E, R>(
    project: ProjectId,
    human: HumanId,
    author: Signer<E, R>,
  ) {
    const intent = { project, human, issuer, author: author.key };
    const existing = yield* rows;
    const first = existing[0];
    if (first) {
      const prior = yield* Schema.decodeUnknownEffect(
        Identity,
        strict,
      )(first.body).pipe(Effect.mapError(storage));
      if (
        prior.human !== human ||
        prior.author !== author.key ||
        prior.project !== project ||
        prior.issuer !== issuer
      )
        return yield* access();
      if (existing.length > 1) {
        const data = yield* saved;
        yield* check(data);
        return data;
      }
    } else
      yield* ledger
        .append(
          slot,
          EntryId.make("intent"),
          { type: "intent", body: intent },
          { expectedRevision: Revision.make(0) },
        )
        .pipe(Effect.mapError(storage));
    const current = yield* ensure(key, human, true).pipe(Effect.provideContext(context));
    const id = yield* publicId(current.spki);
    const grant = yield* Signed.make(
      Change.Granted.make({ project, key: id, kind: "computer" }),
      author,
    ).pipe(Effect.mapError(access));
    const data = {
      ...intent,
      key: id,
      version: current.version,
      grant: Schema.encodeSync(Signed.Json)(grant),
    };
    yield* grantOf(data);
    yield* check(data);
    yield* ledger
      .append(
        slot,
        EntryId.make("grant"),
        { type: "grant", body: data },
        { expectedRevision: Revision.make(1) },
      )
      .pipe(Effect.mapError(storage));
    return data;
  }, permit.withPermit);
  return { saved, prepare, signer, ledger };
});
export type Personal = Effect.Success<ReturnType<typeof personal>>;

const ensure = (slot: Slot, human: HumanId, create: boolean) =>
  slot.publicKey.pipe(
    Effect.catchTag(
      "SecretMissing",
      Effect.fnUntraced(function* (error) {
        if (!create || error.reason !== "absent" || (yield* slot.publicKeys).length > 0)
          return yield* error;
        return yield* slot.generate.pipe(
          Generate.guard(`human:${human}`, slot.object),
          Effect.catchTag("NameTaken", () => slot.publicKey),
        );
      }),
    ),

    Effect.mapError(access),
  );

export const setupKey = (
  name: "os/device" | "os/invite" | "os/command",
  human: HumanId,
  create: boolean,
) => {
  const slot = setup[name];
  const signer = Effect.gen(function* () {
    const context = yield* Effect.context<Secrets.Secrets | RelationshipStore>();
    const current = yield* ensure(slot, human, create);
    return Device.of({
      key: yield* publicId(current.spki),
      sign: Effect.fnUntraced(function* (bytes) {
        const answer = yield* slot.sign(bytes).pipe(
          Sign.guard(`human:${human}`, slot.object),
          Effect.provideContext(context),
          Effect.mapError(() => new DeviceUnavailable({ reason: "failed" })),
        );
        if (answer.version !== current.version)
          return yield* new DeviceUnavailable({ reason: "failed" });
        return answer.signature;
      }),
    });
  });
  return {
    signer,
    services: <S extends Store.Any>(store: S) =>
      Layer.merge(keys(store, slot), permission(human, slot)),
  };
};
