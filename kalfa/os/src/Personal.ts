import { lstat, mkdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

import type { HumanId, ProjectId, Signer } from "@kalfa/identity";
import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process } from "@kalfa/program";
import { Signer as Signing } from "@kalfa/secrets";
import * as File from "@kalfa/secrets/file";
import * as Slots from "@kalfa/secrets/ledger";
import { Effect, Layer, Option, Schema, Stream } from "effect";

import { acquire, Computer, owner } from "./Computer.ts";
import { keys, permission, personal } from "./Preparation.ts";
import { access, storage, strict } from "./ProjectFile.ts";

export const directory = (path: string) =>
  Effect.tryPromise({
    try: async () => {
      if (!isAbsolute(path)) throw new Error("absolute home required");
      await mkdir(path, { recursive: true, mode: 0o700 });
      const stat = await lstat(path);
      if (
        !stat.isDirectory() ||
        stat.uid !== process.geteuid?.() ||
        (stat.mode & 0o077) !== 0 ||
        (await realpath(path)) !== path
      )
        throw new Error("private home required");
      return path;
    },
    catch: storage,
  });
export const localHome = () => join(homedir(), ".kalfa", "personal");
export const openPersonal = Effect.fnUntraced(function* (
  home: string,
  intended?: typeof Computer.cases.personal.Type,
) {
  const folder = yield* directory(home);
  const db = yield* acquire(join(folder, "history.db")).pipe(Effect.mapError(storage));
  const ledger = yield* Ledger.pipe(
    Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(db))),
    Effect.mapError(storage),
  );
  const first = yield* Stream.runHead(ledger.read("computer", Revision.make(0))).pipe(
    Effect.mapError(storage),
  );
  if (Option.isNone(first) && !intended) return yield* access();
  const computer =
    intended ??
    (yield* Schema.decodeUnknownEffect(
      Schema.Struct({ computer: Computer.cases.personal, root: Process.Id }),
      strict,
    )(Option.getOrUndefined(first)?.body).pipe(Effect.mapError(access))).computer;
  const issuer = yield* owner(ledger, computer).pipe(Effect.mapError(storage));
  return yield* attachPersonal(ledger, issuer, computer, folder);
});
export const attachPersonal = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  issuer: typeof Process.Id.Type,
  computer: typeof Computer.cases.personal.Type,
  folder: string,
) {
  const services = keys(File.store).pipe(
    Layer.provide(
      Layer.mergeAll(
        File.layer({ home: folder, settings: { routes: [] } }),
        Signing.layer,
        Slots.layer.pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger))),
      ),
    ),
  );
  return yield* personal(ledger, issuer).pipe(
    Effect.provide(Layer.merge(services, permission(computer.owner))),
    Effect.mapError(storage),
  );
});

export const prepare = Effect.fnUntraced(function* <E, R>(
  project: ProjectId,
  human: HumanId,
  author: Signer<E, R>,
  home = localHome(),
) {
  const intended = Computer.cases.personal.make({
    project,
    owner: human,
    place: Process.Place.make("personal"),
  });
  const local = yield* openPersonal(home, intended);
  return yield* local.prepare(project, human, author);
}, Effect.scoped);
