import { createHash } from "node:crypto";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Unify, Effect, Layer, Redacted, Result, Schema } from "effect";

import { declare, settings } from "./Fetch.test-support.ts";
import { model, name, pathOf, ports, read } from "./FileStore.test-support.ts";
import * as FileStore from "./FileStore.ts";
import { declareGenerated } from "./Generate.test-support.ts";
import { Files } from "./internal/file/disk.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import {
  acceptedNames,
  marker,
  nameTexture,
  outcome,
  reading,
  refusedNames,
  SEED,
} from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import * as Signature from "./Signature.ts";
import { realKey } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";
import * as StoreTest from "./StoreTest.ts";

const subject = () => {
  const stand = model();
  const put = (item: typeof name, text: string) =>
    Effect.gen(function* () {
      const disk = (yield* Files).disk;
      const path = yield* pathOf(item);
      const handle = yield* disk.open(path, true);
      if (!handle) return expect.unreachable("no handle");
      yield* handle.write(Redacted.make(text));
      yield* handle.close;
    }).pipe(Effect.orDie);
  const remove = (item: typeof name) =>
    Effect.gen(function* () {
      const disk = (yield* Files).disk;
      yield* disk.unlink(yield* pathOf(item));
    }).pipe(Effect.orDie);
  const putText = (item: typeof name, text: string) =>
    Effect.andThen(remove(item), put(item, text));
  return {
    store: FileStore.store,
    empty: Layer.unwrap(Effect.sync(() => model(stand.stand).layer())),
    put: putText,
    putText,
    remove,
    putKey: (item: typeof name, algorithm: Signature.Algorithm, seed: string) =>
      putText(item, stand.stand.text(algorithm, seed, "pkcs8")),
    verify: (key: typeof PublicKeys.PublicKey.Type, signature: Uint8Array, bytes: Uint8Array) =>
      Signer.Signer.use((signer) => signer.verify(key, signature, bytes)),
    items: ["identity/client", "client", "con"],
    versions: "each item" as const,
  };
};

const options = { runs: 35, timeout: 60_000 };
StoreTest.suite("file", subject(), options);
StoreTest.signsSuite("file", subject(), options);
StoreTest.generatesSuite("file", subject(), options);

it.effect.prop(
  "F1 the directory belongs to the config home unless absolute, traversal and a relative home fail closed",
  { texture: nameTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const root = process.platform === "win32" ? "C:\\demo" : "/demo";
      const other = join(root, texture.word);
      for (const home of [root, other]) {
        for (const [dir, expected] of [
          [undefined, join(home, "keys")],
          [texture.word, join(home, texture.word)],
          [other, other],
        ] as const) {
          const service = yield* Files.pipe(
            Effect.provide(
              FileStore.layer({
                home,
                settings: { routes: [], ...(dir === undefined ? {} : { dir }) },
              }),
            ),
          );
          expect(service.directory).toBe(expected);
        }
        for (const bad of [
          { home: texture.word, dir: "keys" },
          { home, dir: "../" + texture.word },
        ]) {
          const resolved = yield* Files.pipe(
            Effect.provide(
              FileStore.layer({ home: bad.home, settings: { routes: [], dir: bad.dir } }),
            ),
          );
          expect(resolved.directory, "invalid before any disk call").toBe("");
          const error = yield* Effect.flip(
            read().pipe(
              Effect.provide(
                Layer.merge(
                  FileStore.layer({ home: bad.home, settings: { routes: [], dir: bad.dir } }),
                  Signer.layer,
                ),
              ),
            ),
          );
          expect(error._tag).toBe("StoreFailed");
          expect(error.hint).toBeDefined();
        }
      }
    }),
  { arbitrary: { runs: 10, seed: SEED } },
);

it.effect.prop(
  "F2 only a matching private route and a loose enough place let the file store start",
  { texture: nameTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const fs = model();
      const key = declareGenerated(texture.word);
      const route = { name: key.name, item: key.name, store: "file" };
      const start = (
        routes: (typeof route)[],
        privateRoutes: (typeof route)[],
        declared: Parameters<typeof Secrets.layer>[0]["declared"] = [key],
        stores: Array<typeof FileStore.store> = [FileStore.store],
      ) =>
        Secrets.Secrets.pipe(
          Effect.provide(
            Secrets.layer({
              stores,
              declared,
              settings: { ...settings(routes), privateRoutes: settings(privateRoutes).routes },
            }).pipe(
              Layer.provide(
                Layer.mergeAll(fs.layer(), MemoryStore.recorder, MemoryStore.publicKeys),
              ),
            ),
          ),
        );
      yield* start([], [route]);
      yield* start([], [route], [declare(key.name)]);
      yield* start([{ ...route, name: "unused/" + key.name, store: "env" }], [route]);
      for (const store of ["file", "keychain"]) {
        expect(yield* Effect.flip(start([{ ...route, store }], [], []))).toMatchObject({
          reason: "scope",
        });
        expect(yield* Effect.flip(start([{ ...route, store }], []))).toMatchObject({
          reason: "scope",
        });
      }
      for (const store of ["file", "memory"]) {
        expect(yield* Effect.flip(start([{ ...route, store }], [route], []))).toMatchObject({
          reason: "duplicate",
        });
      }
      for (const item of [
        "other/" + key.name,
        "../" + key.name,
        ...refusedNames(texture)
          .map((x) => x.text)
          .filter(Boolean),
      ]) {
        expect(yield* Effect.flip(start([], [{ ...route, item }]))).toMatchObject({
          reason: "item",
        });
        expect(Schema.is(FileStore.store.item)(item)).toBe(item === "other/" + key.name);
      }
      expect(yield* Effect.flip(start([], [{ ...route, store: "memory" }], []))).toMatchObject({
        reason: "scope",
      });
      expect(yield* Effect.flip(start([], [route], [key], []))).toMatchObject({ reason: "store" });
      for (const place of ["runtime", "store"] as const) {
        expect(
          yield* Effect.flip(
            start([], [route], [declareGenerated(key.name, Signature.ed25519, place)]),
          ),
        ).toMatchObject({ reason: "place", place: "memory" });
      }
      expect(fs.events).toEqual([]);
    }),
  { arbitrary: { runs: 15, seed: SEED } },
);

it.effect.prop(
  "F3 a bounded leaf per name, exact text and a fresh version on every replacement and recreation",
  { texture: nameTexture, text: marker },
  ({ texture, text }) =>
    Effect.gen(function* () {
      const fs = model();
      const names = new Set([
        ...acceptedNames(texture).map((x) => x.text),
        "a".repeat(64),
        "con",
        "com1",
        "nul",
        "p/q",
        "p-q",
        "q",
      ]);
      const versions = new Set<string>();
      for (const each of names) {
        const item = Name.SecretName.make(each);
        expect(yield* FileStore.filename(item)).toBe(
          createHash("sha256").update(each).digest("hex") + ".key",
        );
        const path = yield* pathOf(item);
        const value = " " + text + "\n";
        for (const remove of [false, false, true]) {
          if (remove) fs.entries.delete(path);
          fs.put(path, value);
          const held = reading(yield* read(item).pipe(Effect.provide(fs.layer())), value);
          expect(held?.exact).toBe(true);
          expect(held?.version).toBeDefined();
          if (held) versions.add(held.version);
        }
      }
      expect(versions.size).toBe(names.size * 3);
    }),
  { arbitrary: { runs: 12, seed: SEED } },
);

it.effect.prop(
  "F5 hand keys sign but cannot be fetched or rotated, generated keys reopen, damaged records are refused intact",
  { text: marker },
  ({ text }) =>
    Effect.gen(function* () {
      const fs = model();
      const path = yield* pathOf(name);
      const { sign, current, rotate, generate } = ports();
      for (const algorithm of Signature.all) {
        const key = realKey(algorithm, 1);
        for (const pem of [key.pkcs8, key.pkcs1]) {
          if (pem === undefined) continue;
          fs.put(path, pem);
          expect(outcome(yield* read().pipe(Effect.provide(fs.layer(true))))).toBe("missing kind");
          expect(
            (yield* sign(name, name, algorithm, new Uint8Array()).pipe(
              Effect.provide(fs.layer(true)),
            ))._tag,
          ).toBe("Found");
          expect(
            yield* rotate(name, name, algorithm).pipe(Effect.provide(fs.layer(true))),
          ).toMatchObject({ reason: "kind" });
          expect(fs.entries.get(path)?.text === pem).toBe(true);
        }
        fs.put(path, "");
        const made = yield* generate(name, name, algorithm).pipe(Effect.provide(fs.layer()));
        expect(made._tag).toBe("Found");
        expect(yield* current(name, name, algorithm).pipe(Effect.provide(fs.layer()))).toEqual(
          made,
        );
        expect(outcome(yield* read().pipe(Effect.provide(fs.layer())))).toBe("missing kind");
        const record = fs.entries.get(path)?.text ?? "";
        const other =
          algorithm === Signature.ed25519 ? Signature.rsaPkcs1v15Sha256 : Signature.ed25519;
        for (const damaged of [
          record.slice(0, -1),
          record.replace('"kalfa"', '"other"'),
          record.replace(algorithm.name, other.name),
          record.replace(/"key":".*"/u, '"key":"' + text + '"'),
          record.replace('{"mark":', '{"extra":1,"mark":'),
        ]) {
          expect(damaged !== record).toBe(true);
          fs.put(path, damaged);
          for (const operation of [
            read(),
            current(name, name, algorithm),
            rotate(name, name, algorithm),
          ]) {
            const result = yield* Unify.unify(operation).pipe(
              Effect.provide(fs.layer()),
              Effect.result,
            );
            expect(Result.isFailure(result) || result.success._tag === "Missing").toBe(true);
          }
          expect(fs.entries.get(path)?.text === damaged).toBe(true);
        }
      }
    }),
  { arbitrary: { runs: 3, seed: SEED } },
);
