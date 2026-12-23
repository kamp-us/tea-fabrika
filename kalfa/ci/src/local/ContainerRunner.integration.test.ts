// The build host over real containers and two real processes, the first of which is killed (ticket 4207). Without `KALFA_CONTAINER_TOOL` the command is a
// stand-in over Docker, so a pass there says nothing about Apple's command.
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { able, build as imageOf, tool } from "@kalfa/container/test/image";
import { CommitId } from "@kalfa/git/CommitId";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Array as Arr, type Duration, Effect, Layer, Option, Record, Schema } from "effect";
import { ChildProcess } from "effect/process";

import { buildFor, JobName, RequestId } from "../Build.ts";
import { BuildHost } from "../BuildHost.ts";
import { Start } from "../Slots.ts";
import { Told } from "./container.process.test-support.ts";
import * as Local from "./index.ts";
import { client } from "./LocalBuildHost.test-support.ts";

const exec = promisify(execFile);
const image = await imageOf("kalfa-ci-container-test:1");

/** The mode, the content's Git id and the path of every file there is, but for Git's own folder. */
const FILES = `find . -path ./.git -prune -o \\( -type f -o -type l \\) -print | while IFS= read -r p; do
  if [ -L "$p" ]; then m=120000; h=$(printf %s "$(readlink "$p")" | git hash-object --stdin)
  elif [ -x "$p" ]; then m=100755; h=$(git hash-object --no-filters "$p")
  else m=100644; h=$(git hash-object --no-filters "$p"); fi
  printf '%s %s %s\\n' "$m" "$h" "\${p#./}"
done | LC_ALL=C sort -k3; git rev-parse HEAD`;
/** Everything the job is told, and every place it has a file system from. */
const SEEN = "id -u; pwd; env; cat /proc/self/mountinfo /proc/self/cmdline";
/** Ends only by what is put into its own container while it runs. */
const SLOW =
  'cd ..; : > began; while [ ! -e go ]; do sleep 0.05; done; echo "saw $(cat mark)"; exit 3';
/** Cleans up when it is asked to end, for as long as nobody says that it is done, and ends as if all went well. */
const CLEAN = `cd ..; trap ': > cleaning; while [ ! -e go ]; do sleep 0.05; done; echo half done; exit 0' TERM
: > began; while :; do sleep 0.05; done`;
/** Answers whoever reaches it. */
const LISTEN = `perl -MIO::Socket::INET -e '
  my $s = IO::Socket::INET->new(Listen => 5, LocalAddr => "0.0.0.0", LocalPort => 7070, ReuseAddr => 1) or die;
  open(my $f, ">", "../began"); close $f;
  while (my $c = $s->accept) { print $c "in\\n"; close $c }'`;
const TRY = `/usr/bin/timeout 3 /usr/bin/bash -c 'exec 3<>"/dev/tcp/$0/$1" && read -r -t 1 x <&3; echo "got:$x"' "$1" "$2" 2>/dev/null; true`;

const labeled = {
  id: Schema.String,
  configuration: Schema.Struct({ labels: Schema.Record(Schema.String, Schema.String) }),
};
const Labeled = Schema.fromJsonString(Schema.Array(Schema.Struct(labeled)));
const Listed = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      ...labeled,
      status: Schema.Struct({
        networks: Schema.Array(
          Schema.Struct({ ipv4Gateway: Schema.String, ipv4Address: Schema.String }),
        ),
      }),
    }),
  ),
);

/** A folder of its own, gone at the end. */
const folder = Effect.acquireRelease(
  Effect.sync(() => realpathSync(mkdtempSync(join(tmpdir(), "kalfa-ci-host-")))),
  (path) => Effect.sync(() => rmSync(path, { recursive: true })),
);

/** An empty repository in there. */
const repository = (root: string) => {
  const repo = join(root, "repo");
  mkdirSync(repo);
  const git = (...args: ReadonlyArray<string>) =>
    execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("config", "core.safecrlf", "false");
  const commit = (text: string) => {
    git("add", "--all");
    const who = ["-c", "user.name=test", "-c", "user.email=test@example.invalid"];
    git(...who, "commit", "--quiet", "-m", text);
    return CommitId.make(git("rev-parse", "HEAD"));
  };
  return { repo, git, commit };
};

const by = (...args: ReadonlyArray<string>) =>
  Effect.promise(() => exec(tool, args).then(({ stdout }) => stdout));
const script = (text: string): Arr.NonEmptyReadonlyArray<string> => ["/usr/bin/bash", "-c", text];

/** A project whose build host runs these jobs in a process of its own, on this commit. */
const scene = Effect.fnUntraced(function* ({
  root,
  repo,
  commit,
  jobs,
}: {
  readonly root: string;
  readonly repo: string;
  readonly commit: CommitId;
  readonly jobs: Readonly<Record<string, string>>;
}) {
  const builds = join(root, "builds.db");
  const told = Schema.encodeSync(Told)({
    builds,
    gitDirectory: join(repo, ".git"),
    tool,
    image,
    commands: Record.fromEntries(
      Record.toEntries(jobs).map(([name, text]) => [JobName.make(name), script(text)]),
    ),
  });
  const host = ChildProcess.make(
    process.execPath,
    [`${import.meta.dirname}/container.process.test-support.ts`, told],
    {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "inherit",
      // A thing of this computer that no job may be told.
      env: { KALFA_CI_CANARY: "canary-of-the-host" },
      extendEnv: true,
      // Also one that was stopped.
      forceKillAfter: "1 second",
    },
  );
  // By the mark this test's file gives its containers, whatever happened before.
  const mark = createHash("sha256")
    .update(JSON.stringify([builds]))
    .digest("hex")
    .slice(0, 40);
  const ours = ({ configuration }: { readonly configuration: typeof labeled.configuration.Type }) =>
    configuration.labels["kalfa.ci.builds"] === mark;
  const containers = Effect.map(by("list", "--all", "--format", "json"), (text) =>
    Schema.decodeUnknownSync(Listed)(text).filter(ours),
  );
  // Each is there before its container, and may stay after it.
  const left = (kind: "volume" | "network") =>
    Effect.map(by(kind, "list", "--format", "json"), (text) =>
      Schema.decodeUnknownSync(Labeled)(text).filter(ours),
    );
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      // Each by itself: a host that was just killed may have had one of them removed already.
      for (const { id } of yield* containers)
        yield* Effect.ignoreCause(by("delete", "--force", id));
      for (const kind of ["volume", "network"] as const)
        for (const { id } of yield* left(kind)) yield* Effect.ignoreCause(by(kind, "delete", id));
    }).pipe(Effect.ignoreCause),
  );
  /** Whether the host took everything away. It does so one after the other: the container, its volume, its network. */
  const cleaned = Effect.map(Effect.all([containers, left("volume"), left("network")]), (all) =>
    all.every((found) => found.length === 0),
  );

  const database = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(builds, { timeout: 5_000 })),
    (db) => Effect.sync(() => db.close()),
  );
  const project = yield* Layer.build(client(fromNodeSqlite(database), new Set([commit])));
  const on = <A, E>(call: Effect.Effect<A, E, BuildHost | Local.Builds>) =>
    Effect.provideContext(call, project);
  const read = (of: Start) =>
    on(Local.Builds.use((all) => Effect.map(all.read(of), Option.getOrThrow)));
  const until = <A>(
    what: string,
    ask: Effect.Effect<A | undefined | false>,
    pause: Duration.Input = "100 millis",
  ) =>
    Effect.gen(function* () {
      for (;;) {
        const answer = yield* ask;
        if (answer) return answer;
        yield* Effect.sleep(pause);
      }
    }).pipe(
      Effect.timeoutOrElse({
        duration: "60 seconds",
        orElse: () =>
          Effect.die(
            new Error(
              `waited too long for ${what}: ${JSON.stringify(database.prepare("SELECT evidence FROM builds").all())}`,
            ),
          ),
      }),
    );
  return { host, containers, cleaned, database, until, on, read };
});

it.live.runIf(able)(
  "R1 R2 R3 R4 R6 R7 scenario: each job has the commit's own files and nothing of this computer, and what it did outlives its host",
  () =>
    Effect.gen(function* () {
      const root = yield* folder;
      const { repo, git, commit } = repository(root);
      mkdirSync(join(repo, "folder"));
      const files = {
        ".gitattributes": "hidden.txt export-ignore\n*.txt text eol=crlf\n",
        "hidden.txt": "left out of an archive\n",
        "folder/plain": "one\ntwo\n",
        "folder/with space": "",
        run: "#!/bin/sh\n",
      };
      for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
      chmodSync(join(repo, "run"), 0o755);
      symlinkSync("folder/plain", join(repo, "link"));
      const first = commit("first");
      writeFileSync(join(repo, "folder/plain"), "another\n");
      expect(commit("second")).not.toBe(first);
      writeFileSync(join(repo, "folder/plain"), "not committed\n");

      const { host, containers, cleaned, until, on, read } = yield* scene({
        root,
        repo,
        commit: first,
        jobs: { files: FILES, seen: SEEN, slow: SLOW, listen: LISTEN, clean: CLEAN },
      });
      // One build for each long job, so all of them run side by side and none waits for another.
      const buildOf = (id: string, ...names: Arr.NonEmptyReadonlyArray<string>) =>
        new Start({
          build: buildFor(RequestId.make(id)),
          commit: first,
          jobs: Arr.map(names, (name) => JobName.make(name)),
        });
      const work = buildOf("one", "slow");
      const lost = buildOf("two", "listen");
      const canceled = buildOf("three", "clean");
      const short = buildOf("four", "files", "seen");
      for (const { build, commit: of, jobs: names } of [work, lost, canceled, short])
        yield* on(BuildHost.use((all) => all.start(build, of, names)));
      const containerOf = (job: string, file = "began") =>
        until(
          `${file} in the container of ${job}`,
          Effect.gen(function* () {
            const found = (yield* containers).find(
              ({ configuration }) => configuration.labels["kalfa.ci.job"] === job,
            );
            if (!found) return undefined;
            const began = yield* Effect.exit(
              Effect.tryPromise(() =>
                exec(tool, [
                  "exec",
                  "--user",
                  "1000",
                  found.id,
                  "/usr/bin/test",
                  "-e",
                  `/session/${file}`,
                ]),
              ),
            );
            return began._tag === "Success" ? found : undefined;
          }),
        );

      const one = yield* host;
      const slow = yield* containerOf("slow");
      const listen = yield* containerOf("listen");
      const clean = yield* containerOf("clean");

      // As the job's own user, in the container of a job that runs.
      const attempt = (address: string, port: number) =>
        by(
          "exec",
          "--user",
          "1000",
          slow.id,
          "/usr/bin/bash",
          "-c",
          TRY,
          "try",
          address,
          String(port),
        );
      const server = yield* Effect.acquireRelease(
        Effect.callback<ReturnType<typeof createServer>>((resume) => {
          const it = createServer((socket) => socket.end("in\n"));
          it.listen(0, "0.0.0.0", () => resume(Effect.succeed(it)));
        }),
        (it) => Effect.sync(() => it.close()),
      );
      const address = server.address();
      if (address === null || typeof address === "string") return yield* Effect.die("no port");
      const [mine] = slow.status.networks;
      const [theirs] = listen.status.networks;
      if (!mine || !theirs) return yield* Effect.die("a running container has a network");
      const other = theirs.ipv4Address.split("/")[0] ?? "";
      const reached = yield* Effect.all(
        [
          attempt(mine.ipv4Gateway, address.port),
          attempt(theirs.ipv4Gateway, address.port),
          attempt(other, 7070),
        ],
        { concurrency: 3 },
      );
      expect(reached.join(""), "this computer by two addresses, and another job").not.toContain(
        "in",
      );
      // Not by a program of this computer: a Mac has no `timeout`, and its bash is elsewhere.
      const outside = yield* Effect.callback<string>((resume) => {
        const socket = connect({ host: mine.ipv4Gateway, port: address.port, timeout: 3_000 });
        socket.once("data", (said) => resume(Effect.succeed(String(said))));
        socket.once("timeout", () => resume(Effect.succeed("nothing")));
        socket.once("error", (error) => resume(Effect.succeed(error.message)));
        return Effect.sync(() => socket.destroy());
      });
      expect(outside, "this computer does answer there").toBe("in\n");
      expect(
        yield* by(
          "exec",
          "--user",
          "1000",
          listen.id,
          "/usr/bin/bash",
          "-c",
          TRY,
          "try",
          "127.0.0.1",
          "7070",
        ),
        "and so does the job",
      ).toContain("got:in");

      yield* on(
        BuildHost.use((all) =>
          Effect.flatMap(read(canceled), ({ state }) => Effect.orDie(all.cancel(state))),
        ),
      );
      yield* containerOf("clean", "cleaning");

      // No time to do anything after.
      yield* one.kill({ killSignal: "SIGKILL" });
      expect((yield* read(work)).state._tag).toBe("HostRunning");
      const word = `word-${process.pid}-${Date.now()}`;
      yield* by(
        "exec",
        "--user",
        "1000",
        slow.id,
        "/usr/bin/bash",
        "-c",
        'echo "$0" > /session/mark; : > /session/go',
        word,
      );
      yield* by("exec", "--user", "1000", clean.id, "/usr/bin/touch", "/session/go");
      yield* Effect.sleep("1 second");
      yield* by("delete", "--force", listen.id);

      yield* host;
      const done = yield* until(
        "the end of the build",
        Effect.map(Effect.orDie(read(work)), (saved) => saved.state._tag === "HostEnded" && saved),
      );
      expect(done.outcomes).toEqual({ slow: { _tag: "Exited", code: 3 } });
      expect(done.logs?.[JobName.make("slow")], "the same container, once").toBe(`saw ${word}\n`);
      const tree = git("ls-tree", "-r", first).replace(/^(\d+) blob (\w+)\t/gm, "$1 $2 ");
      expect(tree).toContain(" hidden.txt");
      const quick = yield* until(
        "the end of the short jobs",
        Effect.map(Effect.orDie(read(short)), (saved) => saved.state._tag === "HostEnded" && saved),
      );
      expect(quick.outcomes).toEqual({
        files: { _tag: "Exited", code: 0 },
        seen: { _tag: "Exited", code: 0 },
      });
      expect(quick.actual).toBe(first);
      const inside = quick.logs?.[JobName.make("files")] ?? "";
      expect(inside.split("\n").toSorted()).toEqual([...tree.split("\n"), first, ""].toSorted());
      const seen = quick.logs?.[JobName.make("seen")] ?? "";
      expect(seen).toMatch(/^1000\n\/session\/work\n/);
      expect(seen).toContain("mountinfo");
      expect(seen).not.toContain("canary-of-the-host");
      expect(seen).not.toContain(root);
      expect(seen).not.toContain(realpathSync(import.meta.dirname));
      expect(seen).not.toContain(process.env["HOME"]);

      const cut = yield* until(
        "the end of the canceled build",
        Effect.map(
          Effect.orDie(read(canceled)),
          (saved) => saved.state._tag !== "HostRunning" && saved,
        ),
      );
      expect(cut, "a job that was cut short is no verdict").toMatchObject({
        state: { _tag: "HostCanceled" },
        outcomes: { clean: { _tag: "Exited", code: 0 } },
        logs: { clean: expect.stringContaining("half done") },
      });

      const unknown = yield* until(
        "the note of the lost job",
        Effect.map(Effect.orDie(read(lost)), (saved) => saved.note && saved),
      );
      expect(unknown).toMatchObject({
        note: { _tag: "ResultLost", job: "listen" },
        outcomes: {},
        state: { _tag: "HostRunning" },
      });
      yield* on(BuildHost.use((all) => all.cancel(unknown.state)));
      yield* until(
        "the cancel",
        Effect.map(Effect.orDie(read(lost)), ({ state }) => state._tag === "HostCanceled"),
      );
      yield* until("the end of every container, volume and network", cleaned);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  120_000,
);

/** The one start of the container that a program is in: its machine's, and its first process's. */
const PLACE = 'echo "$(cat /proc/sys/kernel/random/boot_id) $(cut -d " " -f 22 /proc/1/stat)"';
/** Says how often it ran on its volume, and where. */
const counted = (wait: string) =>
  `cd ..; echo ran >> runs; ${wait}; echo "$(wc -l < runs) $(${PLACE})"; : > over; exit 3`;
const CUTS = ["accepted", "container made", "files going in", "start saved", "job over"] as const;

// Plants: leave a claimed build alone; give a job whose start was saved a new container; leave its container there
// at the end; kill the host too late; let it read the end of the job first.
it.live.runIf(able)(
  "R1 R2 R6 scenario: a host killed at each step of a job leaves what the next one needs, and the job runs once and gives its own end",
  () =>
    Effect.gen(function* () {
      const root = yield* folder;
      const { repo, commit } = repository(root);
      // Large enough that the files take a while to go in.
      writeFileSync(join(repo, "large"), randomBytes(16 * 1024 * 1024));
      const first = commit("first");
      yield* Effect.forEach(
        CUTS,
        (cut) =>
          Effect.gen(function* () {
            const place = join(root, cut);
            mkdirSync(place);
            const waits = cut === "job over";
            const { host, containers, cleaned, database, until, on, read } = yield* scene({
              root: place,
              repo,
              commit: first,
              jobs: { job: counted(waits ? "until [ -e go ]; do sleep 0.05; done" : "sleep 1") },
            });
            const name = JobName.make("job");
            const build = new Start({
              build: buildFor(RequestId.make("one")),
              commit: first,
              jobs: [name],
            });
            yield* on(BuildHost.use((all) => all.start(build.build, first, [name])));
            /** What the file says of the job's start, once a host took the build. */
            const launch = Effect.sync(() => {
              const known = database
                .prepare("SELECT 1 FROM sqlite_schema WHERE name='launches'")
                .get();
              const row = known && database.prepare("SELECT start FROM launches").get();
              return row && { start: row["start"] };
            });
            const inside = (id: string, ...args: ReadonlyArray<string>) =>
              Effect.option(
                Effect.tryPromise(() => exec(tool, ["exec", "--user", "1000", id, ...args])),
              );
            /** Whether the job's container has this file. */
            const has = (file: string) =>
              Effect.gen(function* () {
                const [found] = yield* containers;
                return (
                  found !== undefined &&
                  Option.isSome(yield* inside(found.id, "/usr/bin/test", "-e", `/session/${file}`))
                );
              });

            const one = yield* host;
            const often = "5 millis";
            if (cut === "accepted") yield* until("a claim", launch, often);
            if (cut === "container made")
              yield* until(
                "a container",
                Effect.map(containers, (all) => all.length > 0),
                often,
              );
            if (cut === "files going in") yield* until("the folder", has("work/.git"), often);
            if (cut === "start saved")
              yield* until(
                "a start",
                Effect.map(launch, (row) => typeof row?.start === "string"),
                often,
              );
            if (waits) {
              yield* until("the job", has("runs"));
              // It can read nothing from here on, so the job ends before the host does and nobody has its end.
              process.kill(one.pid, "SIGSTOP");
              const [found] = yield* containers;
              if (found) yield* inside(found.id, "/usr/bin/touch", "/session/go");
              yield* until("the end of the job", has("over"));
            }
            yield* one.kill({ killSignal: "SIGKILL" });

            // The case is reached only if the file and the container say so.
            const saved = (yield* launch)?.start;
            const [found] = yield* containers;
            const began = cut === "start saved" || waits;
            const seen = {
              start: typeof saved === "string",
              container: found !== undefined,
              files: yield* has("work/.git"),
              over: yield* has("over"),
              outcomes: (yield* read(build)).outcomes,
            };
            expect(seen, cut).toEqual({
              start: began,
              container: cut !== "accepted",
              // The host goes on for a moment after its container is seen.
              files: cut === "container made" ? seen.files : cut !== "accepted",
              over: waits,
              outcomes: {},
            });
            if (!began) expect(yield* has("runs"), `${cut}: nothing ran yet`).toBe(false);
            const where =
              found && began ? yield* inside(found.id, ...script(PLACE)) : Option.none();

            yield* host;
            const done = yield* until(
              "the end of the build",
              Effect.map(
                Effect.orDie(read(build)),
                (now) => now.state._tag !== "HostRunning" && now,
              ),
            );
            expect(done, cut).toMatchObject({
              state: { _tag: "HostEnded" },
              outcomes: { job: { _tag: "Exited", code: 3 } },
            });
            const log = done.logs?.[name] ?? "";
            expect(log, `${cut}: once`).toMatch(/^1 \S+ \d+\n$/);
            if (began)
              expect(log, `${cut}: in the container of its start`).toBe(
                `1 ${Option.getOrThrow(where).stdout}`,
              );
            yield* until("the end of the container, its volume and its network", cleaned);
          }).pipe(Effect.scoped),
        { concurrency: "unbounded", discard: true },
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  120_000,
);
