/** Gives the project computer its start file and settings, and reads them back when it opens. */
import { join } from "node:path";

import { RepositoryPath } from "@kalfa/codehost";
import { Setting, SettingGroup } from "@kalfa/config";
import type { ProjectId } from "@kalfa/identity";
import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { Config, Effect, Equal, FileSystem, Layer, Option, Path, Schema, Stream } from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { read } from "./MiniHome.ts";
import { ProjectRefused } from "./Project.ts";
import { files, lines } from "./ProjectLines.ts";

const refuse = (reason: string) => () => new ProjectRefused({ reason });
const stream = "os/setup";
const Hash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
/** The last write of a setup. Files that differ from the newest one belong to a setup that did not finish. */
const Setup = Schema.Struct({
  repository: RepositoryPath.RepositoryPath,
  start: Hash,
  settings: Hash,
});

/** Where a project's own copies are, for the services its programs need. */
export interface ProjectPlace extends Saved {
  readonly project: ProjectId;
  /** The project computer's own name in the project. */
  readonly computer: typeof Process.Place.Type;
}
interface Saved {
  readonly repository: RepositoryPath.RepositoryPath;
  /** The folder whose `.kalfa/kalfa.toml` is the project's. */
  readonly settings: string;
  /** The project's bare Git repository. */
  readonly git: string;
}

/** What a person reads of a settings problem: the place and the fault, without how an app's start would close it. */
export const settingsRefused = (error: SettingGroup.SettingsError) => {
  const at = error.place?._tag;
  const line =
    at === "home"
      ? lines.personal
      : at === "environment" || at === "flag"
        ? lines.variable
        : lines.settings;
  return new ProjectRefused({
    reason: line(error.message.slice(0, -error.closing.length).trimEnd()),
  });
};

const access = SettingGroup.make(
  "kalfa",
  Setting.make("access.repository", RepositoryPath.RepositoryPath).pipe(
    Setting.withDescription("The repository this project works on, as OWNER/NAME."),
    Setting.files(["repo"]),
    Setting.fileOnly,
  ),
);
/** Which repository a project's settings name. The project's access table takes this over. */
const repositoryOf = (settings: string) =>
  access.pipe(
    Effect.map(({ repository }) => repository),
    Effect.provide(
      SettingGroup.layer(access, { version: "0.0.0", repo: "/" }).pipe(
        Layer.provide(
          Layer.merge(
            FileSystem.layerNoop({
              readFileString: (path) => Effect.succeed(path.startsWith("/.kalfa/") ? settings : ""),
            }),
            Path.layer,
          ),
        ),
      ),
    ),
    Effect.mapError(settingsRefused),
  );

const placesOf = (folder: string) => {
  const root = join(folder, ".kalfa");
  return {
    root,
    staging: join(root, "staging"),
    start: join(root, files.start),
    settings: join(root, files.settings),
    git: join(root, "repository.git"),
  };
};
const hash = (text: string) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, new TextEncoder().encode(text)));
const newest = (ledger: Ledger["Service"]) =>
  ledger.read(stream, Revision.make(0)).pipe(
    Stream.runLast,
    Effect.map(Option.getOrUndefined),
    Effect.flatMap((row) =>
      row ? Schema.decodeUnknownEffect(Setup)(row.body) : Effect.succeed(undefined),
    ),
  );

/**
 * Copies `start.fab` and `kalfa.toml` from `home` into the project's folder, makes its Git repository, and saves which
 * repository it works on. Nothing is written before both files are read and checked. Run again, it finishes a setup that
 * was cut, or replaces the files.
 */
export const configure = Effect.fn("os.project.configure")(
  function* (home: string, folder: string, ledger: Ledger["Service"]) {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const text = (file: string) =>
      read(join(home, file)).pipe(Effect.mapError(refuse(lines.noFile(file))));
    const start = yield* text(files.start);
    const settings = yield* text(files.settings);
    const repository = yield* repositoryOf(settings);
    const saved = yield* newest(ledger);
    if (saved && saved.repository !== repository)
      return yield* refuse(lines.otherRepository(saved.repository, repository))();
    const to = placesOf(folder);
    yield* fs.makeDirectory(to.root, { recursive: true, mode: 0o700 });
    yield* fs.remove(to.staging, { recursive: true, force: true });
    yield* fs.makeDirectory(to.staging, { mode: 0o700 });
    if (!(yield* fs.exists(to.git))) {
      const made = join(to.staging, "repository.git");
      // No setting or template of the person's own Git reaches the project's repository.
      const command = ChildProcess.make("git", ["init", "--quiet", "--bare", "--template=", made], {
        env: {
          PATH: yield* Config.String("PATH"),
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
        },
        stdout: "ignore",
        stderr: "ignore",
      });
      const code = yield* spawner.exitCode(command).pipe(Effect.mapError(refuse(lines.noGit)));
      if (code !== 0) return yield* refuse(lines.noGit)();
      yield* fs.rename(made, to.git);
    }
    for (const [name, contents] of [
      ["start", start],
      ["settings", settings],
    ] as const) {
      const made = join(to.staging, name);
      yield* fs.writeFileString(made, contents, { mode: 0o600, flag: "wx" });
      yield* fs.rename(made, to[name]);
    }
    const next = { repository, start: yield* hash(start), settings: yield* hash(settings) };
    if (!saved || !Equal.equals(saved, next))
      yield* ledger.append(stream, EntryId.make(SecureRandom.uuidV4Unsafe()), {
        type: "setup",
        body: next,
      });
    yield* fs.remove(to.staging, { recursive: true });
    return repository;
  },
  Effect.provide(Digest.layerWebCrypto),
  Effect.catchIf((error) => !Schema.is(ProjectRefused)(error), refuse(lines.notSaved)),
);

/** The project's finished setup, or none when nobody began one. A setup that was cut is refused. */
export const configured = Effect.fn("os.project.configured")(
  function* (folder: string, ledger: Ledger["Service"]) {
    const fs = yield* FileSystem.FileSystem;
    const at = placesOf(folder);
    const saved = yield* newest(ledger);
    if (!saved && !(yield* fs.exists(at.root))) return undefined;
    if (!saved || !(yield* fs.exists(at.git))) return yield* refuse(lines.unfinished)();
    const source = yield* read(at.start);
    const settings = yield* read(at.settings);
    if (saved.start !== (yield* hash(source)) || saved.settings !== (yield* hash(settings)))
      return yield* refuse(lines.unfinished)();
    const place: Saved = { repository: saved.repository, settings: folder, git: at.git };
    return { source, place };
  },
  Effect.provide(Digest.layerWebCrypto),
  Effect.mapError(refuse(lines.unfinished)),
);
