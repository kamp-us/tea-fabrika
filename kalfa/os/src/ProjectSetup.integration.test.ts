// Ticket 4204: giving the project computer its start file and its settings. L8 and the setup's half of L6, over real
// files and a real `git`, with a Ledger in memory. The expected answers come from the plan's rules, not from the code.
// Ticket 4437: the missing target branches and the push that fills them, L1, L2, L4, L5 and the words of L6.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as Git from "@kalfa/git/process";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  ConfigProvider,
  Context,
  Effect,
  FileSystem,
  Layer,
  Result,
  Schema,
  Stream,
} from "effect";
import { ChildProcessSpawner } from "effect/process";

import { approve, commitOf } from "./AccessFile.test-support.ts";
import { progress } from "./Progress.test-support.ts";
import { computer, configure as command, lines, usage } from "./ProjectLines.ts";
import { approved, configure, configured, missingBranches } from "./ProjectSetup.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 6, full: 40 }) } };
const part = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,8}$/u));
const Files = Schema.Struct({
  owner: part,
  name: part,
  text: Schema.String.check(Schema.isMaxLength(20)),
  /** What else the file holds: other rows of the same table, and another part's table. */
  more: Schema.Literals(["", "table", "rows"]),
});
type Files = typeof Files.Type;
const settingsOf = ({ owner, name, more }: Files) =>
  [
    "[access]",
    `repository = "${owner}/${name}"`,
    "relationships = []",
    more === "rows" ? 'roles = [{ id = "team", members = ["human:b"] }]' : "roles = []",
    'controls = { pause = "allow", resume = "allow", stop = "allow", kill = "allow" }',
    more === "" ? "rooms = []" : 'rooms = [{ id = "a", path = "/public/a", follows = true }]',
    ...(more === "table" ? ["[other]", '"/packs/x/y" = ["start"]'] : []),
    "[ci.jobs]",
    "lint = { counts = true }",
  ].join("\n");
const startOf = ({ text }: Files) => "summon ci as ci\n# " + JSON.stringify(text);

const lab = Effect.gen(function* () {
  const root = yield* Effect.acquireRelease(
    Effect.sync(() => realpathSync(mkdtempSync(join(tmpdir(), "setup-")))),
    (path) => Effect.promise(() => fs.rm(path, { recursive: true })),
  );
  const home = root;
  const folder = join(root, "project");
  yield* Effect.promise(() => fs.mkdir(folder, { mode: 0o700 }));
  const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
  const put = (files: Files) =>
    Effect.promise(async () => {
      for (const [file, text] of [
        ["start.fab", startOf(files)],
        ["kalfa.toml", settingsOf(files)],
      ] as const) {
        await fs.rm(join(home, file), { force: true });
        await fs.writeFile(join(home, file), text, { mode: 0o600 });
      }
    });
  /** Everything the project holds: each file with its text, and the saved rows. */
  const held = Effect.gen(function* () {
    const files = yield* Effect.promise(async () => {
      const names = await fs.readdir(folder, { recursive: true, withFileTypes: true });
      const texts = names
        .filter((entry) => entry.isFile())
        .map(async (entry) => {
          const path = join(entry.parentPath, entry.name);
          return [path.slice(folder.length), await fs.readFile(path, "utf8")] as const;
        });
      return (await Promise.all(texts)).toSorted(([a], [b]) => (a < b ? -1 : 1));
    });
    const rows = yield* Stream.runCollect(ledger.read("os/setup", Revision.make(0)));
    return { files, rows: rows.map((row) => row.body) };
  });
  /** The file as it is, which its installer approved. */
  const approval = Effect.promise(() =>
    fs.readFile(join(home, "kalfa.toml"), "utf8").catch(() => ""),
  ).pipe(Effect.map(approve));
  return {
    home,
    folder,
    ledger,
    put,
    held,
    approval,
    set: Effect.flatMap(approval, (approved) => configure(home, folder, ledger, approved)),
    get: configured(folder, ledger),
    /** What a process of the app's gets, which cannot read the history while the project runs. */
    beside: Effect.suspend(() => approved(folder)),
  };
});
const shown = (files: Files, folder: string) => ({
  source: startOf(files),
  approved: approve(settingsOf(files)),
  place: {
    repository: files.owner + "/" + files.name,
    settings: folder,
    git: join(folder, ".kalfa", "repository.git"),
  },
});
/**
 * Within one draw, real Git's first answer about its version is the answer whenever the very same question comes again: the same program,
 * arguments, folder and environment. An answer that came with a failure is not kept, and every other command is real each time. L6 and L8
 * set up again and again under one Git, and nearly every process they started was this question. That each setup and each open asks is what
 * L29 and L30 hold, and they ask real processes.
 */
const versionAskedOnce = <A, E, R>(draw: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    const answers = new Map<string, ChildProcessSpawner.ChildProcessHandle>();
    return Effect.updateService(draw, ChildProcessSpawner.ChildProcessSpawner, (real) => ({
      ...real,
      spawn: (command) => {
        if (command._tag !== "StandardCommand" || command.args.at(-1) !== "version")
          return real.spawn(command);
        const question = JSON.stringify([command.command, command.args, command.options]);
        const known = answers.get(question);
        if (known) return Effect.succeed(known);
        return Effect.gen(function* () {
          const handle = yield* real.spawn(command);
          const [said, code] = yield* Effect.all(
            [Stream.mkUint8Array(handle.stdout), handle.exitCode],
            { concurrency: 2 },
          );
          const answer = { ...handle, stdout: Stream.make(said), exitCode: Effect.succeed(code) };
          if (code === 0)
            answers.set(
              question,
              ChildProcessSpawner.makeHandle({ ...answer, stderr: Stream.empty }),
            );
          return ChildProcessSpawner.makeHandle(answer);
        });
      },
    }));
  });
const reasonOf = <A, E extends { readonly reason: string }>(result: Result.Result<A, E>) =>
  Result.isFailure(result) ? result.failure.reason : undefined;

const unsafe = ["missing", "open", "link", "twice", "folder"] as const;
it.effect.prop(
  "L8 property: a project keeps its first repository, its start file may change, and an unsafe or bad file changes nothing",
  {
    all: Arbitrary.schema(Schema.Array(Files).check(Schema.isMinLength(2), Schema.isMaxLength(4))),
  },
  Effect.fnUntraced(
    function* ({ all }) {
      const f = yield* lab;
      expect(yield* f.get).toBeUndefined();
      const first = all[0]!;
      let current: Files | undefined;
      const refused = Effect.fnUntraced(function* (reason: string) {
        const before = yield* f.held;
        expect(reasonOf(yield* Effect.result(f.set))).toBe(reason);
        expect(yield* f.held).toEqual(before);
        expect(yield* f.get).toEqual(current && shown(current, f.folder));
      });
      for (const next of all) {
        const files = { ...next, owner: first.owner, name: first.name };
        // Every fault, before the first setup and after it.
        for (const file of ["start.fab", "kalfa.toml"])
          for (const fault of unsafe) {
            yield* f.put(files);
            yield* Effect.promise(async () => {
              const path = join(f.home, file);
              if (fault === "open") return fs.chmod(path, 0o640);
              if (fault === "twice") {
                await fs.rm(path + ".two", { force: true });
                return fs.link(path, path + ".two");
              }
              await fs.rm(path);
              if (fault === "folder") return fs.mkdir(path).then(() => undefined);
              if (fault === "link") {
                await fs.rm(path + ".real", { force: true });
                await fs.writeFile(path + ".real", settingsOf(files), { mode: 0o600 });
                return fs.symlink(path + ".real", path);
              }
            });
            yield* refused(lines.noFile(file));
            if (fault === "folder") yield* Effect.promise(() => fs.rmdir(join(f.home, file)));
          }
        const bad = async (text: string) =>
          fs.writeFile(join(f.home, "kalfa.toml"), text, { mode: 0o600 });
        yield* f.put(files);
        yield* Effect.promise(() => bad("[ci.jobs]\nlint = { counts = true }"));
        yield* refused(
          lines.settings("access is required, and nothing sets it. Set it in kalfa.toml."),
        );
        yield* Effect.promise(() => bad(settingsOf(files).replace(files.owner + "/", "")));
        expect(reasonOf(yield* Effect.result(f.set))).toMatch(/^kalfa\.toml, line 2: /u);
        yield* f.put(files);
        expect(yield* f.set).toBe(first.owner + "/" + first.name);
        current = files;
        expect(yield* f.get).toEqual(shown(files, f.folder));
        // The same setup again changes nothing.
        const before = yield* f.held;
        yield* f.set;
        expect(yield* f.held).toEqual(before);
        const other = { ...next, owner: next.owner + "x" };
        if (other.owner !== first.owner || other.name !== first.name) {
          yield* f.put(other);
          yield* refused(
            lines.otherRepository(first.owner + "/" + first.name, other.owner + "/" + other.name),
          );
        }
      }
      const { rows } = yield* f.held;
      expect(new Set(rows.map((row) => JSON.stringify(row)?.includes(first.owner)))).toEqual(
        new Set([true]),
      );
    },
    Effect.scoped,
    versionAskedOnce,
    Effect.provide(NodeServices.layer),
  ),
  { ...depth, timeout: 60_000 },
);

/** A computer that stops at its `at`th write, just before the write or just after it. */
const stopping = (at: number, after: boolean, source: Ledger["Service"]) => {
  const count = { writes: 0 };
  const write = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      if (count.writes++ !== at) return effect;
      return after ? Effect.andThen(effect, Effect.die("stopped")) : Effect.die("stopped");
    });
  const layer = Layer.effectContext(
    Effect.gen(function* () {
      const real = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const services = yield* Effect.context<NodeServices.NodeServices>();
      return services.pipe(
        Context.add(FileSystem.FileSystem, {
          ...real,
          makeDirectory: (...args) => write(real.makeDirectory(...args)),
          remove: (...args) => write(real.remove(...args)),
          rename: (...args) => write(real.rename(...args)),
          writeFileString: (...args) => write(real.writeFileString(...args)),
        }),
        Context.add(ChildProcessSpawner.ChildProcessSpawner, {
          ...spawner,
          exitCode: (made) => write(spawner.exitCode(made)),
        }),
      );
    }),
  );
  const ledger = Ledger.of({ ...source, append: (...args) => write(source.append(...args)) });
  return { count, layer, ledger };
};
/** The first setup's own commit, which is not the next one's. */
const earlier = (f: Effect.Success<typeof lab>) =>
  Effect.map(f.approval, (approved) => ({ ...approved, revision: commitOf(9) }));
/** One finished setup, made by the real `configure`. `copyTo` gives another lab its own copy of the whole home, so no cut can change it. */
const finished = Effect.fnUntraced(function* (files: Files) {
  const made = yield* lab;
  yield* made.put(files);
  const approved = yield* earlier(made);
  yield* configure(made.home, made.folder, made.ledger, approved);
  const saved = yield* Stream.runCollect(made.ledger.read("os/setup", Revision.make(0)));
  const copyTo = Effect.fnUntraced(function* (f: Effect.Success<typeof lab>) {
    yield* Effect.promise(() => fs.cp(made.home, f.home, { recursive: true }));
    for (const { id, type, body } of saved) yield* f.ledger.append("os/setup", id, { type, body });
  });
  return { approved, copyTo };
});
// Each draw cuts the setup at every write it makes. Four laws share that work: the first setup or a later one, cut before
// or after the write.
for (const replacing of [false, true])
  for (const after of [false, true]) {
    const { at: step, watch } = progress("L6", 60_000, 2_000);
    it.effect.prop(
      `L6 property: a ${replacing ? "later" : "first"} setup cut ${after ? "after" : "before"} any write is refused or whole, never half used, and the next one finishes it`,
      { first: Arbitrary.schema(Files), next: Arbitrary.schema(Files) },
      Effect.fnUntraced(
        function* ({ first, next }) {
          const outcomes = new Set<string>();
          const besides = new Set<string>();
          // Every cut of a later setup starts on the same first one, so a draw makes it once.
          const made = replacing ? yield* finished(first) : undefined;
          for (let at = 0, done = false; !done; at++)
            yield* Effect.gen(function* () {
              step("cut " + at);
              const f = yield* lab;
              const old = replacing ? first : undefined;
              if (made) yield* made.copyTo(f);
              const before = made?.approved;
              const files: Files = {
                ...next,
                owner: first.owner,
                name: first.name,
                text: first.text + "!",
                more: first.more === "rows" ? "table" : "rows",
              };
              yield* f.put(files);
              const cut = stopping(at, after, f.ledger);
              const exit = yield* Effect.exit(
                Effect.flatMap(f.approval, (approved) =>
                  configure(f.home, f.folder, cut.ledger, approved),
                ).pipe(Effect.provide(cut.layer)),
              );
              done = cut.count.writes <= at;
              expect(exit._tag).toBe(done ? "Success" : "Failure");
              const { rows } = yield* f.held;
              const seen = yield* Effect.result(f.get);
              if (Result.isFailure(seen)) {
                // Beside a finished setup, the line says which commit is the approved one.
                expect(seen.failure.reason).toBe(
                  before ? lines.otherCopy(before.revision) : lines.unfinished,
                );
                outcomes.add("refused");
              } else if (seen.success === undefined) {
                // Nobody would notice a setup that left nothing at all.
                expect(old).toBeUndefined();
                expect((yield* f.held).files).toEqual([]);
                outcomes.add("nothing");
              } else {
                expect(rows.length).toBeGreaterThan(0);
                // The start file comes with the settings it was given with, never with another setup's.
                const { files: copies } = yield* f.held;
                const settings = copies.find(([path]) => path === "/.kalfa/kalfa.toml")![1];
                const whole = [old, files].flatMap((one) =>
                  one
                    ? [
                        {
                          ...shown(one, f.folder),
                          ...(one === old && before ? { approved: before } : {}),
                          settings: settingsOf(one),
                        },
                      ]
                    : [],
                );
                expect(whole).toContainEqual({ ...seen.success, settings });
                outcomes.add("whole");
              }
              // C4: a process beside the project starts on a whole setup alone, so never where the project would not.
              const beside = yield* Effect.result(f.beside);
              if (Result.isFailure(beside)) {
                expect(beside.failure.reason).toBe(
                  before ? lines.otherCopy(before.revision) : lines.unfinished,
                );
                besides.add("refused");
              } else {
                expect(beside.success).toEqual(
                  Result.isSuccess(seen) ? seen.success?.place : "no setup",
                );
                besides.add("whole");
              }
              yield* f.set;
              expect(yield* f.get).toEqual(shown(files, f.folder));
              expect(yield* f.beside).toEqual(shown(files, f.folder).place);
            }).pipe(Effect.scoped);
          // Only a first setup cut before its first write leaves nothing.
          expect([...outcomes].toSorted()).toEqual([
            ...(replacing || after ? [] : ["nothing"]),
            "refused",
            "whole",
          ]);
          expect([...besides].toSorted()).toEqual(["refused", "whole"]);
        },
        Effect.scoped,
        versionAskedOnce,
        Effect.provide(NodeServices.layer),
        watch,
      ),
      { ...depth, timeout: 60_000 },
    );
  }

const spoils = ["start.fab", "kalfa.toml", "repository.git", "approved.json"] as const;
// Plants: compare the settings alone; compare the start file alone; read the record without a look at who may write it; take a setup with no record.
it.effect.prop(
  "C4 property: a process beside the project refuses a copy that is changed or gone, and a setup from before there was a record, until it is configured again",
  { files: Arbitrary.schema(Files) },
  Effect.fnUntraced(function* ({ files }) {
    const f = yield* lab;
    expect(reasonOf(yield* Effect.result(f.beside)), "nobody began a setup").toBe(lines.unfinished);
    yield* f.put(files);
    const once = yield* earlier(f);
    yield* configure(f.home, f.folder, f.ledger, once);
    const { place } = shown(files, f.folder);
    expect(yield* f.beside).toEqual(place);
    for (const spoil of spoils)
      for (const how of ["gone", "changed", "open"] as const) {
        const path = join(f.folder, ".kalfa", spoil);
        yield* Effect.promise(async () => {
          if (how === "gone" || spoil === "repository.git") return fs.rm(path, { recursive: true });
          if (how === "open") return fs.chmod(path, 0o644);
          return fs.appendFile(path, spoil === "approved.json" ? "}" : "\n# more\n");
        });
        expect(reasonOf(yield* Effect.result(f.beside)), `${spoil} ${how}`).toBe(
          spoil === "approved.json" ? lines.unfinished : lines.otherCopy(once.revision),
        );
        // The same approval again: the saved row is there already, and the record comes back.
        yield* Effect.promise(() => fs.rm(path, { recursive: true, force: true }));
        yield* configure(f.home, f.folder, f.ledger, once);
        expect(yield* f.beside).toEqual(place);
      }
  }, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "F5 property: beside a saved approval, a copy that is gone stops the open and names its commit",
  { files: Arbitrary.schema(Files) },
  Effect.fnUntraced(function* ({ files }) {
    const f = yield* lab;
    yield* f.put(files);
    const approved = yield* earlier(f);
    for (const gone of ["", "/start.fab", "/kalfa.toml", "/repository.git"]) {
      yield* configure(f.home, f.folder, f.ledger, approved);
      expect((yield* f.get)?.approved).toEqual(approved);
      yield* Effect.promise(() => fs.rm(join(f.folder, ".kalfa" + gone), { recursive: true }));
      expect(reasonOf(yield* Effect.result(f.get)), gone).toBe(lines.otherCopy(approved.revision));
    }
  }, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "L19 property: a finished setup whose Git repository is gone is refused, and the next one makes it again",
  { files: Arbitrary.schema(Files) },
  Effect.fnUntraced(
    function* ({ files }) {
      const f = yield* lab;
      yield* f.put(files);
      yield* f.set;
      const { git } = shown(files, f.folder).place;
      yield* Effect.promise(() => fs.rm(git, { recursive: true }));
      const { revision } = yield* f.approval;
      expect(reasonOf(yield* Effect.result(f.get))).toBe(lines.otherCopy(revision));
      yield* f.set;
      expect(yield* f.get).toEqual(shown(files, f.folder));
      expect(yield* Effect.promise(() => fs.readFile(join(git, "HEAD"), "utf8"))).toMatch(
        /^ref: /u,
      );
    },
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
  { ...depth, timeout: 60_000 },
);

// Fixed: one hostile environment, with every variable that could reach the new repository.
it.effect("L21 the person's own Git settings stay out of the project's repository", () =>
  Effect.gen(function* () {
    const f = yield* lab;
    const template = join(f.home, "template");
    const elsewhere = join(f.home, "elsewhere");
    const settings = join(f.home, "gitconfig");
    yield* Effect.promise(async () => {
      await fs.mkdir(join(template, "hooks"), { recursive: true });
      await fs.writeFile(join(template, "hooks", "post-receive"), "#!/bin/sh\n", { mode: 0o700 });
      await fs.writeFile(
        settings,
        `[init]\n\ttemplateDir = ${template}\n\tdefaultObjectFormat = sha256\n\tdefaultBranch = theirs\n`,
      );
      await fs.copyFile(settings, join(f.home, ".gitconfig"));
      // A `git` that writes down what it was given, and then is the real one.
      const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      await fs.mkdir(join(f.home, "bin"));
      await fs.writeFile(
        join(f.home, "bin", "git"),
        `#!/bin/sh\nenv > "$0.given"\nexec "${real}" "$@"\n`,
        { mode: 0o700 },
      );
    });
    const hostile = {
      GIT_DIR: elsewhere,
      GIT_TEMPLATE_DIR: template,
      GIT_DEFAULT_HASH: "sha256",
      GIT_CONFIG_GLOBAL: settings,
      GIT_CONFIG_SYSTEM: settings,
      HOME: f.home,
      PATH: join(f.home, "bin") + delimiter + process.env["PATH"],
    };
    const old = Object.keys(hostile).map((name) => [name, process.env[name]] as const);
    yield* Effect.acquireRelease(
      Effect.sync(() => Object.assign(process.env, hostile)),
      () =>
        Effect.sync(() => {
          for (const [name, value] of old)
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }),
    );
    yield* f.put({ owner: "a", name: "b", text: "", more: "" });
    yield* f.set.pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: hostile.PATH } }))),
    );
    const git = join(f.folder, ".kalfa", "repository.git");
    const given = (yield* Effect.promise(() =>
      fs.readFile(join(f.home, "bin", "git.given"), "utf8"),
    )).split("\n");
    expect(given.filter((line) => /^(?:GIT_|HOME=|XDG_)/u.test(line)).toSorted()).toEqual([
      "GIT_CONFIG_GLOBAL=/dev/null",
      "GIT_CONFIG_NOSYSTEM=1",
    ]);
    const { config, names, away } = yield* Effect.promise(async () => ({
      config: await fs.readFile(join(git, "config"), "utf8"),
      names: await fs.readdir(git, { recursive: true }),
      away: await fs.stat(elsewhere).then(
        () => true,
        () => false,
      ),
    }));
    expect(away).toBe(false);
    expect(config).toMatch(/bare = true/u);
    expect(config).not.toMatch(/sha256/u);
    expect(names.filter((name) => name.startsWith("hooks"))).toEqual([]);
    expect(yield* Effect.promise(() => fs.readFile(join(git, "HEAD"), "utf8"))).not.toContain(
      "theirs",
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const writes = ["makeDirectory", "writeFileString", "rename", "remove"] as const;
it.effect.prop(
  "L18 property: a setup the disk refuses to write says to run it again, and the next one finishes it",
  { files: Arbitrary.schema(Files), what: Arbitrary.schema(Schema.Literals(writes)) },
  Effect.fnUntraced(
    function* ({ files, what }) {
      const f = yield* lab;
      yield* f.put(files);
      const real = yield* FileSystem.FileSystem;
      const full = real.readFileString("/no/such/file");
      const error = yield* Effect.flatMap(f.approval, (approved) =>
        configure(f.home, f.folder, f.ledger, approved),
      ).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...real,
          [what]: () => Effect.asVoid(full),
        }),
        Effect.flip,
      );
      expect(error.reason, what).toBe(lines.notSaved);
      yield* f.set;
      expect(yield* f.get).toEqual(shown(files, f.folder));
    },
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
  { ...depth, timeout: 60_000 },
);

/** The line a person reads on a Git that is too old, by the plan of ticket 4496. */
const tooOld = (found: string) =>
  `This computer has Git ${found}. The project needs Git 2.39 or newer. Install a newer Git, then run this again. To see which one is used, run: git version`;
/** The line for a Git that cannot be run, by amendment 1 to that plan. */
const noGitRuns =
  "Git could not be run on this computer. The project needs Git 2.39 or newer. Install it, then run this again. To see if it runs, use: git version";
const Version = Schema.Struct({
  major: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
  minor: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 })),
  patch: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
  form: Schema.Literals(["", " (Apple Git-145)", ".windows.1"]),
});
type Version = typeof Version.Type;
const numbers = ({ major, minor, patch }: Version) => [major, minor, patch].join(".");
const isOld = ({ major, minor }: Version) => major < 2 || (major === 2 && minor < 39);
/** The drawn version, and the ones on both sides of 2.39. */
const around = (drawn: Version): readonly Version[] => [
  drawn,
  { ...drawn, major: 2, minor: 38 },
  { ...drawn, major: 2, minor: 39 },
  { ...drawn, major: 2, minor: 100 },
  { ...drawn, major: 10, minor: 0 },
];
/** A `git` of its own `PATH` that says it is another version, writes down each call, and is the real one for all else. */
const fakeGit = Effect.fnUntraced(function* (home: string) {
  const bin = join(home, "fake");
  const said = join(bin, "said");
  const calls = join(bin, "calls");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  yield* Effect.promise(async () => {
    await fs.mkdir(bin);
    await fs.writeFile(
      join(bin, "git"),
      `#!/bin/sh\necho "$*" >> "${calls}"\nfor word in "$@"; do last=$word; done\nif [ "$last" = version ]; then cat "${said}"; exit 0; fi\nexec "${real}" "$@"\n`,
      { mode: 0o700 },
    );
  });
  const under = (path: string) =>
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { PATH: path } })));
  return {
    /** Runs `effect` with this git, and gives what it answered and each call it made. */
    as: Effect.fnUntraced(function* <A, E, R>(version: Version, effect: Effect.Effect<A, E, R>) {
      yield* Effect.promise(async () => {
        await fs.writeFile(said, `git version ${numbers(version)}${version.form}\n`);
        await fs.writeFile(calls, "");
      });
      const result = yield* Effect.result(effect).pipe(
        under(bin + delimiter + process.env["PATH"]),
      );
      const text = yield* Effect.promise(() => fs.readFile(calls, "utf8"));
      return { result, calls: text.split("\n").slice(0, -1) };
    }),
    /** With no git at all. */
    none: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.result(effect).pipe(under(join(home, "nowhere"))),
  };
});
const onlyTheVersion = [expect.stringMatching(/ version$/u)];

// Plants: ask after the rooms are told; ask after `git init`; say the line for a new Git too.
it.effect.prop(
  "L29 property: on a Git older than 2.39 configure says which one it found and needs, asks nothing else, tells no room and changes nothing, whatever was set up before, and on a newer one it works as ever",
  { files: Arbitrary.schema(Files), drawn: Arbitrary.schema(Version) },
  Effect.fnUntraced(function* ({ files, drawn }) {
    const first = { ...files, more: "rows" } as const;
    const next = { ...first, text: first.text + "!" };
    for (const before of ["nothing", "a setup", "a cut setup"] as const)
      for (const good of [true, false])
        yield* Effect.gen(function* () {
          const f = yield* lab;
          const git = yield* fakeGit(f.home);
          yield* f.put(first);
          if (before === "a setup") yield* f.set;
          if (before === "a cut setup") {
            const cut = stopping(4, false, f.ledger);
            yield* Effect.exit(
              Effect.flatMap(f.approval, (approved) =>
                configure(f.home, f.folder, cut.ledger, approved),
              ).pipe(Effect.provide(cut.layer)),
            );
            expect(cut.count.writes, "the setup was cut").toBeGreaterThan(4);
          }
          yield* f.put(next);
          const approved = yield* f.approval;
          if (!good) yield* Effect.promise(() => fs.rm(join(f.home, "start.fab")));
          const told: string[] = [];
          const setUp = configure(f.home, f.folder, f.ledger, approved, (room) =>
            Effect.sync(() => void told.push(room)),
          );
          const old = yield* f.held;
          const versions = around(drawn);
          for (const version of versions.filter(isOld)) {
            const place = `${before}, ${good ? "good" : "bad"} files, ${numbers(version)}`;
            const { result, calls } = yield* git.as(version, setUp);
            expect(reasonOf(result), place).toBe(tooOld(numbers(version)));
            expect(calls, place).toEqual(onlyTheVersion);
            expect(told, place).toEqual([]);
            expect(yield* f.held, place).toEqual(old);
          }
          expect(reasonOf(yield* git.none(setUp)), "with no git").toBe(noGitRuns);
          expect(told, "with no git").toEqual([]);
          expect(yield* f.held, "with no git").toEqual(old);
          for (const version of versions.filter((one) => !isOld(one))) {
            const place = `${before}, ${good ? "good" : "bad"} files, ${numbers(version)}`;
            told.length = 0;
            const { result } = yield* git.as(version, setUp);
            if (good) {
              expect(Result.isSuccess(result) && result.success, place).toBe(
                first.owner + "/" + first.name,
              );
              expect(told, place).toEqual([lines.openRoom("/public/a")]);
              expect(yield* f.get, place).toEqual(shown(next, f.folder));
            } else {
              expect(reasonOf(result), place).toBe(lines.noFile("start.fab"));
              expect(yield* f.held, place).toEqual(old);
            }
          }
        }).pipe(Effect.scoped);
  }, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

// Plants: do not ask in `configured`; ask before it knows of a setup; refuse there when Git cannot be run.
it.effect.prop(
  "L30 property: a finished setup does not open on a Git older than 2.39 and says so, opens on a good one again, and with no setup Git is not asked",
  { files: Arbitrary.schema(Files), drawn: Arbitrary.schema(Version) },
  Effect.fnUntraced(
    function* ({ files, drawn }) {
      const f = yield* lab;
      const git = yield* fakeGit(f.home);
      for (const version of around(drawn)) {
        const { result, calls } = yield* git.as(version, f.get);
        expect(Result.isSuccess(result) && result.success, "no setup").toBeUndefined();
        expect(calls, "no setup").toEqual([]);
      }
      yield* f.put(files);
      yield* f.set;
      const held = yield* f.held;
      // An old Git, then a good one, over and over: nothing stays from the refusal.
      for (const version of around(drawn)) {
        const { result, calls } = yield* git.as(version, f.get);
        if (isOld(version)) {
          expect(reasonOf(result)).toBe(tooOld(numbers(version)));
          expect(calls).toEqual(onlyTheVersion);
        } else expect(Result.isSuccess(result) && result.success).toEqual(shown(files, f.folder));
        expect(yield* f.held).toEqual(held);
      }
      // A Git that cannot be run is the next step's to say, as it was.
      const none = yield* git.none(f.get);
      expect(Result.isSuccess(none) && none.success).toEqual(shown(files, f.folder));
    },
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
  { ...depth, timeout: 60_000 },
);

// Fixed: one number, in three lines a person reads. The line for a Git that cannot be run names the version that a refusal needs.
it.effect("the version in the words is the one that Git's own check needs", () =>
  Effect.gen(function* () {
    const f = yield* lab;
    const git = yield* fakeGit(f.home);
    const { result } = yield* git.as(
      { major: 2, minor: 38, patch: 1, form: "" },
      Git.check({ limits: { bytes: 1_000, time: "10 seconds", kill: "5 seconds" } }),
    );
    const error = Result.isFailure(result) ? result.failure : undefined;
    expect(error).toMatchObject({ _tag: "GitTooOld", found: "2.38.1" });
    const { needs } = Schema.decodeUnknownSync(Schema.Struct({ needs: Schema.String }))(error);
    expect(lines.noGit).toContain(`Install Git ${needs} or newer`);
    expect(lines.noRead).toContain(`Git ${needs} or newer`);
    expect(lines.gitNotRun).toContain(`needs Git ${needs} or newer`);
    expect(tooOld("2.38.1")).toBe(lines.oldGit("2.38.1", needs));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// Fixed: the exact words are the point, and there is one of each. The other laws take them from the file.
it("the words a person types and reads about a setup", () => {
  expect([computer, command, usage]).toEqual([
    "project",
    "project configure",
    "kalfa project configure start.fab kalfa.toml <commit> <sha256>",
  ]);
  const run = "kalfa project configure start.fab kalfa.toml <commit> <sha256>";
  const { read, write, use } = { read: ["human:b", "agent:scout"], write: ["human:b"], use: [] };
  expect({
    ...lines,
    noFile: lines.noFile("start.fab"),
    settings: lines.settings(".kalfa/kalfa.toml, line 2: this is not valid TOML."),
    personal: lines.personal("~/.kalfa/kalfa.toml, line 2: this is not valid TOML."),
    variable: lines.variable("KALFA_CI_LOOK_EVERY is not a time."),
    otherRepository: lines.otherRepository("a/b", "a/c"),
    otherFile: lines.otherFile("0a"),
    openRoom: lines.openRoom("/public/hall"),
    followsRoom: lines.followsRoom("/public/work/notes", "/public/work"),
    listedRoom: lines.listedRoom("/public/work", { read, write, use }),
    leftOut: lines.leftOut("/public/hall"),
    notNamed: lines.notNamed("/bin"),
    noPlace: lines.noPlace("/packs/a/b"),
    otherCopy: lines.otherCopy("1f"),
    oldGit: lines.oldGit("2.38.1", "2.39"),
    noBranch: lines.noBranch(
      "main",
      "acme/shop",
      "6e8e4cc8ee18d4a2d8187677e4df2f5ae18ca195",
      "/srv/ada/.kalfa-mini/.kalfa/repository.git",
    ),
  }).toEqual({
    usage: "Use: " + run,
    noComputer: "Set up the project computer first: kalfa project init HOST BIND PORT",
    noHistory:
      "The project's history could not be opened. Run this in your home folder, with no other kalfa running.",
    noFile:
      "start.fab is missing or is not private. Put it in your home folder and run: chmod 600 start.fab",
    settings: "kalfa.toml, line 2: this is not valid TOML. Fix the file and run: " + run,
    personal:
      "~/.kalfa/kalfa.toml, line 2: this is not valid TOML. Fix that file and run this again.",
    variable:
      "KALFA_CI_LOOK_EVERY is not a time. Change or unset that variable and run this again.",
    otherRepository: "This project uses a/b. It cannot change to a/c.",
    otherFile:
      "kalfa.toml is not the approved file: its SHA-256 is 0a. Get the file of that commit, or approve this one, and run: " +
      run,
    openRoom: "/public/hall · open to every member",
    followsRoom: "/public/work/notes · the same people as /public/work",
    listedRoom:
      "/public/work · read: human:b, agent:scout · write: human:b · use: only the project's own person",
    leftOut:
      "kalfa.toml leaves out the room /public/hall. A room cannot be removed: keep its row and empty its lists. Then run: " +
      run,
    notNamed:
      "Somebody was given a right on /bin, which kalfa.toml cannot name. Nothing was changed. Take that right away with the kalfa that gave it, then run: kalfa project serve",
    noPlace:
      "The project has another entry at /packs/a/b, so this kalfa's program cannot be saved there. Nothing was changed. Go back to the kalfa you had before.",
    noKey:
      "This computer's key may not set up the project. It is not a member's key, or it was removed. Run this on the project computer with the home folder it was set up in.",
    noGit:
      "The project's Git folder could not be made. Install Git 2.39 or newer and run this again.",
    oldGit:
      "This computer has Git 2.38.1. The project needs Git 2.39 or newer. Install a newer Git, then run this again. To see which one is used, run: git version",
    gitNotRun:
      "Git could not be run on this computer. The project needs Git 2.39 or newer. Install it, then run this again. To see if it runs, use: git version",
    notSaved: "The project's setup could not be saved. Run it again: " + run,
    unfinished: "The project's setup is not finished. Run: " + run,
    otherCopy:
      "The project's files are not the approved ones: a new setup stopped halfway, or somebody changed a copy. The approved commit is 1f. Run: " +
      run,
    noPrograms:
      "This kalfa holds no programs for the start file. Use the one that was built with them.",
    notLoaded: "The programs in this kalfa do not load. Install this kalfa again.",
    notStarted: "The start file could not be started. Run kalfa project serve again.",
    noRead:
      "The project's Git folder could not be read. Check that Git 2.39 or newer is installed and run this again.",
    noBranch:
      "The project has no branch main yet, so no job can start from it or merge into it. In a full clone of acme/shop on this computer, run: git push --no-verify --force-with-lease=main: /srv/ada/.kalfa-mini/.kalfa/repository.git '6e8e4cc8ee18d4a2d8187677e4df2f5ae18ca195^0:refs/heads/main'",
  });
  // A word with a space or a special character is quoted for the shell: `^` is one in zsh with extended globbing.
  expect(lines.noBranch("it's", "acme/shop", "1f", "/srv/ada lovelace/repository.git")).toBe(
    "The project has no branch it's yet, so no job can start from it or merge into it. In a full clone of acme/shop on this computer, run: git push --no-verify '--force-with-lease=it'\\''s:' '/srv/ada lovelace/repository.git' '1f^0:refs/heads/it'\\''s'",
  );
});

it.effect.prop(
  "L8 property: configure tells every room before it saves, and takes no other bytes than the approved ones",
  { files: Arbitrary.schema(Files), at: Arbitrary.schema(Schema.Int) },
  Effect.fnUntraced(
    function* ({ files, at }) {
      const f = yield* lab;
      const rows = { ...files, more: "rows" } as const;
      yield* f.put(rows);
      const approved = yield* f.approval;
      const empty = yield* f.held;
      const other = approve(approved.text + "#", Math.abs(at));
      const refused = yield* Effect.flip(configure(f.home, f.folder, f.ledger, other));
      expect(refused.reason).toBe(lines.otherFile(approved.digest));
      expect(yield* f.held).toEqual(empty);
      const told: string[] = [];
      const seen: unknown[] = [];
      yield* configure(f.home, f.folder, f.ledger, approved, (room) =>
        Effect.gen(function* () {
          told.push(room);
          seen.push(yield* f.held);
        }).pipe(Effect.orDie),
      );
      expect(told).toEqual([lines.openRoom("/public/a")]);
      expect(seen).toEqual([empty]);
      expect((yield* f.get)?.approved).toEqual(approved);
      // A setup of a kalfa that asked for no approval gave no rights. It is made again.
      const [row] = (yield* f.held).rows;
      const { revision, ...old } = Schema.decodeUnknownSync(Schema.JsonObject)(row);
      expect(revision).toBe(approved.revision);
      yield* f.ledger.append("os/setup", EntryId.make("old"), { type: "setup", body: old });
      expect((yield* Effect.flip(f.get)).reason).toBe(lines.unfinished);
      // It still says which repository the project has.
      yield* f.put({ ...rows, owner: files.owner + "x" });
      expect(reasonOf(yield* Effect.result(f.set))).toBe(
        lines.otherRepository(files.owner + "/" + files.name, files.owner + "x/" + files.name),
      );
      yield* f.put(rows);
      yield* f.set;
      expect((yield* f.get)?.approved).toEqual(approve(approved.text));
    },
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
  depth,
);

/** A real Git with no setting of the person's own. */
const quiet = (home: string) => ({
  PATH: process.env["PATH"],
  HOME: home,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "a",
  GIT_AUTHOR_EMAIL: "a@localhost",
  GIT_COMMITTER_NAME: "a",
  GIT_COMMITTER_EMAIL: "a@localhost",
});
const git = (at: string, ...args: string[]) =>
  execFileSync("git", args, { cwd: at, env: quiet(at), encoding: "utf8" }).trimEnd();
const bare = (at: string) => {
  execFileSync("git", ["init", "--quiet", "--bare", "--template=", at], { env: quiet(tmpdir()) });
  return at;
};
const refsOf = (at: string) =>
  git(at, "for-each-ref", "--format=%(objectname) %(refname)")
    .split("\n")
    .filter(Boolean)
    .toSorted();

/** Branch names a rule may have: a slash, quotes, a shell's own characters. None is a folder of another. */
const names = ["main", "release/2.0", "it's", 'say"so', "a;$(b)", "ünite"] as const;
const named = (name: string) => `[codehost.rules.${JSON.stringify(name)}]`;
const rulesFor = (branches: readonly string[]) =>
  branches.map((name) => `${named(name)}\nqualified = [1]\nneeds = []\n`).join("");
/** Puts this text where a project's approved copy is, and looks for its missing branches. */
const look = (f: Effect.Success<typeof lab>, settings: string, repository: string, path?: string) =>
  Effect.promise(async () => {
    await fs.mkdir(join(f.folder, ".kalfa"), { recursive: true });
    await fs.writeFile(join(f.folder, ".kalfa", "kalfa.toml"), settings);
  }).pipe(
    Effect.andThen(missingBranches({ settings: f.folder, git: repository })),
    // The person's own settings file is a scratch one, not this computer's.
    Effect.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: { PATH: path ?? process.env["PATH"] ?? "", HOME: f.home },
        }),
      ),
    ),
  );

/** What the repository holds beside a name: nothing, the branch, or one of its near misses. */
const holding = {
  nothing: undefined,
  branch: (name: string) => `refs/heads/${name}`,
  under: (name: string) => `refs/heads/${name}/x`,
  tag: (name: string) => `refs/tags/${name}`,
  deeper: (name: string) => `refs/heads/old/${name}`,
};
const Held = Schema.Struct({
  ruled: Schema.Boolean,
  holds: Schema.Literals(["nothing", "branch", "under", "tag", "deeper"]),
});
const Branches = Schema.Struct({
  main: Held,
  "release/2.0": Held,
  "it's": Held,
  'say"so': Held,
  "a;$(b)": Held,
  ünite: Held,
});

it.effect.prop(
  "L1 property: the missing branches are those with a rule that the repository does not hold, whatever else it holds",
  { branches: Arbitrary.schema(Branches) },
  Effect.fnUntraced(
    function* ({ branches }) {
      const f = yield* lab;
      const repository = bare(join(f.home, "repository.git"));
      const tree = git(repository, "mktree");
      const commit = git(repository, "commit-tree", tree, "-m", "one");
      for (const name of names) {
        const ref = holding[branches[name].holds]?.(name);
        if (ref) git(repository, "update-ref", ref, commit);
      }
      const ruled = names.filter((name) => branches[name].ruled);
      const missing = yield* look(f, rulesFor(ruled), repository);
      expect([...missing].toSorted()).toEqual(
        ruled.filter((name) => branches[name].holds !== "branch").toSorted(),
      );
    },
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
  { ...depth, timeout: 60_000 },
);

/** A person's clone with four commits, checked out past the approved one. */
const cloneOf = async (at: string) => {
  git(tmpdir(), "init", "--quiet", "--initial-branch=work", at);
  const commit = async (text: string) => {
    await fs.writeFile(join(at, "a.txt"), text);
    git(at, "add", "a.txt");
    git(at, "commit", "--quiet", "-m", text);
    return git(at, "rev-parse", "HEAD");
  };
  const older = await commit("older");
  const approved = await commit("approved");
  const newer = await commit("newer");
  git(at, "checkout", "--quiet", "--orphan", "other");
  const unrelated = await commit("unrelated");
  git(at, "checkout", "--quiet", "work");
  return { at, older, approved, newer, unrelated };
};
/** Pastes the command of the printed line into a shell in the clone. */
const paste = (clone: string, branch: string, approved: string, repository: string) => {
  const [, command] = lines.noBranch(branch, "acme/shop", approved, repository).split(", run: ");
  return spawnSync("sh", ["-c", command!], { cwd: clone, env: quiet(clone), encoding: "utf8" });
};
const Work = Schema.Struct({
  branch: Schema.Literals(names),
  staged: Schema.Boolean,
  changed: Schema.Boolean,
  added: Schema.Boolean,
  elsewhere: Schema.Boolean,
  hook: Schema.Boolean,
  /** A tag and a branch of the clone whose name is the approved commit's own id, and what they point at. */
  tagged: Schema.Boolean,
  branched: Schema.Boolean,
  lookalike: Schema.Literals(["older", "newer", "unrelated"]),
});

it.effect.prop(
  "L2 property: the printed push, pasted, makes a missing branch at the approved commit and never changes one that is there",
  { work: Arbitrary.schema(Work) },
  Effect.fnUntraced(
    function* ({ work }) {
      const { branch, staged, changed, added, elsewhere, hook } = work;
      const f = yield* lab;
      yield* Effect.promise(async () => {
        const clone = await cloneOf(join(f.home, "clone"));
        if (elsewhere) git(clone.at, "checkout", "--quiet", "other");
        if (staged) {
          await fs.writeFile(join(clone.at, "staged.txt"), "staged");
          git(clone.at, "add", "staged.txt");
        }
        if (changed) await fs.writeFile(join(clone.at, "a.txt"), "changed");
        if (added) await fs.writeFile(join(clone.at, "new.txt"), "new");
        if (hook) {
          await fs.mkdir(join(clone.at, ".git", "hooks"), { recursive: true });
          await fs.writeFile(join(clone.at, ".git", "hooks", "pre-push"), "#!/bin/sh\nexit 1\n", {
            mode: 0o700,
          });
        }
        const named = [...(work.tagged ? ["tags"] : []), ...(work.branched ? ["heads"] : [])];
        for (const kind of named)
          git(clone.at, "update-ref", `refs/${kind}/${clone.approved}`, clone[work.lookalike]);
        for (const start of ["none", "approved", "older", "newer", "unrelated"] as const) {
          const repository = bare(join(f.home, `${start} owner's home`, "repository.git"));
          if (start !== "none")
            git(
              clone.at,
              "push",
              "--quiet",
              "--no-verify",
              repository,
              `${clone[start]}^0:refs/heads/${branch}`,
            );
          const before = refsOf(repository);
          const pushed = paste(clone.at, branch, clone.approved, repository);
          const at = `${start}: ${pushed.stderr}`;
          if (start === "none") {
            expect(pushed.status, at).toBe(0);
            expect(refsOf(repository), at).toEqual([`${clone.approved} refs/heads/${branch}`]);
          } else {
            if (start === "approved") {
              expect(pushed.status, at).toBe(0);
              expect(pushed.stderr, at).toContain("Everything up-to-date");
            } else {
              expect(pushed.status, at).not.toBe(0);
              expect(pushed.stderr, at).toContain("stale info");
            }
            expect(refsOf(repository), at).toEqual(before);
          }
        }
      });
    },
    Effect.scoped,
    Effect.provide(NodeServices.layer),
  ),
  { ...depth, timeout: 60_000 },
);

// Ends git with TERM, so it runs in CI and never on a laptop (ticket 4435). Fixed: the two points where a push can be cut.
const cuts = {
  "pre-receive": "",
  "reference-transaction": '[ "$1" = prepared ] || exit 0\n',
};
it.effect.skipIf(process.platform === "darwin" && !process.env["CI"])(
  "L4 a push cut by TERM before the objects are kept or before the branch is made is finished by the next one",
  () =>
    Effect.gen(function* () {
      const f = yield* lab;
      const clone = yield* Effect.promise(() => cloneOf(join(f.home, "clone")));
      for (const [name, only] of Object.entries(cuts)) {
        const repository = bare(join(f.home, name, "repository.git"));
        const hook = join(repository, "hooks", name);
        yield* Effect.promise(async () => {
          await fs.mkdir(join(repository, "hooks"), { recursive: true });
          // The hook's parent is the git that receives the push, and nothing else gets the signal.
          await fs.writeFile(hook, `#!/bin/sh\n${only}: > "$0.ran"\nkill -TERM "$PPID"\n`, {
            mode: 0o700,
          });
        });
        const cut = paste(clone.at, "main", clone.approved, repository);
        yield* Effect.promise(() => fs.access(hook + ".ran"));
        expect(cut.status, cut.stderr).not.toBe(0);
        expect(yield* look(f, rulesFor(["main"]), repository)).toEqual(["main"]);
        yield* Effect.promise(() => fs.rm(hook));
        const next = paste(clone.at, "main", clone.approved, repository);
        expect(next.status, next.stderr).toBe(0);
        expect(refsOf(repository)).toEqual([`${clone.approved} refs/heads/main`]);
        expect(yield* look(f, rulesFor(["main"]), repository)).toEqual([]);
        git(repository, "fsck", "--full", "--strict");
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { timeout: 60_000 },
);

// Fixed: one of each answer that is not a set of names.
it.effect(
  "L5 no rules means no look at Git, a rule with a mistake names its row, and a Git that cannot be read is refused",
  () =>
    Effect.gen(function* () {
      const f = yield* lab;
      const nowhere = join(f.home, "nowhere");
      expect(yield* look(f, "[ci.jobs]\nlint = { counts = true }\n", nowhere)).toEqual([]);
      const reason = (settings: string, repository: string, path?: string) =>
        Effect.map(Effect.flip(look(f, settings, repository, path)), (error) => error.reason);
      const bad = rulesFor(["main"]) + named("next") + "\nqualified = []\nneeds = []\n";
      const row = bad.split("\n").lastIndexOf("qualified = []") + 1;
      expect(yield* reason(bad, nowhere)).toMatch(
        new RegExp(`^kalfa\\.toml, line ${row}: .* Fix the file and run: kalfa `, "u"),
      );
      const rules = rulesFor(["main"]);
      expect(yield* reason(rules, nowhere)).toBe(lines.noRead);
      yield* Effect.promise(() => fs.mkdir(nowhere));
      expect(yield* reason(rules, nowhere)).toBe(lines.noRead);
      // A Git that is older than the one the project needs.
      const old = join(f.home, "old");
      yield* Effect.promise(async () => {
        await fs.mkdir(old);
        await fs.writeFile(join(old, "git"), "#!/bin/sh\necho 'git version 2.30.0'\n", {
          mode: 0o700,
        });
      });
      const repository = bare(join(f.home, "repository.git"));
      expect(yield* reason(rules, repository, old + delimiter + process.env["PATH"])).toBe(
        lines.noRead,
      );
      expect(yield* look(f, rules, repository)).toEqual(["main"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { timeout: 60_000 },
);
