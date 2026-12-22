// Ticket 4204: giving the project computer its start file and its settings. L8 and the setup's half of L6, over real
// files and a real `git`, with a Ledger in memory. The expected answers come from the plan's rules, not from the code.
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Ledger, Revision } from "@kalfa/ledger";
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

import { computer, configure as command, lines, usage } from "./ProjectLines.ts";
import { configure, configured } from "./ProjectSetup.ts";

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
    ...(more === "" ? [] : ["other = 3", 'rooms = [{ name = "a" }]']),
    `repository = "${owner}/${name}"`,
    ...(more === "table" ? ["[access.programs]", '"/packs/x/y" = ["start"]'] : []),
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
  return {
    home,
    folder,
    ledger,
    put,
    held,
    set: configure(home, folder, ledger),
    get: configured(folder, ledger),
  };
});
const shown = (files: Files, folder: string) => ({
  source: startOf(files),
  place: {
    repository: files.owner + "/" + files.name,
    settings: folder,
    git: join(folder, ".kalfa", "repository.git"),
  },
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
          lines.settings(
            "access.repository is required, and nothing sets it. Set it in kalfa.toml.",
          ),
        );
        yield* Effect.promise(() => bad('[access]\nrepository = "' + files.name + '"'));
        yield* refused(
          lines.settings("kalfa.toml, line 2: access.repository is not a repository path."),
        );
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
  ).pipe(Layer.provide(NodeServices.layer));
  const ledger = Ledger.of({ ...source, append: (...args) => write(source.append(...args)) });
  return { count, layer, ledger };
};
it.effect.prop(
  "L6 property: a setup cut at any write is refused or whole, never half used, and the next one finishes it",
  { first: Arbitrary.schema(Files), next: Arbitrary.schema(Files) },
  Effect.fnUntraced(function* ({ first, next }) {
    const outcomes = new Set<string>();
    for (const replacing of [false, true])
      for (const after of [false, true])
        for (let at = 0, done = false; !done; at++)
          yield* Effect.gen(function* () {
            const f = yield* lab;
            const old = replacing ? first : undefined;
            if (old) {
              yield* f.put(old);
              yield* f.set;
            }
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
              configure(f.home, f.folder, cut.ledger).pipe(Effect.provide(cut.layer)),
            );
            done = cut.count.writes <= at;
            expect(exit._tag).toBe(done ? "Success" : "Failure");
            const { rows } = yield* f.held;
            const seen = yield* Effect.result(f.get);
            if (Result.isFailure(seen)) {
              expect(seen.failure.reason).toBe(lines.unfinished);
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
                one ? [{ ...shown(one, f.folder), settings: settingsOf(one) }] : [],
              );
              expect(whole).toContainEqual({ ...seen.success, settings });
              outcomes.add("whole");
            }
            yield* f.set;
            expect(yield* f.get).toEqual(shown(files, f.folder));
          }).pipe(Effect.scoped);
    expect([...outcomes].toSorted()).toEqual(["nothing", "refused", "whole"]);
  }, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

it.effect.prop(
  "L19 property: a finished setup whose Git repository is gone is refused as not finished, and the next one makes it again",
  { files: Arbitrary.schema(Files) },
  Effect.fnUntraced(
    function* ({ files }) {
      const f = yield* lab;
      yield* f.put(files);
      yield* f.set;
      const { git } = shown(files, f.folder).place;
      yield* Effect.promise(() => fs.rm(git, { recursive: true }));
      expect(reasonOf(yield* Effect.result(f.get))).toBe(
        "The project's setup is not finished. Run: kalfa project configure start.fab kalfa.toml",
      );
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
      const error = yield* configure(f.home, f.folder, f.ledger).pipe(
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

// Fixed: the exact words are the point, and there is one of each. The other laws take them from the file.
it("the words a person types and reads about a setup", () => {
  expect([computer, command, usage]).toEqual([
    "project",
    "project configure",
    "kalfa project configure start.fab kalfa.toml",
  ]);
  expect({
    ...lines,
    noFile: lines.noFile("start.fab"),
    settings: lines.settings(".kalfa/kalfa.toml, line 2: this is not valid TOML."),
    personal: lines.personal("~/.kalfa/kalfa.toml, line 2: this is not valid TOML."),
    variable: lines.variable("KALFA_CI_LOOK_EVERY is not a time."),
    otherRepository: lines.otherRepository("a/b", "a/c"),
  }).toEqual({
    usage: "Use: kalfa project configure start.fab kalfa.toml",
    noComputer: "Set up the project computer first: kalfa project init HOST BIND PORT",
    noHistory:
      "The project's history could not be opened. Run this in your home folder, with no other kalfa running.",
    noFile:
      "start.fab is missing or is not private. Put it in your home folder and run: chmod 600 start.fab",
    settings:
      "kalfa.toml, line 2: this is not valid TOML. Fix the file and run: kalfa project configure start.fab kalfa.toml",
    personal:
      "~/.kalfa/kalfa.toml, line 2: this is not valid TOML. Fix that file and run this again.",
    variable:
      "KALFA_CI_LOOK_EVERY is not a time. Change or unset that variable and run this again.",
    otherRepository: "This project uses a/b. It cannot change to a/c.",
    noGit:
      "The project's Git folder could not be made. Install Git 2.38 or newer and run this again.",
    notSaved:
      "The project's setup could not be saved. Run it again: kalfa project configure start.fab kalfa.toml",
    unfinished:
      "The project's setup is not finished. Run: kalfa project configure start.fab kalfa.toml",
    noPrograms:
      "This kalfa holds no programs for the start file. Use the one that was built with them.",
    notLoaded: "The programs in this kalfa do not load. Install this kalfa again.",
    notStarted: "The start file could not be started. Run kalfa project serve again.",
  });
});
