// Session homes in real Linux containers, with both books in files and a perl script as the agent. Without
// `KALFA_CONTAINER_TOOL` the command is a stand-in over Docker, so a pass there says nothing about Apple's command.
//
// The two-job law ends the project's process in the middle of a turn. On Linux it kills it. Elsewhere, or with
// `KALFA_STOP=normal`, it asks it to stop, and `KALFA_STOP=kill` kills it there too. Its output says which one ran.
// With `KALFA_KEEP=1` that law prints the folder of its jobs and leaves it and their containers. With
// `KALFA_KEEP=<that folder>` it goes on with them, as after a restart of the computer, and removes them once it passed. If
// it fails, it leaves them all and says where they are.
import { execFile, spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { inspect, promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { make, Refused, Spec } from "@kalfa/container";
import { able, build, tool } from "@kalfa/container/test/image";
import { Effect, Exit, Schedule, Schema, Scope } from "effect";

import {
  bash,
  BUSY,
  CUT,
  fillOnce,
  type Given,
  Line,
  Order,
  type Session,
  side,
  type Side,
} from "./Mac.process.test-support.ts";
import type { Point } from "./Mac.test-support.ts";

const exec = promisify(execFile);
const keep = process.env["KALFA_KEEP"];
const going = keep !== undefined && keep !== "1";
const image: string = going
  ? JSON.parse(await readFile(join(keep, "world.json"), "utf8")).image
  : await build("kalfa-agents-test:1");
const law = it.live.runIf(able);
const kills =
  (process.env["KALFA_STOP"] ?? (process.platform === "linux" ? "kill" : "normal")) === "kill";

const run = <A, E>(
  body: Effect.Effect<A, E, Scope.Scope | NodeServices.NodeServices>,
): Effect.Effect<A, E> => body.pipe(Effect.scoped, Effect.provide(NodeServices.layer));
/** The command itself, past the package, as a person at the computer would use it. */
const by = (...args: ReadonlyArray<string>) =>
  Effect.promise(() =>
    exec(tool, args).then(
      ({ stdout }) => ({ ok: true, out: stdout }),
      () => ({ ok: false, out: "" }),
    ),
  );
const labeled = (name: string) =>
  Effect.map(by("inspect", name), ({ out }) => ({
    session: /"kalfa\.session"\s*:\s*"([0-9a-f]{64})"/.exec(out)?.[1],
    project: /"kalfa\.project"\s*:\s*"([^"]+)"/.exec(out)?.[1],
  }));
/** Removes these homes. It takes the labels from the names a law gave out, so nothing else on the computer is touched. */
const remove = Effect.fnUntraced(function* (homes: Iterable<{ name: string; digest: string }>) {
  const containers = yield* make({ tool });
  yield* Effect.forEach(
    homes,
    ({ name, digest }) =>
      containers.remove(
        Spec.make({ name, image, labels: { "kalfa.session": digest, "kalfa.project": "p1" } }),
      ),
    { concurrency: 3, discard: true },
  );
});

const eventually = <A>(what: string, look: Effect.Effect<A | false | undefined, unknown>) =>
  Effect.repeat(
    Effect.orElseSucceed(look, () => undefined),
    { until: (found) => !!found, schedule: Schedule.spaced("100 millis") },
  ).pipe(
    Effect.timeoutOrElse({
      duration: "60 seconds",
      orElse: () => Effect.die(new Error("never: " + what)),
    }),
    Effect.map((found) => found as A),
  );
/** All prompts that any conversation of this session holds. */
const prompts = (now: Pick<Side, "home">, session: Session) =>
  Effect.flatMap(now.home(session), (home) => bash(home, "cat /session/conversations/*"));
const word = () => "word" + crypto.randomUUID().replaceAll("-", "");

/**
 * The project's side as a process of its own. It is told what to do over its standard input. It ends with the law that
 * started it, however that one goes.
 */
const program = Effect.fnUntraced(function* (dir: string, at?: Point) {
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL("./Mac.process.test-support.ts", import.meta.url)),
      dir,
      image,
      tool,
      ...(at ? [at] : []),
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  const over = new Promise<number | null>((resolve) => child.once("exit", resolve));
  const running = () => child.exitCode === null && child.signalCode === null;
  /** Its end in the middle of whatever it does. The signal goes to this one child. */
  const cut = Effect.promise(() => {
    if (kills) child.kill("SIGKILL");
    else child.stdin.end();
    return over;
  });
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => (running() ? cut : Effect.void)).pipe(
      Effect.timeoutOrElse({
        duration: "30 seconds",
        orElse: () => Effect.sync(() => console.log(`process ${child.pid} did not stop`)),
      }),
    ),
  );
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = Effect.promise(() => lines.next()).pipe(
    Effect.map(({ value, done }) => {
      if (done) throw new Error("the process ended");
      return Schema.decodeSync(Line)(value);
    }),
    Effect.timeoutOrElse({
      duration: "90 seconds",
      orElse: () => Effect.die(new Error("the process says nothing")),
    }),
  );
  const tell = (session: Session, text: string) =>
    Effect.sync(() => child.stdin.write(Schema.encodeSync(Order)({ ...session, text }) + "\n"));
  return {
    running,
    next,
    ask: (session: Session, text: string) => Effect.andThen(tell(session, text), next),
    /** It gets one prompt, and ends by itself at its point. */
    ended: (session: Session, text: string) =>
      Effect.gen(function* () {
        yield* tell(session, text);
        expect(yield* Effect.promise(() => over), at).toBe(CUT);
      }),
    cut,
    /** Its end once it has nothing more to do. */
    stop: Effect.promise(() => {
      child.stdin.end();
      return over;
    }),
  };
});
/** The homes of these sessions in this folder. */
const named = (dir: string, sessions: readonly Session[]) =>
  Effect.scoped(Effect.map(side(dir, { image, tool }), ({ homeName }) => sessions.map(homeName)));

/** One folder of the project's side, and any number of processes over it. Its homes go when the law ends. */
const desk = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-homes-"))),
    (dir) => Effect.promise(() => rm(dir, { recursive: true })),
  );
  const homes = new Map<string, { name: string; digest: string }>();
  yield* Effect.addFinalizer(() => Effect.orDie(remove(homes.values())));
  const outer = yield* Effect.scope;
  const start = Effect.fnUntraced(function* (given: Partial<Given> = {}) {
    const scope = yield* Scope.fork(outer);
    const now = yield* side(dir, { image, tool, ...given }).pipe(Scope.provide(scope));
    const homeName = (session: Session) => {
      const home = now.homeName(session);
      homes.set(home.name, home);
      return home;
    };
    return {
      ...now,
      homeName,
      send: (session: Session, text: string) => {
        homeName(session);
        return now.send(session, text);
      },
      prompt: (session: Session, text: string) => {
        homeName(session);
        return now.prompt(session, text);
      },
      close: Scope.close(scope, Exit.void),
    };
  });
  /** A process of its own that gets one prompt and ends at its point. */
  const cut = Effect.fnUntraced(function* (at: Point, session: Session) {
    const [home] = yield* named(dir, [session]);
    homes.set(home!.name, home!);
    yield* (yield* program(dir, at)).ended(session, "first");
    return home!;
  });
  return { dir, start, cut };
});
const cuts: ReadonlyArray<Point> = [
  "after making",
  "after make",
  "after began",
  "after open",
  "in fill",
  "after fill",
  "after filled",
  "after the sign-in",
  "at the harness",
  "after opened",
  "after ready",
  "after dispatch",
  "after ended",
];
law(
  "session home S1 a process that ends after any step is followed by one that goes on",
  () =>
    run(
      Effect.forEach(
        cuts,
        (at) =>
          Effect.scoped(
            Effect.gen(function* () {
              const { start, cut } = yield* desk;
              const session = { role: "builder", job: "cut " + at };
              yield* cut(at, session);
              const now = yield* start({ fill: fillOnce });
              const [{ reference }] = now.asked as [Side["asked"][number]];
              const lost = at === "after dispatch";
              expect(yield* now.outcome(reference), at).toBe(lost ? "stuck" : "ended");
              if (lost || at === "after ended") yield* now.reopen(session, reference);
              expect(yield* now.prompt(session, "second"), at).toBe("ended");
              const home = yield* now.home(session);
              const { folder } = now.homeName(session);
              expect(home).toMatchObject({ folder, scratch: "/session/scratch" });
              // Filled again only where the first time was not saved.
              const fills = at === "after fill" ? "xx" : "x";
              expect(yield* bash(home, "pwd; cat mine fills /session/found"), at).toBe(
                `${folder}\n${session.job}${fills}`,
              );
              expect(yield* prompts(now, session), at).toBe(lost ? "second\n" : "first\nsecond\n");
              expect(now.refusals, at).toEqual([]);
            }),
          ),
        { concurrency: 2, discard: true },
      ),
    ),
  300_000,
);

/** Says what a server says, or nothing. */
const HEAR = `timeout 3 bash -c 'exec 3<>"/dev/tcp/$0/$1" && read -r -t 1 x <&3 && echo "in:$x"' "$1" "$2" 2>/dev/null; true`;
const service = (text: string) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const server = createServer((socket) => {
        socket.on("error", () => {});
        socket.end(text + "\n");
      });
      await new Promise<void>((resolve) => server.listen(0, resolve));
      const at = server.address();
      return { server, port: typeof at === "object" && at ? at.port : 0 };
    }),
    ({ server }) => Effect.sync(() => server.close()),
  );

law(
  "session home S2 three roles at once see nothing of each other or of this computer",
  () =>
    run(
      Effect.gen(function* () {
        const { dir, start } = yield* desk;
        const outside = word();
        yield* Effect.promise(() => writeFile(join(dir, "private"), outside));
        // The project's own folder on this computer.
        const folder = join(dir, "project");
        yield* Effect.promise(async () => {
          await mkdir(folder);
          await writeFile(join(folder, "file"), outside);
        });
        const { port } = yield* service(outside);
        const roles = ["planner", "builder", "reviewer"].map((role) => ({
          session: { role, job: "one job" },
          file: word(),
          home: word(),
          talk: word(),
        }));
        const now = yield* start({
          fill: ({ work }, home) => {
            const own = roles.find((one) => one.session.role === work.role)!;
            return Effect.asVoid(
              bash(
                home,
                'read -r a; read -r b; echo "$a" >file; echo "$b" >/session/.own',
                `${own.file}\n${own.home}\n`,
              ),
            );
          },
        });
        const answers = yield* Effect.forEach(
          roles,
          ({ session, talk }) => now.prompt(session, "listen " + talk),
          { concurrency: "unbounded" },
        );
        expect(answers).toEqual(["ended", "ended", "ended"]);
        const guests = yield* Effect.forEach(roles, (role) =>
          Effect.gen(function* () {
            const home = yield* now.home(role.session);
            const { out } = yield* by("inspect", now.homeName(role.session).name);
            const address = /"ipv4Address"\s*:\s*"([\d.]+)/.exec(out)![1]!;
            return { ...role, home: home, own: role.home, address };
          }),
        );
        expect(new Set(guests.map((one) => one.address)).size).toBe(3);
        const addresses = Object.values(networkInterfaces())
          .flatMap((all) => all ?? [])
          .filter((one) => one.family === "IPv4" && !one.internal)
          .map(({ address }) => address);
        const search =
          'cat >/tmp/words; { grep -rlFf /tmp/words / --exclude-dir=proc --exclude-dir=sys --exclude-dir=dev; cat /proc/[0-9]*/{cmdline,environ,comm} | tr "\\0" "\\n" | grep -aFf /tmp/words; } 2>/dev/null | grep -v "^/tmp/words$"; rm /tmp/words';
        yield* Effect.forEach(
          guests,
          (one) =>
            Effect.gen(function* () {
              const others = guests.filter((other) => other !== one);
              const foreign = [
                outside,
                now.owner + "/private",
                dir,
                ...others.flatMap(({ file, own, talk, home }) => [file, own, talk, home.folder]),
              ];
              // The search finds what is there: its own three words.
              const found = (yield* bash(
                one.home,
                search,
                [one.file, one.own, one.talk].join("\n"),
              ))
                .split("\n")
                .filter((path) => path.startsWith("/session/"));
              expect(found).toHaveLength(3);
              expect(yield* bash(one.home, search, foreign.join("\n"))).toBe("");
              for (const { home } of others)
                yield* bash(
                  one.home,
                  'mkdir -p "$1"; echo intruder >"$1/file"; echo intruder >"$1/new"; true',
                  "",
                  home.folder,
                );
              // The agent itself writes to this computer, by the full paths. Each role can do this in its own container alone.
              expect(
                yield* now.prompt(
                  one.session,
                  `run mkdir -p '${folder}'; for path in '${dir}/private' '${folder}/file' '${folder}/new'; do echo intruder >"$path"; done; rm -f '${folder}/file'`,
                ),
              ).toBe("ended");
              const hear = (address: string, at: number) =>
                bash(one.home, HEAR, "", address, String(at));
              // Each listens, and hears itself. Nobody else does.
              expect(yield* hear(one.address, 7000)).toContain(one.talk);
              for (const { address } of others) expect(yield* hear(address, 7000)).toBe("");
              for (const address of addresses) expect(yield* hear(address, port)).toBe("");
            }),
          { concurrency: 3 },
        );
        for (const { home, file } of guests)
          expect(yield* bash(home, "cat file; ls -A")).toBe(`${file}\nfile\n`);
        const texts = [join(dir, "private"), join(folder, "file")].map((path) =>
          readFile(path, "utf8"),
        );
        expect(yield* Effect.promise(() => Promise.all(texts))).toEqual([outside, outside]);
        expect(yield* Effect.promise(() => readdir(folder))).toEqual(["file"]);
        // This computer does hear its own service.
        const { stdout } = yield* Effect.promise(() =>
          exec("bash", ["-c", HEAR, "law", addresses[0]!, String(port)]),
        );
        expect(stdout).toContain(outside);
      }),
    ),
  120_000,
);

law(
  "session home S4 a lost volume is never replaced",
  () =>
    run(
      Effect.gen(function* () {
        yield* Effect.forEach(
          ["in fill", "at the harness"] as const,
          (at) =>
            Effect.scoped(
              Effect.gen(function* () {
                const { start, cut } = yield* desk;
                const session = { role: "builder", job: "lost " + at };
                const { name } = yield* cut(at, session);
                expect((yield* by("delete", "--force", name)).ok).toBe(true);
                expect((yield* by("volume", "delete", name)).ok).toBe(true);
                const now = yield* start();
                yield* eventually(
                  "a refusal",
                  Effect.sync(() => now.refusals.length > 0),
                );
                expect(now.refusals).toEqual([
                  "The agent did not start: its files are gone from this computer. No empty ones were made. Stop the job to end it.",
                ]);
                expect(now.starts).toEqual([]);
                expect((yield* by("volume", "list", "--format", "json")).out).not.toContain(name);
              }),
            ),
          { concurrency: 2 },
        );
      }),
    ),
  120_000,
);

const GIT = "git -c user.name=agent -c user.email=agent@example.invalid -c gc.auto=0";
law(
  "session home S6 a lock that a stop left does not block the next start, and nothing else is removed",
  () =>
    run(
      Effect.gen(function* () {
        const { start } = yield* desk;
        const session = { role: "builder", job: "locks" };
        const plain = { role: "planner", job: "locks" };
        const git: Given["fill"] = ({ work }, home) =>
          work.role === "planner" ? Effect.void : Effect.asVoid(bash(home, "git init -q -b main"));
        const left = `echo yarn >yarn.lock; mkdir -p sub; echo sub >sub/x.lock; ln -s ../yarn.lock .git/link.lock`;
        const locks = `echo x >.git/objects/kept.lock; echo x >.git/index.lock; echo x >.git/HEAD.lock; mkdir -p .git/refs/heads/a; echo x >.git/refs/heads/a/b.lock`;
        let now = yield* start({ fill: git });
        expect(
          yield* now.prompt(
            session,
            `run ${left}; git add -A && ${GIT} commit -qm first && ${locks}; mkdir -p /session/scratch/a && echo x >/session/scratch/a/x && chmod 0 /session/scratch/a`,
          ),
        ).toBe("ended");
        expect(yield* now.prompt(plain, "run echo x >index.lock")).toBe("ended");
        yield* now.close;
        now = yield* start({ fill: git });
        for (const { reference, ...one } of now.asked) yield* now.reopen(one, reference);
        const home = yield* now.home(session);
        expect(
          yield* bash(
            home,
            `find . -name '*.lock' | sort; ls -A /session/scratch; stat -c %a /session/scratch`,
          ),
        ).toBe(
          [
            "./.git/link.lock",
            "./.git/objects/kept.lock",
            "./sub/x.lock",
            "./yarn.lock",
            "700",
            "",
          ].join("\n"),
        );
        expect(yield* bash(yield* now.home(plain), "ls")).toBe("index.lock\n");
        expect(
          yield* now.prompt(session, `run echo two >two; git add two && ${GIT} commit -qm second`),
        ).toBe("ended");
        expect(yield* bash(home, "git log --format=%s")).toBe("second\nfirst\n");

        // Stopped while it commits, over and over.
        for (let round = 1; round <= 12; round++) {
          yield* now.send(
            session,
            `run rm -f ${BUSY}; while echo $RANDOM >>two; do git add two && ${GIT} commit -qm "round ${round}" && git rev-parse HEAD >>/session/done; touch ${BUSY}; done`,
          );
          const own = yield* now.home(session);
          yield* eventually("commits", bash(own, `[ -e ${BUSY} ] && echo yes`));
          yield* Effect.sleep(`${20 + round * 13} millis`);
          yield* now.close;
          now = yield* start({ fill: git });
          const { reference } = now.asked.findLast((one) => one.role === session.role)!;
          expect(["stuck", "ended", "malformed"]).toContain(yield* now.outcome(reference));
          yield* now.reopen(session, reference);
          const check = yield* now.prompt(
            session,
            `run { echo x >>two; git add two && ${GIT} commit -qm "after ${round}" && git fsck --strict --no-progress --no-dangling && git merge-base --is-ancestor "$(tail -n 1 /session/done)" HEAD && echo fine; } >/session/check 2>&1`,
          );
          expect(check).toBe("ended");
          expect(
            yield* bash(yield* now.home(session), "cat /session/check"),
            `round ${round}`,
          ).toBe("fine\n");
        }
      }),
    ),
  300_000,
);

const spelled = (value: string) => [
  value,
  encodeURIComponent(value),
  ...(["base64", "base64url", "hex"] as const).map((format) => Buffer.from(value).toString(format)),
];
law(
  "session home S8 a login stays in its own session",
  () =>
    run(
      Effect.gen(function* () {
        const { dir, start } = yield* desk;
        const secret = "made up/" + word() + "+?";
        // The tool, which also writes down all it is given.
        const spy = join(dir, "tool");
        yield* Effect.promise(async () => {
          await writeFile(
            spy,
            `#!/bin/bash\nprintf '%s\\n' "$*" >>'${dir}/arguments'\nexec '${tool}' "$@"\n`,
          );
          await chmod(spy, 0o755);
        });
        const owners: string[] = [];
        let broken = true;
        const given: Partial<Given> = {
          tool: spy,
          signIn: Effect.fnUntraced(function* (home, { origin, owner }) {
            if (origin.work.role !== "builder") return;
            owners.push(owner);
            yield* bash(home, "umask 077; cat >/session/login", secret);
            if (!broken) return;
            return yield* new Refused({ reason: "failed", detail: "cannot use " + secret });
          }),
        };
        const old = yield* start(given);
        const session = { role: "builder", job: "login" };
        const other = { role: "planner", job: "login" };
        const reference = yield* old.send(session, "first");
        yield* eventually(
          "a refusal",
          Effect.sync(() => old.refusals.length > 0),
        );
        yield* old.close;
        broken = false;
        const now = yield* start(given);
        expect(yield* now.outcome(reference)).toBe("ended");
        expect(yield* now.prompt(other, "first")).toBe("ended");
        // The one who pays, and not the one who asked.
        expect(owners).toEqual([now.owner, now.owner]);
        expect(now.asker).not.toBe(now.owner);
        const find = "cat >/tmp/words; grep -rlFf /tmp/words /session 2>/dev/null; rm /tmp/words";
        expect(yield* bash(yield* now.home(session), find, secret)).toBe("/session/login\n");
        expect(yield* bash(yield* now.home(other), find, spelled(secret).join("\n"))).toBe("");
        yield* now.close;
        const files = yield* Effect.promise(async () =>
          Promise.all((await readdir(dir)).map((name) => readFile(join(dir, name), "latin1"))),
        );
        const shown = [
          ...files,
          inspect([old.failures, now.failures, old.refusals], { depth: null }),
        ].join("\n");
        expect(shown).toContain(now.homeName(session).digest);
        for (const text of spelled(secret)) expect(shown).not.toContain(text);
      }),
    ),
  120_000,
);

law(
  "session home S1 S7 a removal that the tool refused goes on by itself, and nothing of the home is left",
  () =>
    run(
      Effect.gen(function* () {
        const { dir, start } = yield* desk;
        const session = { role: "builder", job: "finished" };
        const other = { role: "planner", job: "finished" };
        const first = yield* start();
        expect(yield* first.prompt(session, "first")).toBe("ended");
        expect(yield* first.prompt(other, "first")).toBe("ended");
        const { name } = first.homeName(session);
        yield* first.close;
        // The tool, which will not delete a container.
        const stuck = join(dir, "tool");
        yield* Effect.promise(async () => {
          await writeFile(stuck, `#!/bin/bash\n[ "$1" = delete ] && exit 1\nexec '${tool}' "$@"\n`);
          await chmod(stuck, 0o755);
        });
        const old = yield* start({ tool: stuck });
        const origin = old.originOf(session);
        expect(yield* old.host.finish(origin)).toEqual({ _tag: "kept", why: "failed" });
        expect(yield* old.host.kept).toHaveLength(2);
        const listed = (what: string) =>
          Effect.map(by(what, "list", "--format", "json"), ({ out }) => out.includes(name));
        expect((yield* by("inspect", name)).ok).toBe(true);
        expect(yield* listed("volume")).toBe(true);
        expect(yield* listed("network")).toBe(true);
        yield* old.close;
        const now = yield* start();
        // Its row is saved a moment after the container went.
        yield* eventually(
          "the end of the removal",
          Effect.map(now.host.kept, (kept) => kept.length === 1),
        );
        expect(yield* now.host.kept).toEqual([now.originOf(other)]);
        expect((yield* by("inspect", name)).ok).toBe(false);
        expect(yield* listed("volume")).toBe(false);
        expect(yield* listed("network")).toBe(false);
        expect(yield* now.host.finish(origin)).toEqual({ _tag: "removed" });
        expect(now.failures).toEqual([]);
        expect((yield* by("inspect", now.homeName(other).name)).ok).toBe(true);
      }),
    ),
  120_000,
);

law(
  "R3 a stopped agent's container, volume and network go, and nothing that somebody else made beside them",
  () =>
    run(
      Effect.gen(function* () {
        const { start } = yield* desk;
        const [ours, taken] = [
          { role: "planner", job: "stopped" },
          { role: "reviewer", job: "stopped" },
        ];
        const old = yield* start();
        for (const session of [ours, taken])
          expect(yield* old.prompt(session, "first")).toBe("ended");
        const [own, other] = [old.homeName(ours), old.homeName(taken)];
        yield* old.close;
        const now = yield* start();
        yield* now.stop;

        /** A container that runs, with a volume and a network of its name, made by hand with these labels. */
        const local = image.split("@")[0]!;
        const kinds = ["container", "volume", "network"] as const;
        const theirs: string[] = [];
        const put = Effect.fnUntraced(function* (
          name: string,
          labels: ReadonlyArray<string>,
          only?: "volume",
        ) {
          const flags = labels.flatMap((label) => ["--label", label]);
          yield* Effect.addFinalizer(() =>
            Effect.gen(function* () {
              yield* by("delete", "--force", name);
              yield* by("volume", "delete", name);
              yield* by("network", "delete", name);
            }),
          );
          theirs.push(name);
          expect((yield* by("volume", "create", ...flags, name)).ok).toBe(true);
          if (only) return;
          expect((yield* by("network", "create", ...flags, name)).ok).toBe(true);
          const made = yield* by(
            "create",
            "--name",
            name,
            ...flags,
            "--volume",
            `${name}:/session`,
            "--network",
            name,
            local,
            "/usr/bin/sleep",
            "infinity",
          );
          expect(made.ok).toBe(true);
          expect((yield* by("start", name)).ok).toBe(true);
        });
        const beside = `kalfa-beside-${process.pid}-`;
        const digest = "d".repeat(64);
        yield* put(beside + "project", [`kalfa.session=${digest}`, "kalfa.project=another"]);
        yield* put(beside + "build", ["kalfa.build=b1"]);
        yield* put(beside + "book", [`kalfa.session=${digest}`, `kalfa.project=${now.project}`]);
        yield* put(beside + "hand", []);
        yield* put(beside + "login", [], "volume");
        // Somebody removed one of our homes, and made something of their own under its exact name.
        const remover = yield* make({ tool });
        const labels = { "kalfa.session": other.digest, "kalfa.project": now.project };
        yield* remover.remove(Spec.make({ name: other.name, image, labels }));
        yield* put(other.name, []);

        /** Which of the three have this name, and whether the container runs. */
        const listed = (name: string) =>
          Effect.gen(function* () {
            const found = yield* Effect.forEach(kinds, (kind) =>
              Effect.map(
                by(
                  ...(kind === "container" ? ["list", "--all"] : [kind, "list"]),
                  "--format",
                  "json",
                ),
                ({ out }) => out.includes(`"${name}"`),
              ),
            );
            const state = (yield* by("inspect", name)).out;
            return { found, runs: /"state"\s*:\s*"running"/.test(state) };
          });
        const before = yield* Effect.forEach(theirs, listed);
        expect(before.map(({ runs }) => runs)).toEqual([true, true, true, true, false, true]);
        expect((yield* listed(own.name)).found).toEqual([true, true, true]);
        const said: unknown[] = [];
        const look = now.host.clear({
          edits: () => Effect.succeed(false),
          say: (left) => Effect.sync(() => void said.push(left)),
        });
        yield* look;
        yield* look;
        expect((yield* listed(own.name)).found).toEqual([false, false, false]);
        expect(yield* Effect.forEach(theirs, listed)).toEqual(before);
        expect(said).toEqual([{ name: other.name, why: "foreign" }]);
        expect(now.failures).toEqual([]);
      }),
    ),
  120_000,
);

const roles = ["planner", "builder", "reviewer"];
const jobs = ["first job", "second job"];

law(
  "session home: the project's process ends with the law that started it, also when that law fails",
  () =>
    run(
      Effect.gen(function* () {
        const { dir } = yield* desk;
        let child: Effect.Success<ReturnType<typeof program>> | undefined;
        const failing = Effect.gen(function* () {
          child = yield* program(dir);
          expect(child.running()).toBe(true);
          return yield* Effect.fail("half way");
        });
        expect(yield* Effect.flip(Effect.scoped(failing))).toBe("half way");
        expect(child!.running()).toBe(false);
      }),
    ),
  60_000,
);

law(
  "session home S9 S11 two jobs in a row, killed in the middle of the second",
  () =>
    run(
      Effect.gen(function* () {
        const dir = going
          ? keep
          : yield* Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-jobs-")));
        const sessions = jobs.flatMap((job) => roles.map((role) => ({ role, job })));
        const homes = yield* named(dir, sessions);
        // Said at once, so a run that fails on the way says where its homes are.
        if (keep === "1") console.log("KALFA_KEEP: the jobs are kept in " + dir);
        else
          yield* Effect.addFinalizer((exit) =>
            Effect.gen(function* () {
              if (going && Exit.isFailure(exit)) {
                const names = homes.map(({ name }) => name).join(" ");
                console.log(`KALFA_KEEP: it failed. The jobs are still in ${dir}, and in ${names}`);
                return;
              }
              yield* Effect.orDie(remove(homes));
              yield* Effect.promise(() => rm(dir, { recursive: true }));
              if (going)
                console.log(`KALFA_KEEP: went on with the jobs in ${dir} and removed them`);
            }),
          );
        const seenFile = join(dir, "conversations.json");
        if (going) {
          // The same computer after a restart: each session goes on in its own conversation.
          const before = JSON.parse(yield* Effect.promise(() => readFile(seenFile, "utf8")));
          const now = yield* program(dir);
          for (const _ of sessions) expect((yield* now.next).outcome).toMatch(/^again /);
          for (const session of sessions)
            expect(yield* now.ask(session, "after a restart")).toEqual({
              ...session,
              outcome: "ended",
              conversations: before[session.job + session.role],
            });
          yield* now.stop;
          return;
        }
        const first = yield* program(dir);
        const [planner, builder, reviewer] = roles.map((role) => ({ role, job: jobs[1]! }));
        const known: Record<string, string> = {};
        const done = Effect.fnUntraced(function* (
          at: Effect.Success<ReturnType<typeof program>>,
          session: Session,
        ) {
          const line = yield* at.ask(session, "work");
          expect(line).toMatchObject({ ...session, outcome: "ended" });
          known[session.job + session.role] ??= line.conversations!;
          expect(line.conversations).toBe(known[session.job + session.role]);
        });
        for (const role of roles) yield* done(first, { role, job: jobs[0]! });
        yield* done(first, planner!);
        expect(yield* first.ask(builder!, `run touch ${BUSY}; sleep 1000`)).toMatchObject({
          outcome: "busy",
        });
        const { name } = homes[4]!;
        yield* first.cut;
        console.log(
          kills
            ? "the project's process was killed with SIGKILL"
            : "the project's process was stopped normally, not killed",
        );
        // A killed process stops nothing: its container still runs the agent.
        if (kills) expect((yield* by("exec", name, "/usr/bin/test", "-e", BUSY)).ok).toBe(true);
        const second = yield* program(dir);
        const again: Record<string, string> = {};
        for (let i = 0; i < 5; i++) {
          const { role, job, outcome } = yield* second.next;
          again[job + "/" + role] = outcome;
        }
        expect(again).toEqual({
          "first job/planner": "again ended",
          "first job/builder": "again ended",
          "first job/reviewer": "again ended",
          "second job/planner": "again ended",
          "second job/builder": "again stuck",
        });
        yield* done(second, builder!);
        yield* done(second, planner!);
        yield* done(second, reviewer!);
        yield* second.stop;
        // One conversation in each of six homes, and each home was filled once, empty, with its own job's files.
        expect(new Set(Object.values(known)).size).toBe(6);
        const look = yield* side(dir, { image, tool }).pipe(
          Effect.flatMap((now) =>
            Effect.forEach(
              sessions,
              (session) =>
                Effect.flatMap(now.home(session), (home) =>
                  bash(home, "cat mine fills /session/found; ls -A"),
                ),
              { concurrency: 3 },
            ),
          ),
          Effect.scoped,
        );
        expect(look).toEqual(sessions.map(({ job }) => `${job}xfills\nmine\n`));
        for (const { name, digest } of homes)
          expect(yield* labeled(name)).toEqual({ session: digest, project: "p1" });
        if (keep === "1") yield* Effect.promise(() => writeFile(seenFile, JSON.stringify(known)));
      }),
    ),
  300_000,
);
