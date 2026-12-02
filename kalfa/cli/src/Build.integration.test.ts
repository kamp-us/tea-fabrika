// These laws need an offline host with the locked workspace dependencies already installed. They do not install anything.
import { createHash } from "node:crypto";
import { delimiter, dirname, resolve } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ByteSize, Effect, FileSystem, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";
import sourceManifest from "../package.json" with { type: "json" };

const cli = resolve(import.meta.dirname, "..");
const workspace = resolve(cli, "../..");
const VERSION = "1.2.3-test.1";
const DECOYS = { CI_COMMIT_SHA: "f".repeat(40), GITHUB_SHA: "e".repeat(40), npm_package_version: "7.7.7-decoy" };

type Env = Readonly<Record<string, string>>;

const command = Effect.fnUntraced(function* (cwd: string, env: Env, file: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(ChildProcess.make(file, args, { cwd, env, extendEnv: false }));
  const [code, stdout, stderr] = yield* Effect.all(
    [
      child.exitCode,
      Stream.runCollect(Stream.decodeText(child.stdout)),
      Stream.runCollect(Stream.decodeText(child.stderr)),
    ],
    { concurrency: "unbounded" },
  );

  return { code, stdout: stdout.join(""), stderr: stderr.join("") };
}, Effect.scoped);

type Outcome = Effect.Success<ReturnType<typeof command>>;

const checked = Effect.fnUntraced(function* (cwd: string, env: Env, file: string, ...args: ReadonlyArray<string>) {
  const result = yield* command(cwd, env, file, args);

  expect(result.code, `${file} ${args.join(" ")}\n${result.stdout}${result.stderr}`).toBe(0);
  return result.stdout;
});

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const temp = yield* fs.makeTempDirectoryScoped({ prefix: "kalfa-build-" });
  const home = resolve(temp, "home");
  const root = resolve(temp, "build");
  const pkg = resolve(root, "kalfa/cli");
  const pnpm = process.env.npm_execpath;
  const toolPaths = (process.env.PATH ?? "")
    .split(delimiter)
    .filter((dir) => dir.startsWith("/") && !dir.includes("node_modules"));
  const env = {
    PATH: [dirname(process.execPath), ...(pnpm ? [dirname(pnpm)] : []), "/usr/bin", "/bin", ...toolPaths].join(
      delimiter,
    ),
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Build fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Build fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    npm_config_offline: "true",
    TURBO_CACHE: "local:rw",
  };

  yield* fs.makeDirectory(home);
  expect((yield* checked(workspace, env, "pnpm", "--version")).trim()).toBe("12.16.1");
  const head = (yield* checked(workspace, env, "git", "rev-parse", "HEAD^{commit}")).trim();
  yield* checked(temp, env, "git", "clone", "--shared", "--no-checkout", "--", workspace, root);
  const git = (...args: ReadonlyArray<string>) => checked(root, env, "git", ...args);

  yield* git("checkout", "--detach", head);
  yield* fs.makeDirectory(resolve(root, "node_modules"));
  // Relative package links stay inside the clone; only the installed third-party store is borrowed, read-only.
  yield* fs.symlink(yield* fs.realPath(resolve(workspace, "node_modules/.pnpm")), resolve(root, "node_modules/.pnpm"));
  for (const name of ["cli", "diagnostics"]) {
    yield* checked(
      temp,
      env,
      "cp",
      "-RP",
      resolve(workspace, "kalfa", name, "node_modules"),
      resolve(root, "kalfa", name, "node_modules"),
    );
  }
  expect(yield* fs.realPath(resolve(pkg, "node_modules/@kalfa/diagnostics"))).toBe(
    yield* fs.realPath(resolve(root, "kalfa/diagnostics")),
  );
  const clean = Effect.gen(function* () {
    expect(yield* git("status", "--porcelain=v1", "--untracked-files=all")).toBe("");
  });

  yield* clean;
  return { temp, root, pkg, env, git, clean };
});

const consumer = Effect.fnUntraced(function* (temp: string, env: Env) {
  const fs = yield* FileSystem.FileSystem;
  const cwd = resolve(temp, "invocation");
  yield* fs.makeDirectory(cwd);
  yield* fs.writeFileString(resolve(cwd, "package.json"), JSON.stringify({ version: "2.3.4-invocation" }));
  yield* checked(cwd, env, "git", "init", "-q");
  yield* checked(cwd, env, "git", "add", "package.json");
  yield* checked(cwd, env, "git", "commit", "-qm", "Invocation fixture");
  const head = (yield* checked(cwd, env, "git", "rev-parse", "HEAD^{commit}")).trim();

  return { cwd, head };
});

it.effect("C1 scenario: only the configured clean checkout can mint a packaged pair", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { temp, root, pkg, env, git } = yield* fixture;
    const other = yield* consumer(temp, env);
    const head = (yield* git("rev-parse", "HEAD^{commit}")).trim();
    expect(head).not.toBe(other.head);
    const config = resolve(pkg, "rslib.config.ts");
    const buildTmp = resolve(temp, "build-tmp");
    yield* fs.makeDirectory(buildTmp);
    const read = (decoys: Env) =>
      command(other.cwd, { ...env, TMPDIR: buildTmp, ...decoys }, process.execPath, [
        "--input-type=module",
        "-e",
        `import config from ${JSON.stringify(config)}; console.log(config.source?.define?.["import.meta.kalfaCliBuild"]);`,
      ]);
    const alternate = resolve(temp, "alternate-index");
    yield* checked(root, { ...env, GIT_INDEX_FILE: alternate }, "git", "read-tree", "HEAD");
    const index = { GIT_INDEX_FILE: alternate };
    const repo = {
      GIT_DIR: resolve(other.cwd, ".git"),
      GIT_COMMON_DIR: resolve(other.cwd, ".git"),
      GIT_WORK_TREE: other.cwd,
    };
    const excludes = resolve(temp, "injected-excludes");
    yield* fs.writeFileString(excludes, "outside-cli\n");
    const configEnv = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.excludesFile", GIT_CONFIG_VALUE_0: excludes };
    const expected = { _tag: "packaged", revision: head, version: sourceManifest.version };
    const checkClean = Effect.fnUntraced(function* (decoys: Env) {
      const result = yield* read(decoys);
      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout.trim()).toBe(JSON.stringify(expected));
    });

    yield* checkClean({ ...DECOYS, ...index, ...repo, ...configEnv });
    expect(yield* fs.readDirectory(buildTmp)).toEqual([]);
    yield* fs.makeDirectory(resolve(root, "dist"));
    yield* fs.writeFileString(resolve(root, "dist/ignored.js"), "ignored");
    yield* checkClean({});

    const refused = Effect.fnUntraced(function* (name: string, decoys: Env = {}) {
      const result = yield* read(decoys);
      expect(result.code, `${name}: ${result.stdout}${result.stderr}`).not.toBe(0);
      expect(result.stdout, name).toBe("");
      return result.stderr.split("\n").find((line) => line.startsWith("Error:"));
    });
    const tracked = "tsconfig.base.json";
    const absolute = resolve(root, tracked);
    const text = yield* fs.readFileString(absolute);

    yield* fs.writeFileString(absolute, `${text}\n`);
    yield* refused("tracked edit");
    yield* refused("redirected Git dir and work tree", repo);
    yield* git("add", "--", tracked);
    yield* refused("staged only");
    yield* fs.writeFileString(absolute, text);
    yield* refused("alternate clean index", index);
    yield* git("restore", "--staged", "--worktree", "--", tracked);
    yield* fs.remove(absolute);
    yield* refused("tracked deletion");
    yield* git("restore", "--", tracked);

    yield* git("config", "core.trustctime", "false");
    yield* git("config", "core.checkStat", "minimal");
    const timestamp = new Date("2000-01-01T00:00:00Z");
    yield* fs.utimes(absolute, timestamp, timestamp);
    yield* git("update-index", "--refresh");
    // Some Git builds compare ctime at whole-second precision.
    yield* TestClock.withLive(Effect.sleep("1 second"));
    const sameSize = text.replace("ES2023", "ES2022");
    expect(sameSize).not.toBe(text);
    yield* fs.writeFileString(absolute, sameSize);
    yield* fs.utimes(absolute, timestamp, timestamp);
    expect(yield* git("--no-optional-locks", "status", "--porcelain=v1", "--untracked-files=all")).toBe("");
    yield* refused("same-size edit hidden by local Git stat configuration");
    yield* git("config", "--unset", "core.trustctime");
    yield* git("config", "--unset", "core.checkStat");
    yield* git("restore", "--", tracked);

    // With no wait, Git on a coarse clock can reuse the cached stat even with its normal checks on.
    yield* fs.utimes(absolute, timestamp, timestamp);
    yield* git("update-index", "--refresh");
    yield* fs.writeFileString(absolute, sameSize);
    yield* fs.utimes(absolute, timestamp, timestamp);
    yield* refused("in-place edit with the same size and mtime, without waiting for the next stat tick");
    expect(yield* fs.readDirectory(buildTmp)).toEqual([]);
    yield* fs.writeFileString(absolute, text);
    yield* git("update-index", "--refresh");

    for (const mark of ["assume-unchanged", "skip-worktree"]) {
      yield* git("update-index", `--${mark}`, "--", tracked);
      yield* fs.writeFileString(absolute, `${text}\n`);
      yield* refused(mark);
      yield* fs.writeFileString(absolute, text);
      yield* git("update-index", `--no-${mark}`, "--", tracked);
    }

    yield* fs.writeFileString(resolve(root, "outside-cli"), "untracked");
    yield* refused("untracked file outside CLI");
    yield* refused("injected Git config", configEnv);
    yield* fs.remove(resolve(root, "outside-cli"));
    yield* fs.makeDirectory(resolve(root, "another-folder"));
    yield* fs.writeFileString(resolve(root, "another-folder/file"), "untracked");
    yield* refused("untracked new folder");
    yield* fs.remove(resolve(root, "another-folder"), { recursive: true });
    const hiddenSource = resolve(pkg, "src/dist");
    yield* fs.makeDirectory(hiddenSource);
    yield* fs.writeFileString(resolve(hiddenSource, "extra.ts"), "export const extra = true;\n");
    expect(yield* git("status", "--porcelain=v1", "--untracked-files=all")).toBe("");
    yield* refused("ignored source matched by the build glob");
    yield* fs.remove(hiddenSource, { recursive: true });
    yield* checkClean({});
    const external = resolve(temp, "external-source.ts");
    yield* fs.writeFileString(external, "export const external = true;\n");
    yield* fs.symlink(external, resolve(pkg, "src/external-probe.ts"));
    yield* git("add", "--", "kalfa/cli/src/external-probe.ts");
    yield* git("commit", "-qm", "Link to a file outside the build checkout");
    expect(yield* git("status", "--porcelain=v1", "--untracked-files=all")).toBe("");
    yield* refused("tracked source symlink");
    const unavailable = yield* refused("git executable missing", { PATH: "" });
    yield* fs.rename(resolve(root, ".git"), resolve(temp, "unavailable-git"));
    const failed = yield* refused("not a Git checkout");
    expect(unavailable).toBeDefined();
    expect(failed).toBeDefined();
    expect(failed).not.toBe(unavailable);
  }).pipe(Effect.provide(NodeServices.layer)),
);

const relativeImports = /\b(?:from\s+|import\s*\(?\s*)["'](\.[^"']+)["']/g;

const inventory = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = yield* fs.readDirectory(folder, { recursive: true });

  return (yield* Effect.filter(files, (name) =>
    Effect.map(fs.stat(resolve(folder, name)), (stat) => stat.type === "File"),
  )).toSorted();
});

const VERSION_OUTPUT = (version: string) => ({ code: 0, stdout: `kalfa v${version}\n`, stderr: "" });

const PackedManifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    version: Schema.String,
    private: Schema.Boolean,
    bin: Schema.Struct({ kalfa: Schema.String }),
    exports: Schema.Record(Schema.String, Schema.Unknown),
  }),
);

const readIdentity = (cwd: string, env: Env, file: string) =>
  checked(
    cwd,
    env,
    process.execPath,
    "--permission",
    "--allow-fs-read=*",
    "--input-type=module",
    "-e",
    `import { build } from ${JSON.stringify(file)}; console.log(JSON.stringify(build));`,
  );

// Gate packing on the current build result, the complete inventory, and the current emitted pair.
const canPack = Effect.fnUntraced(function* (
  outcome: Outcome,
  dist: string,
  files: ReadonlyArray<string>,
  cwd: string,
  env: Env,
  expected: string,
) {
  if (outcome.code !== 0) return false;
  const fs = yield* FileSystem.FileSystem;
  const listed = yield* inventory(dist);
  if (listed.join("\n") !== files.join("\n")) return false;
  const stats = yield* Effect.forEach(files, (name) => fs.stat(resolve(dist, name)));
  if (stats.some(({ size }) => ByteSize.isZero(size))) return false;
  const pair = yield* readIdentity(cwd, env, resolve(dist, "Build.js"));
  return pair.trim() === expected;
});

const stagePeers = Effect.fnUntraced(function* (modules: string) {
  const fs = yield* FileSystem.FileSystem;
  const store = yield* fs.realPath(resolve(workspace, "node_modules/.pnpm"));

  // Borrow the pinned peers and their transitive dependencies, not any workspace source.
  yield* fs.makeDirectory(resolve(modules, "@effect"));
  for (const name of ["effect", "@effect/platform-node"]) {
    const installed = yield* fs.realPath(resolve(cli, "node_modules", name));
    expect(installed.startsWith(`${store}/`)).toBe(true);
    yield* fs.symlink(installed, resolve(modules, name));
  }
});

const SPANS = `
import { writeFileSync } from "node:fs";
import { Layer, Tracer } from "effect";
const spans = [];
export const layer = Layer.succeed(Tracer.Tracer, Tracer.make({
  span(options) {
    const span = new Tracer.NativeSpan(options);
    const end = span.end.bind(span);
    span.end = (time, exit) => {
      end(time, exit);
      spans.push([span.name, Object.fromEntries(span.attributes)]);
      writeFileSync("spans.json", JSON.stringify(spans));
    };
    return span;
  },
}));
`;

it.effect(
  "C2/C3 scenario: the current complete archive runs outside the build checkout and ignores invocation identity",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { temp, root, pkg, env, git, clean } = yield* fixture;
      const { cwd, head: other } = yield* consumer(temp, env);
      const runtimeHome = resolve(temp, "runtime-home");
      yield* fs.makeDirectory(runtimeHome);
      const runtimeEnv = {
        HOME: runtimeHome,
        PATH: "",
        ...DECOYS,
        GIT_DIR: resolve(cwd, ".git"),
        GIT_WORK_TREE: cwd,
      };
      const proof = resolve(temp, "proof");
      const dist = resolve(pkg, "dist");
      const previous = resolve(temp, "previous-dist");
      const start = ["--filter", "@kalfa/cli", "build"];

      yield* fs.makeDirectory(proof);
      expect(yield* fs.exists(dist)).toBe(false);
      const prior = yield* command(root, env, "pnpm", start);
      expect(prior.code, prior.stdout + prior.stderr).toBe(0);
      yield* fs.copy(dist, previous);
      const manifest = resolve(pkg, "package.json");
      yield* fs.writeFileString(manifest, `${JSON.stringify({ ...sourceManifest, version: VERSION }, null, 2)}\n`);
      const rejected = yield* command(root, env, "pnpm", start);
      expect(rejected.code, rejected.stdout + rejected.stderr).not.toBe(0);
      yield* fs.remove(dist, { recursive: true, force: true });
      yield* git("add", "--", "kalfa/cli/package.json");
      yield* git("commit", "-qm", "Give the build fixture its own version");
      yield* clean;
      const head = (yield* git("rev-parse", "HEAD^{commit}")).trim();
      expect(head).not.toBe(other);
      expect(head).toMatch(/^[0-9a-f]{40}$/);
      const expected = JSON.stringify({ _tag: "packaged", revision: head, version: VERSION });
      const files = (yield* inventory(resolve(pkg, "src")))
        .filter((name) => name.endsWith(".ts") && !/(?:\.test|Test|\.test-support)\.ts$/.test(name))
        .flatMap((name) => [`${name.slice(0, -3)}.js`, `${name.slice(0, -3)}.d.ts`])
        .toSorted();
      expect(
        yield* canPack(rejected, previous, files, cwd, env, expected),
        "a rejected build cannot reuse previous dist",
      ).toBe(false);
      expect(yield* fs.exists(dist)).toBe(false);
      const built = yield* command(root, { ...env, ...DECOYS }, "pnpm", start);
      expect(built.code, built.stdout + built.stderr).toBe(0);
      expect(yield* canPack(built, dist, files, cwd, env, expected), "the current build is complete and stamped").toBe(
        true,
      );
      expect(yield* fs.readFileString(resolve(dist, "Build.js"))).not.toContain("import.meta.kalfaCliBuild");

      // Exercise rejection in copies, not the payload about to be packed.
      for (const missing of ["Build.js", "Build.d.ts"]) {
        const partial = resolve(temp, missing);
        yield* fs.copy(dist, partial);
        yield* fs.remove(resolve(partial, missing));
        expect(yield* canPack(built, partial, files, cwd, env, expected), missing).toBe(false);
      }
      const stale = resolve(temp, "stale/dist");
      yield* fs.makeDirectory(dirname(stale));
      yield* fs.copyFile(manifest, resolve(dirname(stale), "package.json"));
      yield* fs.copy(dist, stale);
      yield* fs.copyFile(resolve(previous, "Build.js"), resolve(stale, "Build.js"));
      expect(yield* canPack(built, stale, files, cwd, env, expected), "a complete build with stale identity").toBe(
        false,
      );
      yield* fs.remove(previous, { recursive: true });
      yield* clean;

      yield* checked(root, env, "pnpm", "--dir", pkg, "pack", "--pack-destination", proof);
      yield* clean;
      const [tarball, ...otherFiles] = yield* fs.readDirectory(proof);
      expect(otherFiles).toEqual([]);
      expect(tarball).toMatch(/^kalfa-cli-.+\.tgz$/);
      const archive = resolve(proof, tarball ?? "");
      const bytes = yield* fs.readFile(archive);
      const checksum = createHash("sha256").update(bytes).digest("hex");
      const payload = files
        .map((name) => `package/dist/${name}`)
        .concat(["package/README.md", "package/package.json"])
        .toSorted();
      const listed = yield* checked(proof, env, "tar", "-tzf", archive);
      expect(listed.trim().split("\n").toSorted()).toEqual(payload);
      const modules = resolve(temp, "node_modules");
      const cliScope = resolve(modules, "@kalfa");
      yield* fs.makeDirectory(cliScope, { recursive: true });
      yield* checked(cliScope, env, "tar", "-xzf", archive);
      const packed = resolve(cliScope, "cli");
      yield* fs.rename(resolve(cliScope, "package"), packed);
      const packedManifest = yield* Schema.decodeUnknownEffect(PackedManifest)(
        yield* fs.readFileString(resolve(packed, "package.json")),
      );
      expect(packedManifest).toEqual({
        name: sourceManifest.name,
        private: true,
        version: VERSION,
        ...sourceManifest.publishConfig,
      });
      for (const name of files) {
        const file = resolve(packed, "dist", name);
        const packedBytes = yield* fs.readFile(file);
        expect(packedBytes).toEqual(yield* fs.readFile(resolve(dist, name)));
        for (const [, relative = ""] of new TextDecoder().decode(packedBytes).matchAll(relativeImports)) {
          const target = resolve(dirname(file), relative);
          expect(target.startsWith(`${packed}/`), name).toBe(true);
          expect(yield* fs.exists(target), `${name} -> ${relative}`).toBe(true);
        }
      }

      yield* stagePeers(modules);
      yield* checked(
        root,
        env,
        "pnpm",
        "--dir",
        resolve(root, "kalfa/diagnostics"),
        "pack",
        "--pack-destination",
        proof,
      );
      yield* checked(cliScope, env, "tar", "-xzf", resolve(proof, "kalfa-diagnostics-0.0.0.tgz"));
      yield* fs.rename(resolve(cliScope, "package"), resolve(cliScope, "diagnostics"));
      const packedBin = resolve(packed, packedManifest.bin.kalfa);
      const sourceBin = resolve(cli, "src/bin.ts");
      const launch = (bin: string, arg: string) =>
        command(cwd, runtimeEnv, process.execPath, [
          "--permission",
          "--allow-fs-read=*",
          `--allow-fs-write=${cwd}`,
          bin,
          arg,
        ]);

      for (const [bin, version] of [
        [packedBin, packedManifest.version],
        [sourceBin, sourceManifest.version],
      ] as const) {
        const help = yield* launch(bin, "--help");
        expect(help.code, help.stdout + help.stderr).toBe(0);
        expect(help.stderr).toBe("");
        expect(help.stdout).toMatch(/USAGE\s+kalfa/);
        expect(yield* launch(bin, "--version")).toEqual(VERSION_OUTPUT(version));
      }
      expect((yield* readIdentity(cwd, runtimeEnv, resolve(packed, "dist/Build.js"))).trim()).toBe(expected);
      expect((yield* readIdentity(cwd, runtimeEnv, resolve(cli, "src/Build.ts"))).trim()).toBe(
        JSON.stringify({ _tag: "source", version: sourceManifest.version }),
      );

      const store = resolve(cwd, "node_modules/demo-spans");
      yield* fs.makeDirectory(store, { recursive: true });
      yield* fs.writeFileString(
        resolve(store, "package.json"),
        JSON.stringify({
          type: "module",
          kalfa: { spans: "./spans" },
          exports: { "./spans": "./spans.js" },
        }),
      );
      yield* fs.writeFileString(resolve(store, "spans.js"), SPANS);
      yield* fs.writeFileString(
        resolve(cwd, "package.json"),
        JSON.stringify({
          version: "2.3.4-invocation",
          dependencies: { "demo-spans": "0.0.0" },
        }),
      );
      for (const [bin, version] of [
        [packedBin, packedManifest.version],
        [sourceBin, sourceManifest.version],
      ] as const) {
        expect(yield* launch(bin, "--version")).toEqual(VERSION_OUTPUT(version));
        const observed = yield* fs.readFileString(resolve(cwd, "spans.json"));
        expect(JSON.parse(observed)).toEqual([
          ["cli.find", {}],
          ["cli.command", {}],
          ["cli.exit", { "process.exit.code": 0, "kalfa.cli.reported.errors": 0, "kalfa.cli.reported.warnings": 0 }],
          ["cli.run", { "kalfa.cli.version": version }],
        ]);
        yield* fs.remove(resolve(cwd, "spans.json"));
      }
      expect(
        createHash("sha256")
          .update(yield* fs.readFile(archive))
          .digest("hex"),
      ).toBe(checksum);
    }).pipe(Effect.provide(NodeServices.layer)),
);
