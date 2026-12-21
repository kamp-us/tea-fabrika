import { execFile } from "node:child_process";
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";

import { name, ports, read } from "./FileStore.test-support.ts";
import * as FileStore from "./FileStore.ts";
import { Files } from "./internal/file/disk.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import { marker, outcome, reading, SEED } from "./Secrets.test-support.ts";
import * as Signature from "./Signature.ts";
import { realKey } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";
import * as StoreTest from "./StoreTest.ts";

const scratch = Effect.acquireRelease(
  Effect.promise(async () => mkdtemp(join(await realpath(tmpdir()), "t2103-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
);

it.effect.prop(
  "F10 local owner-only creation, no replacement on generate, atomic rotation and refusal of extra access",
  { text: marker },
  ({ text }) =>
    Effect.gen(function* () {
      const home = yield* scratch;
      const layer = () =>
        Layer.merge(FileStore.layer({ home, settings: { routes: [] } }), Signer.layer);
      const directory = join(home, "keys");
      const path = join(directory, yield* FileStore.filename(name));
      const { generate, rotate, current, sign } = ports();
      const make = generate(name, name, Signature.ed25519);
      const fresh = current(name, name, Signature.ed25519);
      expect(outcome(yield* read().pipe(Effect.provide(layer())))).toBe("missing absent");
      const results = yield* Effect.all([make, make], { concurrency: 2 }).pipe(
        Effect.provide(layer()),
      );
      expect(results.map((x) => x._tag).sort()).toEqual(["Found", "Taken"]);
      const first = yield* fresh.pipe(Effect.provide(layer()));
      expect(first._tag).toBe("Found");
      const second = yield* rotate(name, name, Signature.ed25519).pipe(Effect.provide(layer()));
      expect(second._tag).toBe("Found");
      expect(second).not.toEqual(first);
      expect(yield* fresh.pipe(Effect.provide(layer()))).toEqual(second);
      expect(outcome(yield* read().pipe(Effect.provide(layer())))).toBe("missing kind");
      const bytes = new TextEncoder().encode(text);
      const signed = yield* sign(name, name, Signature.ed25519, bytes).pipe(
        Effect.provide(layer()),
      );
      if (second._tag !== "Found" || signed._tag !== "Found")
        return expect.unreachable("could not sign");
      expect(
        yield* Signer.Signer.use((s) => s.verify(second.value, signed.value.signature, bytes)).pipe(
          Effect.provide(Signer.layer),
        ),
      ).toBe(true);
      const denied = read().pipe(Effect.provide(layer()), Effect.flip);
      const other = join(directory, "other");
      yield* Effect.promise(() => link(path, other));
      expect((yield* denied).hint).toBeDefined();
      yield* Effect.promise(() => unlink(other));
      const install = Effect.fnUntraced(function* (value: string) {
        if (process.platform === "win32") {
          // Install a private replacement from the start with the same protected DACL as a staged key.
          const { disk } = yield* Files.pipe(Effect.provide(layer()));
          yield* Effect.acquireUseRelease(
            disk.open(other, true),
            (file) => {
              if (!file) return expect.unreachable("expected a new private file");
              return file.write(Redacted.make(value));
            },
            (file) => (file ? file.close : Effect.void),
          );
        } else {
          yield* Effect.promise(() => writeFile(other, value, { flag: "wx", mode: 0o600 }));
        }
        yield* Effect.promise(() => rename(other, path));
      });
      yield* install("");
      const competing = yield* Effect.all([make, make], { concurrency: 2 }).pipe(
        Effect.provide(layer()),
      );
      expect(competing.map((answer) => answer._tag).sort()).toEqual(["Found", "Taken"]);
      if (process.platform !== "win32") {
        for (const [target, mode] of [
          [path, 0o600],
          [directory, 0o700],
        ] as const) {
          expect((yield* Effect.promise(() => lstat(target))).mode & 0o777).toBe(mode);
          for (const extra of [0o040, 0o004]) {
            yield* Effect.promise(() => chmod(target, mode | extra));
            expect((yield* denied).hint).toBeDefined();
            yield* Effect.promise(() => chmod(target, mode));
          }
        }
      }
      const versions = new Set<string>();
      const runs = process.platform === "linux" ? 30 : 3;
      for (let i = 0; i < runs; i++) {
        yield* install(text);
        const held = reading(yield* read().pipe(Effect.provide(layer())), text);
        expect(held?.exact).toBe(true);
        if (held) versions.add(held.version);
      }
      expect(versions.size).toBe(runs);
      if (process.platform === "win32") {
        // A plain sibling inherits its DACL. It has no protected owner-only descriptor.
        yield* Effect.promise(() => writeFile(other, text, { flag: "wx" }));
        yield* Effect.promise(() => rename(other, path));
        expect((yield* denied).hint).toBeDefined();
        return;
      }

      yield* Effect.promise(() => rename(path, other));
      yield* Effect.promise(() => symlink(other, path));
      expect((yield* denied).hint).toBeDefined();
      yield* Effect.promise(() => unlink(path));
      yield* Effect.promise(() => rename(other, path));
      const moved = join(home, "moved");
      yield* Effect.promise(() => rename(directory, moved));
      yield* Effect.promise(() => symlink(moved, directory));
      expect((yield* denied).hint).toBeDefined();
      const linked = FileStore.layer({ home, settings: { routes: [], dir: "keys/" } });
      expect(
        (yield* read().pipe(Effect.provide(Layer.merge(linked, Signer.layer)), Effect.flip)).hint,
      ).toBeDefined();
      yield* Effect.promise(() => unlink(directory));
      yield* Effect.promise(() => rename(moved, directory));
      if (process.platform === "darwin") {
        for (const target of [path, directory]) {
          yield* Effect.promise(() =>
            promisify(execFile)("/bin/chmod", ["+a", "everyone allow read", target], { env: {} }),
          );
          expect((yield* denied).hint).toBeDefined();
          yield* Effect.promise(() =>
            promisify(execFile)("/bin/chmod", ["-a", "everyone allow read", target], { env: {} }),
          );
          expect(reading(yield* read().pipe(Effect.provide(layer())), text)?.exact).toBe(true);
        }
        const parent = yield* scratch;
        const fresh = FileStore.layer({ home: parent, settings: { routes: [] } });
        yield* Effect.promise(() =>
          promisify(execFile)(
            "/bin/chmod",
            ["+a", "everyone allow read,file_inherit,directory_inherit", parent],
            { env: {} },
          ),
        );
        expect(
          (yield* make.pipe(Effect.provide(Layer.merge(fresh, Signer.layer)), Effect.flip)).hint,
        ).toBeDefined();
        expect(
          yield* Effect.promise(() =>
            lstat(join(parent, "keys")).then(
              () => true,
              (error: NodeJS.ErrnoException) => {
                if (error.code === "ENOENT") return false;
                throw error;
              },
            ),
          ),
        ).toBe(false);
      }
    }),
  { arbitrary: { runs: 2, seed: SEED }, timeout: 180_000 },
);

// A small real sample of the same shared laws as the in-memory disk. A put always installs a fresh inode.
if (process.platform === "linux") {
  const empty = Layer.unwrap(
    Effect.map(scratch, (home) =>
      Layer.merge(FileStore.layer({ home, settings: { routes: [] } }), Signer.layer),
    ),
  );
  const at = Effect.fnUntraced(function* (item: typeof name) {
    const { directory } = yield* Files;
    return join(directory, yield* FileStore.filename(item));
  });
  const put = Effect.fnUntraced(function* (item: typeof name, text: string) {
    const path = yield* at(item);
    const { directory } = yield* Files;
    yield* Effect.promise(async () => {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const next = path + ".put";
      await writeFile(next, text, { flag: "wx", mode: 0o600 });
      await rename(next, path);
    });
  });
  const real = {
    store: FileStore.store,
    empty,
    put,
    putText: put,
    remove: (item: typeof name) =>
      at(item).pipe(Effect.flatMap((path) => Effect.promise(() => rm(path, { force: true })))),
    putKey: (item: typeof name, algorithm: Signature.Algorithm, seed: string) =>
      put(item, realKey(algorithm, seed.endsWith("-1") ? 1 : 0).pkcs8),
    verify: (key: typeof PublicKeys.PublicKey.Type, signature: Uint8Array, bytes: Uint8Array) =>
      Signer.Signer.use((signer) => signer.verify(key, signature, bytes)),
    items: ["one", "two", "path/client"],
    versions: "each item" as const,
  };
  const sample = { runs: 1, timeout: 300_000 };
  StoreTest.suite("local files", real, sample);
  StoreTest.signsSuite("local files", real, sample);
  StoreTest.generatesSuite("local files", real, sample);
}
