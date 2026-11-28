// The sweep on real git and the real file system (W8). A stand-in cannot do this job: the point is what Node's `lstat` and directory listing really answer
// for a symlink and a file, that `utimes` and mtime agree, and what real git prints for `--absolute-git-dir` through a gitfile. Real folders and real git run in
// temp folders, so this file runs only in CI's full run and in a cloud box, never on the laptop (the host's test config refuses it by name).
// Plant (W8): list `options.path` in place of the printed git directory, so the gitfile case removes nothing; use `stat` in place of `lstat`, so `kalfa-fetch-link`, a link to an old
// folder outside, is followed and its target removed; read `birthtime` in place of `mtime`, so on Linux, where `birthtime` is often none, the old folder is kept.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import * as FileSystem from "effect/FileSystem";
import * as Credentials from "./Credentials.ts";
import { bareRepository, openRepository } from "./ProcessSeed.test-support.ts";
import * as Ref from "./Ref.ts";
import * as Remote from "./Remote.ts";
import { settings } from "./RepositoryTest.ts";

const DAY = 24 * 60 * 60 * 1000;

// What the git directory holds before a layer opens: two old folders (one a leftover), a young leftover, an old file with the prefix, and a link with the
// prefix to an old folder outside the git directory.
const LEFTOVER = "kalfa-fetch-old";

const KEPT = ["kalfa-fetch-new", "old-kept", "kalfa-fetch-file", "kalfa-fetch-link"] as const;

const plant = (fs: FileSystem.FileSystem, bare: string, outside: string) =>
  Effect.gen(function* () {
    const old = new Date(Date.now() - 2 * DAY);

    for (const name of [LEFTOVER, "old-kept", "kalfa-fetch-new"]) {
      yield* fs.makeDirectory(`${bare}/${name}`, { recursive: true });
      // A file inside, so the removal has to be recursive.
      yield* fs.writeFileString(`${bare}/${name}/inner`, "x");
    }

    yield* fs.writeFileString(`${bare}/kalfa-fetch-file`, "x");
    yield* fs.makeDirectory(`${outside}/old-target`, { recursive: true });

    if (!(yield* fs.exists(`${bare}/kalfa-fetch-link`))) {
      yield* fs.symlink(`${outside}/old-target`, `${bare}/kalfa-fetch-link`);
    }

    // The mtimes are set last, since writing into a folder moves its mtime.
    for (const path of [
      `${bare}/${LEFTOVER}`,
      `${bare}/old-kept`,
      `${bare}/kalfa-fetch-file`,
      `${outside}/old-target`,
    ]) {
      yield* fs.utimes(path, old, old);
    }
  });

const present = (fs: FileSystem.FileSystem, paths: ReadonlyArray<string>) =>
  Effect.forEach(paths, (path) => fs.exists(path), { concurrency: 1 });

it.live(
  "W8 scenario: on real git and the real file system, a layer that opens removes only the old kalfa-fetch- folder, through the git directory itself and through a gitfile that points at it, and a fetch after the open still answers",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const bare = yield* bareRepository;
      const other = yield* bareRepository;
      const outside = yield* fs.makeTempDirectoryScoped();
      const holder = yield* fs.makeTempDirectoryScoped();
      const config = settings({ stale: "1 day" });

      yield* plant(fs, bare, outside);
      const first = yield* openRepository(bare, config);

      expect(yield* fs.exists(`${bare}/${LEFTOVER}`), "the old folder is gone").toBe(false);
      expect(
        yield* present(
          fs,
          KEPT.map((name) => `${bare}/${name}`),
        ),
        "the young folder, the other name, the file and the link stay",
      ).toEqual(KEPT.map(() => true));
      expect(yield* fs.exists(`${outside}/old-target`), "the folder a link points at stays").toBe(true);

      // The same through a gitfile: the layer is asked to open a file, and the sweep reads the folder git resolved it to.
      yield* fs.writeFileString(`${holder}/.git`, `gitdir: ${bare}\n`);
      yield* plant(fs, bare, outside);
      expect(yield* fs.exists(`${bare}/${LEFTOVER}`), "the old folder is back").toBe(true);
      yield* openRepository(`${holder}/.git`, config);

      expect(yield* fs.exists(`${bare}/${LEFTOVER}`), "through a gitfile, the old folder is gone").toBe(false);
      expect(
        yield* present(
          fs,
          KEPT.map((name) => `${bare}/${name}`),
        ),
        "through a gitfile, the rest stay",
      ).toEqual(KEPT.map(() => true));
      expect(yield* fs.exists(`${outside}/old-target`), "through a gitfile, the folder a link points at stays").toBe(
        true,
      );

      const answered = yield* first
        .fetch({
          remote: Remote.url(Schema.decodeUnknownSync(Remote.Url)(other)),
          under: Schema.decodeUnknownSync(Ref.RefName)("refs/heads/main"),
        })
        .pipe(Effect.provide(Credentials.none));

      expect(answered, "a fetch after the open answers, from a remote that holds no ref").toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.orDie),
);
