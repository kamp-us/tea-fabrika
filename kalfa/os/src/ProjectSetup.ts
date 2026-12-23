/** Gives the project computer its start file and settings, and reads them back when it opens. */
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { RefRuleSettings, RepositoryPath } from "@kalfa/codehost";
import { SettingGroup } from "@kalfa/config";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import type { Settings as GitSettings } from "@kalfa/git/Settings";
import type { ProjectId } from "@kalfa/identity";
import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { Config, Effect, Equal, FileSystem, Option, Schema, Stream } from "effect";
import { Digest, SecureRandom } from "effect/crypto";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  type Access,
  type Approval,
  type ApprovedFile,
  parentOf,
  readAccess,
} from "./AccessFile.ts";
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
  /** The commit an installer read the settings at. A setup without one gave no rights, and is made again. */
  revision: Schema.optionalKey(CommitId),
});

/** Where a project's own copies are, for the services its programs need. */
export interface ProjectPlace extends Saved {
  readonly project: ProjectId;
  /** The project computer's own name in the project. */
  readonly computer: typeof Process.Place.Type;
}
/** What an app's own process beside the project works on. It is the approved setup, by the resolved path of its folder. */
export type ApprovedPlace = Saved;
interface Saved {
  readonly repository: RepositoryPath.RepositoryPath;
  /** The folder whose `.kalfa/kalfa.toml` is the project's. */
  readonly settings: string;
  /** The project's bare Git repository. */
  readonly git: string;
}

/** What a person reads of a fault in the project's file that is not in one setting alone. */
export const fileRefused = (problem: string) =>
  new ProjectRefused({ reason: lines.settings(problem) });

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

/** What each room of a file will be, in words for the person who approves it. */
export const spoken = ({ rooms }: Access) =>
  rooms.map(({ path, follows, read, write, use }) => {
    if (follows) {
      const own = (at: string): string | undefined => {
        const room = rooms.find((one) => one.path === at);
        return room?.follows ? own(parentOf(at)) : room?.path;
      };
      const above = own(parentOf(path));
      return above === undefined ? lines.openRoom(path) : lines.followsRoom(path, above);
    }
    return lines.listedRoom(path, { read: read ?? [], write: write ?? [], use: use ?? [] });
  });

const placesOf = (folder: string) => {
  const root = join(folder, ".kalfa");
  return {
    root,
    staging: join(root, "staging"),
    start: join(root, files.start),
    settings: join(root, files.settings),
    approved: join(root, "approved.json"),
    git: join(root, "repository.git"),
  };
};
const hash = (text: string) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, new TextEncoder().encode(text)));
/** The same row in a file, for a process that cannot read the history: the running project holds that alone. */
const Record = Schema.fromJsonString(Setup);
const encodeRecord = Schema.encodeEffect(Record);
const decodeRecord = Schema.decodeUnknownEffect(Record);
/** Setup asks Git for its version and for one ref name. It reads no commit and writes none. */
const look: GitSettings = {
  limits: {
    commits: 1_000,
    refs: 1_000,
    bytes: 1_000_000,
    files: 1_000,
    diff: 1_000_000,
    blob: 1_000_000,
    time: "10 seconds",
    remote: "10 minutes",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "kalfa", email: "kalfa@localhost" },
};
/** Refuses a Git that is too old for the project, with the version it is and the one it needs. */
const newEnoughGit = Git.check({ limits: look.limits }).pipe(
  Effect.catchTag("GitTooOld", ({ found, needs }) => refuse(lines.oldGit(found, needs))()),
);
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
 * repository it works on and which version of its settings was approved. It gives no right: the next open does. Nothing
 * is written before Git's version is checked, both files are read and checked and `tell` has the rooms. Run again, it
 * finishes a setup that was cut, or replaces the files.
 */
export const configure = Effect.fn("os.project.configure")(
  function* (
    home: string,
    folder: string,
    ledger: Ledger["Service"],
    approval: Approval,
    tell: (room: string) => Effect.Effect<void> = () => Effect.void,
  ) {
    yield* newEnoughGit.pipe(
      Effect.catchTag(["GitUnavailable", "TimedOut"], refuse(lines.gitNotRun)),
    );
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const text = (file: string) =>
      read(join(home, file)).pipe(Effect.mapError(refuse(lines.noFile(file))));
    const start = yield* text(files.start);
    const settings = yield* text(files.settings);
    const access = yield* readAccess({ ...approval, text: settings }).pipe(
      Effect.catchTag("SettingsError", (error) => Effect.fail(settingsRefused(error))),
    );
    const { repository } = access;
    const saved = yield* newest(ledger);
    if (saved && saved.repository !== repository)
      return yield* refuse(lines.otherRepository(saved.repository, repository))();
    yield* Effect.forEach(spoken(access), (room) => tell(room));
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
    const { revision, digest } = approval;
    const next = { repository, start: yield* hash(start), settings: digest, revision };
    if (!saved || !Equal.equals(saved, next))
      yield* ledger.append(stream, EntryId.make(SecureRandom.uuidV4Unsafe()), {
        type: "setup",
        body: next,
      });
    // Last, so it is only ever beside the files it is about. It is written again with each setup, since one from before has none.
    const record = join(to.staging, "approved");
    yield* fs.writeFileString(record, yield* encodeRecord(next), { mode: 0o600, flag: "wx" });
    yield* fs.rename(record, to.approved);
    yield* fs.remove(to.staging, { recursive: true });
    return repository;
  },
  Effect.provide(Digest.layerWebCrypto),
  Effect.catchIf((error) => !Schema.is(ProjectRefused)(error), refuse(lines.notSaved)),
);

/**
 * The project's finished setup, or none when nobody began one. A setup that was cut is refused. So is a Git that is too
 * old, since a person can change it after the setup.
 */
export const configured = Effect.fn("os.project.configured")(
  function* (folder: string, ledger: Ledger["Service"]) {
    const fs = yield* FileSystem.FileSystem;
    const at = placesOf(folder);
    const saved = yield* newest(ledger);
    if (!saved && !(yield* fs.exists(at.root))) return undefined;
    if (!saved?.revision) return yield* refuse(lines.unfinished)();
    // Another trouble with Git is said by the step that needs it.
    yield* newEnoughGit.pipe(Effect.catchTag(["GitUnavailable", "TimedOut"], () => Effect.void));
    const { revision } = saved;
    const other = refuse(lines.otherCopy(revision));
    if (!(yield* fs.exists(at.git))) return yield* other();
    const source = yield* read(at.start).pipe(Effect.mapError(other));
    const settings = yield* read(at.settings).pipe(Effect.mapError(other));
    if (saved.start !== (yield* hash(source)) || saved.settings !== (yield* hash(settings)))
      return yield* other();
    const place: Saved = { repository: saved.repository, settings: folder, git: at.git };
    const approved: ApprovedFile = { text: settings, digest: saved.settings, revision };
    return { source, place, approved };
  },
  Effect.provide(Digest.layerWebCrypto),
  Effect.catchIf((error) => !Schema.is(ProjectRefused)(error), refuse(lines.unfinished)),
);

/**
 * The finished setup of the project in this folder, for a process of the app's own beside it. It reads no history, so it runs while the project
 * does. A setup that was cut, a copy that somebody changed, and a setup from before the record was kept are refused.
 */
export const approved = Effect.fn("os.project.approved")(
  function* (folder: string) {
    const fs = yield* FileSystem.FileSystem;
    // Two spellings of one folder must be one place: a link, or on a Mac other letter case. Node's own answer sees both.
    const real = yield* Effect.tryPromise({
      try: () => realpath(folder),
      catch: refuse(lines.noComputer),
    });
    const at = placesOf(real);
    const saved = yield* read(at.approved).pipe(Effect.flatMap(decodeRecord));
    const other = refuse(saved.revision ? lines.otherCopy(saved.revision) : lines.unfinished);
    if (!(yield* fs.exists(at.git))) return yield* other();
    for (const name of ["start", "settings"] as const) {
      const copy = yield* read(at[name]).pipe(Effect.mapError(other));
      if (saved[name] !== (yield* hash(copy))) return yield* other();
    }
    return { repository: saved.repository, settings: real, git: at.git } satisfies ApprovedPlace;
  },
  Effect.provide(Digest.layerWebCrypto),
  Effect.catchIf((error) => !Schema.is(ProjectRefused)(error), refuse(lines.unfinished)),
);

const rules = SettingGroup.make("kalfa", RefRuleSettings.rules);

/** The target branches that the project's file has a rule for and its Git repository does not hold. */
export const missingBranches = Effect.fn("os.project.missingBranches")(function* ({
  settings,
  git,
}: Pick<ProjectPlace, "settings" | "git">) {
  const branches = yield* rules.pipe(
    Effect.provide(SettingGroup.layer(rules, { version: "0.0.0", repo: settings })),
    Effect.map((values) => Object.keys(values.rules).map((name) => Ref.BranchName.make(name))),
    // Only a file with no rules names no branch. Any other fault is said with its place.
    Effect.catchTag("SettingsError", (error) =>
      error.reason === "missing" ? Effect.succeed([]) : Effect.fail(settingsRefused(error)),
    ),
  );
  if (!branches.length) return branches;
  return yield* Effect.gen(function* () {
    const repository = yield* Repository;
    return yield* Effect.filter(branches, (branch) => {
      const ref = Ref.toRef(branch);
      // Git also answers with the refs under the name, which are other branches.
      return repository
        .readRefs(ref)
        .pipe(Effect.map((refs) => refs.every(({ name }) => name !== ref)));
    });
  }).pipe(
    Effect.provide(Git.layer({ path: git, settings: look })),
    Effect.mapError(refuse(lines.noRead)),
  );
});
