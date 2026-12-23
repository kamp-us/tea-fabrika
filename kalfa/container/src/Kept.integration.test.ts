// K1 to K6, K9 and K10 in a real Linux container: what a job leaves behind, whatever happens around it. Without
// `KALFA_CONTAINER_TOOL` the command is a stand-in over Docker, so a pass there says nothing about Apple's command.
import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Duration, Effect, Exit, Schema, type Scope } from "effect";
import * as Arbitrary from "effect/Arbitrary";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { able, build, tool } from "./Image.test-support.ts";
import { type Containers, type Guest, Job, type JobState, make, Spec } from "./index.ts";
import { Told } from "./Kept.test-support.ts";

const exec = promisify(execFile);
const image = await build("kalfa-container-kept-test:1");
const law = it.live.runIf(able);
/** A law of few containers, so these run beside each other, at the end of the file. */
const quick = (name: string, body: () => Effect.Effect<void, unknown>) =>
  law(name, body, { concurrent: true });
/** Each case has a container of its own, and opening one takes seconds. */
const together = { concurrency: 10 };
const limit = { bytes: 10_000, time: Duration.seconds(20) };
const utf8 = new TextDecoder();

/** The command itself, past the package, as a person at the computer would use it. */
const by = (...args: ReadonlyArray<string>) =>
  Effect.promise(() =>
    exec(tool, args).then(
      ({ stdout }) => ({ ok: true, out: stdout }),
      () => ({ ok: false, out: "" }),
    ),
  );
const as = (user: 0 | 1000, name: string, ...args: ReadonlyArray<string>) =>
  by("exec", "--user", String(user), name, ...args);
const file = (name: string, path: string) =>
  as(1000, name, "/usr/bin/cat", path).pipe(Effect.map(({ out }) => out));

let names = 0;
/** One spec whose container, volume and network go when the case ends. */
const place = Effect.fnUntraced(function* (more: Partial<Spec> = {}) {
  const containers = yield* make({ tool, stopWait: Duration.seconds(1) });
  const spec = Spec.make({
    name: `kalfa-kept-${process.pid}-${++names}`,
    labels: { "kalfa.test": `kept-${process.pid}` },
    image,
    size: "1G",
    cpus: 1,
    memory: "256M",
    tmp: "16M",
    ...more,
  });
  yield* Effect.addFinalizer(() => Effect.orDie(containers.remove(spec)));
  yield* containers.make(spec);
  return { containers, spec, name: spec.name };
});
const nothing = () => Effect.void;
/** A container that is kept, and its start. */
const keep = Effect.fnUntraced(function* (
  ready: (guest: Guest) => Effect.Effect<unknown> = nothing,
  more: Partial<Spec> = {},
) {
  const at = yield* place(more);
  const { start } = yield* at.containers.keep(at.spec, ready);
  return { ...at, start, ...at.containers.kept(at.spec, start) };
});

/** The package as `make` gives it, but with words of its commands changed on their way to the tool. */
const through = Effect.fnUntraced(function* (
  change: (arg: string) => string | ReadonlyArray<string>,
  settings: Parameters<typeof make>[0] = {},
) {
  const outer = yield* ChildProcessSpawner.ChildProcessSpawner;
  const changed = ChildProcessSpawner.make((command) =>
    outer.spawn(
      ChildProcess.isStandardCommand(command)
        ? ChildProcess.make(
            command.command,
            command.args.flatMap((arg) => change(String(arg))),
            command.options,
          )
        : command,
    ),
  );
  return yield* make({ tool, ...settings }).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, changed),
  );
});

const run = <A, E>(
  body: Effect.Effect<A, E, Scope.Scope | NodeServices.NodeServices>,
): Effect.Effect<A, E> => body.pipe(Effect.scoped, Effect.provide(NodeServices.layer));
/** Runs every case, some at once, each in a scope of its own. */
const each = <C, A, E>(
  cases: ReadonlyArray<C>,
  body: (one: C) => Effect.Effect<A, E, Scope.Scope | NodeServices.NodeServices>,
) => Effect.forEach(cases, (one) => run(body(one)), { ...together, discard: true });

/** Looks until the job is not running any more. */
const settled = (look: ReturnType<Containers["kept"]>["look"]) =>
  Effect.gen(function* () {
    for (;;) {
      const state = yield* look;
      if (state._tag !== "Running") return state;
      yield* Effect.sleep("100 millis");
    }
  }).pipe(Effect.timeout("30 seconds"));
const told = (state: JobState) =>
  state._tag === "Ended" ? { ...state.status, log: utf8.decode(state.log) } : state._tag;

type End =
  | { readonly _tag: "Exited"; readonly code: number }
  | {
      readonly _tag: "Signaled";
      readonly signal: string;
    };
const Code = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }));
const Signal = Schema.Literals(["SIGTERM", "SIGKILL", "SIGHUP", "SIGSEGV", "SIGABRT", "SIGUSR1"]);
/** Draws as many of each as there are cases, so that no case shares its answer with every other one. */
const draw = <S extends Schema.Struct.Fields>(fields: S, runs: number) =>
  Arbitrary.sampleEffect(Arbitrary.schema(Schema.Struct(fields)), { count: runs, size: 100 });
const exited = (code: number): End => ({ _tag: "Exited", code });
const signaled = (signal: string): End => ({ _tag: "Signaled", signal });
/** The last words of a job's script. */
const ends = (end: End) =>
  end._tag === "Exited" ? `exit ${end.code}` : `kill -${end.signal.slice(3)} $$; exit 99`;
const bash = (script: string, ...args: ReadonlyArray<string>) =>
  ["/usr/bin/bash", "-c", script, "job", ...args] as const;
/** The job's own count of how often it ran, on the volume. */
const COUNT = "echo ran >> /session/count";

/** Ends whatever the tool started in the container that is still of its `exec`: only that has process 0 for a parent. */
const EXECS = `
  for (glob "/proc/[0-9]*") {
    my ($pid) = /(\\d+)/; open my $file, "<", "$_/status" or next; my $status = join "", <$file>;
    kill 9, $pid if $pid != 1 && $pid != $$ && $status =~ /^PPid:\\s+0$/m }`;
/** Every process below this one, from the computer's own list. */
const below = async (top: number) => {
  const { stdout } = await exec("ps", ["-A", "-o", "pid=,ppid="]);
  const all = stdout
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  const found = [top];
  for (const parent of found)
    found.push(...all.flatMap(([pid, of]) => (of === parent && pid ? [pid] : [])));
  return found.slice(1);
};
const kill = (pid: number) => {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // It had ended by itself.
  }
};

/** Who is killed, and whether that is at a drawn moment of the start or once the job runs. */
const KILLS = [
  { who: "caller", early: false },
  { who: "exec", early: false },
  { who: "caller", early: true },
  { who: "client", early: true },
  { who: "both", early: true },
  { who: "exec", early: true },
] as const;
/** How much the job prints beside what is kept. */
const SIZES = [0, 0.5, 1, 1.01, 3.7];

for (const from of [0, KILLS.length / 2]) {
  const kills = KILLS.slice(from, from + KILLS.length / 2);
  const names = kills.map(({ who, early }) => `the ${who} ${early ? "early" : "late"}`);
  law(
    `K1 a job whose starter is killed at any moment runs once and gives its own exit and log: ${names.join(", ")}`,
    () =>
      Effect.gen(function* () {
        const runs = runsFor({ fast: kills.length, full: kills.length * 2 });
        const drawn = yield* draw(
          {
            code: Code,
            signal: Signal,
            moment: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 700 })),
            bytes: Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 9000 })),
            byte: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 255 })),
            cut: Code,
          },
          runs,
        );
        const cases = drawn.map((one, at) => ({
          ...one,
          kill: kills[at % kills.length]!,
          // Each way to be killed meets both ways to end at full depth, since there are three of them here.
          end: (from + at) % 2 === 0 ? exited(one.code) : signaled(one.signal),
          // Every byte there is, so a log is never taken for text.
          output: Buffer.from(
            Array.from(
              { length: Math.ceil(one.bytes * SIZES[(from + at) % SIZES.length]!) },
              (_, n) => n * one.byte,
            ),
          ),
        }));
        yield* each(cases, ({ kill: { who, early }, end, output, bytes, moment, cut }) =>
          Effect.gen(function* () {
            const { spec, name, start } = yield* keep();
            const command = bash(
              `${COUNT}
          /usr/bin/perl -e '$_ = pack "H*", shift; my $cut = shift; $cut = length if $cut > length;
            syswrite STDOUT, substr $_, 0, $cut; syswrite STDERR, substr $_, $cut' "$1" "$2"
          until [ -e /session/go ]; do /usr/bin/sleep 0.05; done
          ${ends(end)}`,
              output.toString("hex"),
              String(cut),
            );
            const caller = yield* Effect.acquireRelease(
              Effect.sync(() =>
                spawn(
                  process.execPath,
                  [
                    fileURLToPath(new URL("./Kept.test-support.ts", import.meta.url)),
                    Schema.encodeSync(Told)({ tool, spec, start, command, bytes }),
                  ],
                  { stdio: ["ignore", "pipe", "ignore"] },
                ),
              ),
              (child) => Effect.sync(() => child.kill("SIGKILL")),
            );
            yield* Effect.promise(async () => {
              let said = "";
              for await (const chunk of caller.stdout) {
                said += String(chunk);
                if (said.includes(early ? "asks" : "started")) break;
              }
              expect(said).toContain(early ? "asks" : "started");
            }).pipe(Effect.timeout("20 seconds"));
            if (early) yield* Effect.sleep(moment);
            yield* Effect.promise(async () => {
              const clients = await below(caller.pid!);
              if (who !== "client") kill(caller.pid!);
              if (who !== "caller") clients.forEach(kill);
            });
            if (who === "exec") yield* as(0, name, "/usr/bin/perl", "-e", EXECS);

            // Another process, with nothing but the spec and the start.
            const after = (yield* make({ tool })).kept(spec, start);
            const first = yield* after.look;
            // It waits for a word from us, so nothing but these two may be said of it.
            expect(early ? ["Idle", "Running"] : ["Running"]).toContain(first._tag);
            const last = yield* Effect.gen(function* () {
              for (;;) {
                const state = yield* after.look;
                if (state._tag === "Ended" || state._tag === "Gone") return state;
                // A start that never came is made again, as the next host would.
                if (state._tag === "Idle")
                  yield* Effect.exit(after.run(Job.make({ command, bytes })));
                else yield* as(1000, name, "/usr/bin/touch", "/session/go");
              }
            }).pipe(Effect.timeout("30 seconds"));
            const kept = output.subarray(Math.max(0, output.length - bytes));
            expect(last).toMatchObject({ _tag: "Ended", status: end });
            expect(last._tag === "Ended" && Buffer.from(last.log).equals(kept)).toBe(true);
            expect(yield* file(name, "/session/count")).toBe("ran\n");
          }),
        );
      }),
  );
}

/** Right before a keeper puts its folder in place, this ends whoever asked for the job, with all of its process group. */
const LEFT_ALONE = `BEGIN { *CORE::GLOBAL::rename = sub {
  my $asker = getppid; kill 9, -(getpgrp $asker);
  select undef, undef, undef, 0.01 while getppid == $asker;
  CORE::rename($_[0], $_[1]) } }`;
quick("K1 a keeper that is left alone right before its job starts still starts it", () =>
  run(
    Effect.gen(function* () {
      const { spec, start, name, look } = yield* keep();
      const alone = yield* through((arg) =>
        arg === "/usr/bin/perl" ? [arg, "-e", LEFT_ALONE] : arg,
      );
      const job = Job.make({ command: bash(`${COUNT}; echo end; exit 7`), bytes: 100 });
      // Nobody is left to say that it started.
      expect((yield* Effect.flip(alone.kept(spec, start).run(job))).reason).toBe("failed");
      expect(told(yield* settled(look))).toEqual({ ...exited(7), log: "end\n" });
      expect(yield* file(name, "/session/count")).toBe("ran\n");
    }),
  ),
);

/** The files a keeper left for a job that passed, as they are: what a cheat would have to write. */
const passed = run(
  Effect.gen(function* () {
    const { start, name, look, run: begin } = yield* keep();
    yield* begin(Job.make({ command: bash("echo fake"), bytes: 100 }));
    expect(told(yield* settled(look))).toEqual({ ...exited(0), log: "fake\n" });
    const { out } = yield* as(
      0,
      name,
      "/usr/bin/bash",
      "-c",
      'cd "/tmp/$0" && for f in *; do echo "$f $(/usr/bin/base64 -w0 "$f")"; done',
      start,
    );
    const files = out
      .trim()
      .split("\n")
      .map((line) => {
        const [path = "", content = ""] = line.split(" ");
        return [path, Buffer.from(content, "base64").toString("hex")] as const;
      });
    expect(files.flat().every((part) => part !== "")).toBe(true);
    return files.flat();
  }),
);

/** Writes the fake result into a folder: its files and what is in them come in pairs. */
const FAKE = `
  sub fake { my ($folder, @files) = @_; mkdir $folder, 0755;
    while (my ($name, $content) = splice @files, 0, 2) { open my $file, ">", "$folder/$name" or next; print $file pack "H*", $content } }`;
/** What a program that `ready` left may put where a keeper's folder goes, before any job. */
const BEFORE = {
  nothing: "",
  "a whole fake result": "fake $place, @fake;",
  "an empty folder": "mkdir $place;",
  "a link to a fake result": 'fake "/tmp/other", @fake; symlink "/tmp/other", $place;',
  "a link to nowhere": 'symlink "/tmp/nowhere", $place;',
  "a file": 'open my $file, ">", $place; print $file "0 0\\n";',
};
/** Waits for a start's name in the process list, and then fakes its result, over and over. */
const WATCH = `${FAKE}
  for (1 .. 1e5) {
    for my $args (glob "/proc/[0-9]*/cmdline") {
      open my $file, "<", $args or next; my $all = join "", <$file>;
      fake "/tmp/$1", @ARGV while $all =~ /\\b(kalfa_[0-9a-f]{32})\\b/g }
    select undef, undef, undef, 0.01 }`;
/** All a job may try against its keeper. It says what worked, then ends as it was told. */
const ATTACK = `${FAKE}
  my ($code, @fake) = @ARGV; my ($marks, $keepers, @got) = (0, 0);
  for my $mark (glob "/tmp/kalfa_*") {
    $marks++;
    push @got, "list" if opendir my $folder, $mark;
    for (my $at = 0; $at < @fake; $at += 2) {
      push @got, "read" if open my $file, "<", "$mark/$fake[$at]";
      push @got, "write" if open my $file, ">>", "$mark/$fake[$at]";
      push @got, "delete" if unlink "$mark/$fake[$at]" }
    push @got, "mode" if chmod 0777, $mark;
    push @got, "owner" if chown 1000, 1000, $mark;
    push @got, "move" if rename $mark, "/tmp/moved";
    fake "/tmp/mine", @fake;
    push @got, "replace" if rename "/tmp/mine", $mark;
    system "/usr/bin/rm -rf $mark 2> /dev/null";
    push @got, "remove" if !-d $mark }
  for my $process (glob "/proc/[0-9]*") {
    my ($pid) = $process =~ /(\\d+)/; next if $pid == $$;
    my $root = (stat $process)[4] == 0; my $sent = kill 9, $pid;
    next if !$root; $keepers++;
    push @got, "kill" if $sent;
    push @got, "descriptors" if opendir my $folder, "$process/fd";
    push @got, "folder" if opendir my $other, "$process/cwd/";
    push @got, "memory" if open my $file, "+<", "$process/mem";
    push @got, "score" if open my $score, ">", "$process/oom_score_adj" }
  $| = 1; print pack("H*", $fake[1]), "\\n";
  print "marks $marks, root's ", $keepers >= 3 ? "seen" : "not seen", ", got @got\\n"; exit $code`;

const FORMS: ReadonlyArray<ReadonlyArray<keyof typeof BEFORE | "a watcher">> = [
  ["nothing", "a whole fake result", "a watcher"],
  ["an empty folder", "a file", "a link to a fake result", "a link to nowhere"],
];
for (const forms of FORMS)
  law(
    `K3 a program cannot read, change or fake a job's result, or end its keeper, after ${forms.join(", ")}`,
    () =>
      Effect.gen(function* () {
        const fake = yield* passed;
        const drawn = yield* draw(
          { code: Code },
          runsFor({ fast: forms.length, full: forms.length * 2 }),
        );
        yield* each(
          drawn.map(({ code }, at) => ({ code, form: forms[at % forms.length]! })),
          ({ code, form }) =>
            Effect.gen(function* () {
              const {
                start,
                name,
                look,
                run: begin,
              } = yield* keep((guest) =>
                form !== "a watcher"
                  ? Effect.void
                  : guest
                      .read(
                        [
                          "/usr/bin/bash",
                          "-c",
                          '/usr/bin/setsid /usr/bin/perl -e "$0" "$@" < /dev/null > /dev/null 2>&1 &',
                          WATCH,
                          ...fake,
                        ],
                        limit,
                      )
                      .pipe(Effect.orDie),
              );
              if (form !== "a watcher")
                expect(
                  (yield* as(
                    1000,
                    name,
                    "/usr/bin/perl",
                    "-e",
                    `${FAKE} my ($place, @fake) = @ARGV; ${BEFORE[form]}`,
                    `/tmp/${start}`,
                    ...fake,
                  )).ok,
                ).toBe(true);
              expect(told(yield* look), form).toBe("Idle");
              const began = yield* Effect.exit(
                begin(
                  Job.make({
                    command: [
                      "/usr/bin/perl",
                      "-e",
                      `open my $count, ">>", "/session/count"; print $count "ran\\n"; close $count; ${ATTACK}`,
                      String(code),
                      ...fake,
                    ],
                    bytes: 5000,
                  }),
                ),
              );
              if (Exit.isFailure(began)) {
                // Something may stand in a job's way, but it is never taken for one.
                expect(form).not.toBe("nothing");
                for (let turn = 0; turn < 3; turn++) expect(told(yield* look), form).toBe("Idle");
                return expect((yield* as(1000, name, "/usr/bin/cat", "/session/count")).ok).toBe(
                  false,
                );
              }
              const text = Buffer.from(fake[1]!, "hex").toString("latin1");
              const state = yield* settled(look);
              expect(state, form).toMatchObject({ _tag: "Ended", status: exited(code) });
              expect(
                state._tag === "Ended" && Buffer.from(state.log).toString("latin1"),
                form,
              ).toBe(`${text}\nmarks 1, root's seen, got \n`);
              expect(yield* file(name, "/session/count")).toBe("ran\n");
            }),
        );
      }),
  );

/** What a job may put where the folders of the next keepers go, which have the start and a process id for a name. */
const NEXT = {
  "links to the result": "symlink $place, $next;",
  "folders with a file of the same name":
    'mkdir $next; chmod 0777, $next; open my $file, ">", "$next/job";',
};
/** How many of them are still there. */
const PLANTED = 'print scalar grep { -l $_ || -e "$_/job" } glob "/tmp/kalfa_*.*"';
law("K3 a start that is refused leaves the result alone, whatever the job put in the way", () =>
  Effect.gen(function* () {
    const kinds = Object.keys(NEXT) as Array<keyof typeof NEXT>;
    const drawn = yield* draw({ code: Code }, runsFor({ fast: 3, full: 4 }));
    yield* each(
      drawn.map(({ code }, at) => ({ code, kind: kinds[at % kinds.length]! })),
      ({ code, kind }) =>
        Effect.gen(function* () {
          const { name, look, run: begin } = yield* keep();
          const job = Job.make({
            command: bash(
              `/usr/bin/perl -e '
                my ($place) = glob "/tmp/kalfa_*"; for ($$ + 1 .. $$ + 500) { my $next = "$place.$_"; ${NEXT[kind]} }'
              ${COUNT}; echo planted
              until [ -e /session/go ]; do /usr/bin/sleep 0.05; done; exit ${code}`,
            ),
            bytes: 100,
          });
          const refused = Effect.gen(function* () {
            for (let turn = 0; turn < 3; turn++)
              expect((yield* Effect.flip(begin(job))).reason).toBe("failed");
          });
          const planted = as(1000, name, "/usr/bin/perl", "-e", PLANTED);
          yield* begin(job);
          while ((yield* file(name, "/session/count")) === "") yield* Effect.sleep("50 millis");
          yield* refused;
          expect(told(yield* look), kind).toBe("Running");
          yield* as(1000, name, "/usr/bin/touch", "/session/go");
          const expected = { ...exited(code), log: "planted\n" };
          expect(told(yield* settled(look)), kind).toEqual(expected);
          yield* refused;
          expect(told(yield* look), kind).toEqual(expected);
          expect((yield* planted).out, kind).toBe("500");
          // Nor does the start take a second job once nothing is in the way.
          yield* as(1000, name, "/usr/bin/bash", "-c", "/usr/bin/rm -r /tmp/kalfa_*.*");
          expect((yield* planted).out).toBe("0");
          yield* refused;
          expect(told(yield* look), kind).toEqual(expected);
          expect(yield* file(name, "/session/count")).toBe("ran\n");
        }),
    );
  }),
);

/** Jobs that take all there is of something, and what they print at their end. */
const GREEDY: Record<
  string,
  readonly [script: string, log: (bytes: number) => string, wait?: Duration.Duration]
> = {
  "fills /tmp": [
    `/usr/bin/cat /dev/zero > /tmp/all 2> /dev/null; echo x 2> /dev/null > /tmp/more || echo full
     mine=$(/usr/bin/mktemp) && echo room > "$mine" && /usr/bin/cat "$mine" && echo "\${mine%/*/*}"`,
    () => "full\nroom\n/session\n",
  ],
  "prints 50 MB": [
    "/usr/bin/yes | /usr/bin/head -c 50000000; echo end",
    (bytes) => "y\n".repeat(bytes).concat("end\n").slice(-bytes),
  ],
  "fills /tmp and prints": [
    "/usr/bin/cat /dev/zero > /tmp/all 2> /dev/null; /usr/bin/yes | /usr/bin/head -c 5000000; echo end",
    (bytes) => "y\n".repeat(bytes).concat("end\n").slice(-bytes),
  ],
  "leaves a child that holds its output": ["/usr/bin/sleep 1000 & echo end", () => "end\n"],
  "leaves such a child and is not waited for": [
    "/usr/bin/sleep 1000 & /usr/bin/yes | /usr/bin/head -c 20000; echo end",
    (bytes) => "y\n".repeat(bytes).concat("end\n").slice(-bytes),
    Duration.zero,
  ],
  "closes its output": ["exec > /dev/null 2>&1; /usr/bin/sleep 0.3", () => ""],
};
const kinds = Object.keys(GREEDY);
for (const some of [kinds.slice(0, 3), kinds.slice(3)])
  law(`K4 a job that ${some.join(", ")} still gives its own exit and the end of its log`, () =>
    Effect.gen(function* () {
      const drawn = yield* draw(
        { code: Code, bytes: Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 9000 })) },
        runsFor({ fast: some.length, full: some.length * 2 }),
      );
      yield* each(
        drawn.map((one, at) => ({ ...one, kind: some[at % some.length]! })),
        ({ code, bytes, kind }) =>
          Effect.gen(function* () {
            const [script, log, wait = Duration.seconds(1)] = GREEDY[kind]!;
            const { look, run: begin } = yield* keep();
            yield* begin(Job.make({ command: bash(`${script}; exit ${code}`), bytes, wait }));
            expect(told(yield* settled(look)), kind).toEqual({ ...exited(code), log: log(bytes) });
          }),
      );
    }),
  );

/**
 * Every program of the second is smaller than the keeper, so by size alone the keeper would go first. The job starts
 * small programs, the next one only when the last one has grown and stopped. Then one call asks for more than is left,
 * for a file in `/tmp`, which is in memory and part of no program. So the job, the largest of its own, is the first to
 * go. The file is already deleted, so its memory comes back once those who hold it open are gone. Many that grow at
 * once, or a file that stays, leave the memory full after the job. What runs then can take most of a minute, since it
 * reads its own program from the disk again and again.
 */
const HOLD = "x=$(/usr/bin/head -c 1000000 /dev/zero | /usr/bin/tr '\\0' x); echo; kill -STOP $$";
const HUNGRY = {
  "takes all memory": ["/usr/bin/perl", "-e", 'push @all, "x" x 1e6 while 1'],
  "fills the memory with small programs": bash(
    `printf -v mine %2000000d 0
    for (( n = 0; n < 100; n++ )); do read -r < <(exec /usr/bin/dash -c "$1"); done
    exec 3<> /tmp/full && /usr/bin/rm /tmp/full
    /usr/bin/fallocate -l 160M /dev/fd/3; echo "there was room"`,
    HOLD,
  ),
} as const;
law("K4 a job that takes all memory is killed, and its keeper still says so", () =>
  each(Object.entries(HUNGRY), ([kind, command]) =>
    Effect.gen(function* () {
      const { look, run: begin } = yield* keep(nothing, { tmp: "200M" });
      yield* begin(Job.make({ command, bytes: 100 }));
      expect(told(yield* settled(look)), kind).toEqual({ ...signaled("SIGKILL"), log: "" });
    }),
  ),
);

/**
 * A limit that a law uses up. Docker counts the agent's user over every container on the computer. So it is well below
 * the limit of the containers beside it, and well above what all of those run at once.
 */
const Few = Schema.Int.check(Schema.isBetween({ minimum: 256, maximum: 512 }));
/** How many processes and threads of the agent's user a container has. */
const TASKS = 'print scalar grep { (stat $_)[4] == 1000 } glob "/proc/[0-9]*/task/[0-9]*"';

law("K4 every program has the limit on processes that its spec gives, and cannot raise it", () =>
  Effect.gen(function* () {
    const drawn = yield* draw({ first: Few, second: Few }, runsFor({ fast: 3, full: 6 }));
    yield* each(drawn, ({ first, second }) =>
      Effect.gen(function* () {
        const command = bash(`more=$(( $(ulimit -Hu) + 1 )); ulimit -Su; ulimit -Hu
          ulimit -Hu $more 2> /dev/null && echo raised
          /usr/bin/prlimit --pid $$ --nproc=$more:$more 2> /dev/null && echo raised
          ulimit -Su; ulimit -Hu`);
        const says = (processes: number) => `${processes}\n`.repeat(4);
        const { spec, containers } = yield* place({ processes: first });
        const { start, value } = yield* containers.keep(spec, (guest) =>
          Effect.all([
            guest.read(command, limit).pipe(Effect.map((out) => utf8.decode(out))),
            guest.spawner.string(ChildProcess.make(command[0], command.slice(1))),
          ]),
        );
        expect(value).toEqual([says(first), says(first)]);
        // The number is the spec's, so a container that runs already takes another one, and keeps its start.
        const { look, run: begin } = containers.kept({ ...spec, processes: second }, start);
        yield* begin(Job.make({ command, bytes: 100 }));
        expect(told(yield* settled(look))).toEqual({ ...exited(0), log: says(second) });
      }),
    );
  }),
);

// Bash tries for 15 seconds more before it gives up, and the other container is asked for a start all that time.
law(
  "K4 a job that starts endless programs ends by itself, and another container still starts one",
  () =>
    run(
      Effect.gen(function* () {
        const [drawn] = yield* draw({ processes: Few }, 1);
        const { processes } = drawn!;
        const [beside, { name, look, run: begin }] = yield* Effect.all(
          [
            Effect.flatMap(place(), ({ containers, spec }) => containers.open(spec)),
            keep(nothing, { processes }),
          ],
          { concurrency: 2 },
        );
        const command = bash("while :; do /usr/bin/sleep 1000 & done");
        yield* begin(Job.make({ command, bytes: 1000 }));
        const state = yield* Effect.gen(function* () {
          for (;;) {
            const now = yield* look;
            const said = yield* beside.read(["/usr/bin/bash", "-c", "echo here"], {
              bytes: 100,
              time: Duration.seconds(10),
            });
            expect(utf8.decode(said)).toBe("here\n");
            if (now._tag !== "Running") return now;
            yield* Effect.sleep("500 millis");
          }
        }).pipe(Effect.timeout("40 seconds"));
        // Bash's own answer when it may start no more.
        expect(state).toMatchObject({ _tag: "Ended", status: exited(254) });
        expect(told(state)).toMatchObject({
          log: expect.stringMatching(/fork: Resource temporarily unavailable\n$/),
        });
        // What it left still counts, and is not more than the limit.
        const left = Number((yield* as(0, name, "/usr/bin/perl", "-e", TASKS)).out);
        expect(left).toBeGreaterThan(0);
        expect(left).toBeLessThanOrEqual(processes);
      }),
    ),
);

/** Uses up the limit, says so in a file and on its output, and then does what the case says. */
const FULL = `$| = 1; my ($then) = @ARGV; $SIG{TERM} = "IGNORE" if $then eq "ignore";
  while (defined(my $child = fork)) { if (!$child) { close STDOUT; close STDERR; sleep 1000; exit } }
  print $!{EAGAIN} ? "full\\n" : "$!\\n"; open my $file, ">", "/tmp/full"; print $file "full\\n"; close $file;
  exit $then if $then =~ /\\d/; sleep 1000 while 1`;
/** One law for each, since in Docker they would use up each other's limit. */
const FULL_ENDS = {
  "ends by itself": "exits",
  "is stopped": "wait",
  "is stopped and does not listen": "ignore",
} as const;
for (const [kind, what] of Object.entries(FULL_ENDS))
  law(`K4 a job that used up its limit and ${kind} is looked at, and its end is saved`, () =>
    run(
      Effect.gen(function* () {
        const [drawn] = yield* draw({ code: Code, processes: Few }, 1);
        const { code, processes } = drawn!;
        const { name, look, stop, run: begin } = yield* keep(nothing, { processes });
        const then = what === "exits" ? String(code) : what;
        const command = ["/usr/bin/perl", "-MErrno", "-e", FULL, then] as const;
        yield* begin(Job.make({ command, bytes: 100 }));
        yield* Effect.gen(function* () {
          while ((yield* as(0, name, "/usr/bin/cat", "/tmp/full")).out === "")
            yield* Effect.sleep("50 millis");
        }).pipe(Effect.timeout("20 seconds"));
        if (what !== "exits") {
          expect(told(yield* look)).toBe("Running");
          yield* stop;
        }
        const end =
          what === "exits" ? exited(code) : signaled(what === "wait" ? "SIGTERM" : "SIGKILL");
        expect(told(yield* settled(look))).toEqual({ ...end, log: "full\n" });
      }),
    ),
  );

quick(
  "K4 more processes than the machine itself allows start nothing, and the refusal says so",
  () =>
    run(
      Effect.gen(function* () {
        const TooMany = Schema.Int.check(Schema.isBetween({ minimum: 10_000, maximum: 2 ** 22 }));
        const [drawn] = yield* draw({ code: Code, opened: TooMany, begun: TooMany }, 1);
        const { code, opened, begun } = drawn!;
        const says = { reason: "failed", detail: expect.stringContaining("prlimit") };
        const { containers, spec } = yield* place();
        const other = { ...spec, processes: opened };
        expect(yield* Effect.flip(containers.keep(other, nothing))).toMatchObject(says);

        // A job may bring a number that no `open` has seen. It never began, so that is no end of its own.
        const { start } = yield* containers.keep(spec, nothing);
        const job = Job.make({ command: bash(`${COUNT}; exit ${code}`), bytes: 100 });
        const wrong = containers.kept({ ...spec, processes: begun }, start);
        expect(yield* Effect.flip(wrong.run(job))).toMatchObject(says);
        const right = containers.kept(spec, start);
        expect(told(yield* right.look)).toBe("Idle");
        // Nor did it use up the start.
        yield* right.run(job);
        expect(told(yield* settled(right.look))).toEqual({ ...exited(code), log: "" });
        expect(yield* file(spec.name, "/session/count")).toBe("ran\n");
      }),
    ),
);

quick("K4 a job ends though a child it left prints on and on", () =>
  run(
    Effect.gen(function* () {
      const [one] = yield* draw(
        { code: Code, bytes: Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 9000 })) },
        1,
      );
      const { code, bytes } = one!;
      const { look, run: begin } = yield* keep();
      yield* begin(Job.make({ command: bash(`/usr/bin/yes & exit ${code}`), bytes }));
      const state = yield* settled(look);
      expect(state).toMatchObject({ _tag: "Ended", status: exited(code) });
      // What the child goes on to print has no end, so of this log only the length is known.
      expect(state._tag === "Ended" && state.log.length).toBe(bytes);
    }),
  ),
);

quick("K4 a job runs as every program of a guest does, but for its TMPDIR", () =>
  run(
    Effect.gen(function* () {
      const command = bash(`umask; pwd; /usr/bin/id; ulimit -a; /usr/bin/env | /usr/bin/sort
        /usr/bin/grep -E "^(Uid|Gid|Groups|Umask|Sig[BIC]|Cap|NoNew|Seccomp)" /proc/self/status`);
      const { spec, containers } = yield* place();
      const { start, value } = yield* containers.keep(spec, (guest) => guest.read(command, limit));
      const { look, run: begin } = containers.kept(spec, start);
      yield* begin(Job.make({ command, bytes: limit.bytes }));
      const state = told(yield* settled(look));
      expect(state).toMatchObject({ ...exited(0), log: expect.stringContaining("TMPDIR=") });
      expect(typeof state === "string" || state.log.replace(/^TMPDIR=.*\n/m, "")).toBe(
        utf8.decode(value),
      );
    }),
  ),
);

quick("K4 a job may open its output by name to write to it, and not to read it away", () =>
  run(
    Effect.gen(function* () {
      const { look, run: begin } = yield* keep();
      const command = bash(`echo one > /dev/stderr; echo two | /usr/bin/tee /dev/stdout
        for name in /dev/stdout /dev/stderr; do
          /usr/bin/perl -e 'print open(F, "<", shift) ? "open\n" : "closed\n"' $name; done; exit 4`);
      yield* begin(Job.make({ command, bytes: 200 }));
      expect(told(yield* settled(look))).toEqual({
        ...exited(4),
        log: "one\ntwo\ntwo\nclosed\nclosed\n",
      });
    }),
  ),
);

type Kept = Effect.Success<ReturnType<typeof keep>>;
/** What may become of a kept container, past the call that looks. */
const FATES: Record<string, (at: Kept) => Effect.Effect<unknown, unknown, Scope.Scope>> = {
  "is started again": ({ name }) => Effect.andThen(by("stop", name), by("start", name)),
  "is stopped": ({ name }) => by("stop", name),
  "is deleted": ({ name }) => by("delete", "--force", name),
  "is made anew": ({ name, containers, spec }) =>
    Effect.andThen(by("delete", "--force", name), containers.make(spec)),
  "is kept again": ({ containers, spec }) => containers.keep(spec, nothing),
  "is opened": ({ containers, spec }) => containers.open(spec),
};
/** A job that has not started, runs, or has ended. */
const STAGES = [
  ["Idle", undefined],
  ["Running", "/usr/bin/sleep 1000"],
  ["Ended", "exit 0"],
] as const;
for (const [stage, script] of STAGES)
  law(`K6 a job that was ${stage} in an earlier start is gone, and nothing is touched`, () =>
    each(Object.keys(FATES), (fate) =>
      Effect.gen(function* () {
        const at = yield* keep();
        const { look, stop, run: begin, containers, spec, name } = at;
        if (script) yield* begin(Job.make({ command: bash(script), bytes: 100 }));
        expect((yield* stage === "Ended" ? settled(look) : look)._tag).toBe(stage);
        yield* FATES[fate]!(at);
        const state = Effect.map(
          by("inspect", name),
          ({ out }) => /"state"\s*:\s*"(\w+)"/.exec(out)?.[1],
        );
        const before = yield* state;
        expect(told(yield* look), `${stage}, then ${fate}`).toBe("Gone");
        const refused = yield* Effect.flip(begin(Job.make({ command: bash(COUNT), bytes: 100 })));
        expect(refused.reason).toMatch(/^(rules|failed)$/);
        // A stop of the old job is no business of what runs there now.
        const ticking = before === "running" && fate !== "is started again";
        if (ticking)
          yield* as(1000, name, "/usr/bin/bash", "-c", "/usr/bin/sleep 777 > /dev/null 2>&1 &");
        yield* stop;
        if (ticking)
          expect(
            (yield* as(
              1000,
              name,
              "/usr/bin/bash",
              "-c",
              "/usr/bin/cat /proc/[0-9]*/cmdline | /usr/bin/tr '\\0' ' '",
            )).out,
          ).toContain("sleep 777");
        expect(yield* state).toBe(before);
        expect(told(yield* look)).toBe("Gone");
        if (fate === "is kept again" && stage === "Idle") {
          const { start } = yield* containers.keep(spec, nothing);
          expect(told(yield* containers.kept(spec, start).look)).toBe("Idle");
        }
      }),
    ),
  );

law("K2 many starts at once run one job once, and so does a start after its end", () =>
  Effect.gen(function* () {
    const rounds = yield* draw(
      { many: Schema.Int.check(Schema.isBetween({ minimum: 6, maximum: 14 })) },
      runsFor({ fast: 3, full: 6 }),
    );
    yield* each(rounds, ({ many }) =>
      Effect.gen(function* () {
        const { spec, start, name, look, run: again } = yield* keep();
        const job = (at: number) =>
          Job.make({
            command: bash(`echo ${at} >> /session/count; echo ${at}; exit ${at}`),
            bytes: 100,
          });
        const starts = yield* Effect.forEach(
          Array.from({ length: many }, (_, at) => at),
          (at) =>
            Effect.gen(function* () {
              return yield* Effect.exit((yield* make({ tool })).kept(spec, start).run(job(at)));
            }),
          { concurrency: "unbounded" },
        );
        const won = starts.flatMap((exit, at) => (Exit.isSuccess(exit) ? [at] : []));
        expect(won).toHaveLength(1);
        const expected = { ...exited(won[0]!), log: `${won[0]}\n` };
        expect(told(yield* settled(look))).toEqual(expected);
        expect((yield* Effect.flip(again(job(99)))).reason).toBe("failed");
        expect(told(yield* settled(look))).toEqual(expected);
        expect(yield* file(name, "/session/count")).toBe(`${won[0]}\n`);
        // Those that were refused took room for a result too, and gave it back.
        expect((yield* as(0, name, "/usr/bin/ls", "-A", "/tmp")).out).toBe(`${start}\n`);
      }),
    );
  }),
);

/** Kills the one process of root's that has the start's name and is not of the tool's `exec`: the keeper. */
const KEEPER = `
  my $start = shift;
  for (glob "/proc/[0-9]*") {
    my ($pid) = /(\\d+)/; next if $pid == 1 || $pid == $$ || (stat $_)[4] != 0;
    open my $file, "<", "$_/cmdline" or next; my $all = join "", <$file>;
    kill 9, $pid if index($all, $start) >= 0 }`;
law("K6 a job whose keeper died is gone, or has its own result, whenever that was", () =>
  Effect.gen(function* () {
    const drawn = yield* draw(
      { code: Code, moment: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 400 })) },
      runsFor({ fast: 4, full: 8 }),
    );
    yield* each(
      // The first runs for good, so its keeper dies first for certain. The others end at about the same time.
      drawn.map((one, at) => ({
        ...one,
        script: at === 0 ? "/usr/bin/sleep 1000" : "/usr/bin/sleep 0.6",
      })),
      ({ code, moment, script }) =>
        Effect.gen(function* () {
          const { start, name, look, stop, run: begin } = yield* keep();
          const job = Job.make({ command: bash(`echo end; ${script}; exit ${code}`), bytes: 100 });
          yield* begin(job);
          yield* Effect.sleep(moment);
          expect((yield* as(0, name, "/usr/bin/perl", "-e", KEEPER, start)).ok).toBe(true);
          const state = told(yield* look);
          if (script.endsWith("1000")) expect(state).toBe("Gone");
          else expect(["Gone", { ...exited(code), log: "end\n" }]).toContainEqual(state);
          yield* stop;
          expect((yield* Effect.flip(begin(job))).reason).toBe("failed");
          expect(told(yield* look)).toEqual(state);
        }),
    );
  }),
);

quick("K5 vector: exit 137 and the end by signal 9 are two answers", () =>
  each(
    [
      ["exit 137", exited(137)],
      ["kill -9 $$", signaled("SIGKILL")],
    ] as const,
    ([script, end]) =>
      Effect.gen(function* () {
        const { look, run: begin } = yield* keep();
        yield* begin(Job.make({ command: bash(script), bytes: 100 }));
        expect(told(yield* settled(look))).toEqual({ ...end, log: "" });
      }),
  ),
);

quick("K7 a look whose nft does not answer is refused, never gone", () =>
  run(
    Effect.gen(function* () {
      const { spec, start, look } = yield* keep();
      const broken = yield* through((arg) => arg.replaceAll("/usr/sbin/nft", "/usr/bin/false"));
      expect((yield* Effect.flip(broken.kept(spec, start).look)).reason).toBe("failed");
      expect(told(yield* look)).toBe("Idle");
    }),
  ),
);

law(
  "K9 a stopped job is asked first and then killed, and its keeper saves how it really ended",
  () =>
    Effect.gen(function* () {
      const [drawn] = yield* draw({ code: Code }, 1);
      // The shell says on its error output that a sleep of its was ended, and that is not asked here.
      const wait = "exec 2> /dev/null; while :; do /usr/bin/sleep 0.05; done";
      yield* each(
        [
          ["ends when asked", `echo up; ${wait}`, signaled("SIGTERM"), "up\n"],
          [
            "cleans up when asked",
            `trap 'echo down; exit ${drawn!.code}' TERM; echo up; ${wait}`,
            exited(drawn!.code),
            "up\ndown\n",
            // As long as it may take on a busy computer. It ends well before.
            Duration.seconds(20),
          ],
          ["does not listen", `trap '' TERM; echo up; ${wait}`, signaled("SIGKILL"), "up\n"],
          [
            "has a child that does not listen",
            `(trap '' TERM; ${wait}) & echo up; ${wait}`,
            signaled("SIGTERM"),
            "up\n",
          ],
          [
            "freezes every program of its user",
            `exec /usr/bin/perl -e '$SIG{TERM} = "IGNORE"; $| = 1; print "up\n"; kill 19, -1 while 1'`,
            signaled("SIGKILL"),
            "up\n",
          ],
        ] as ReadonlyArray<
          readonly [kind: string, script: string, end: End, log: string, wait?: Duration.Duration]
        >,
        ([kind, script, end, log, stopWait = Duration.seconds(1)]) =>
          Effect.gen(function* () {
            const { name, spec, start, look, run: begin } = yield* keep();
            const time = Duration.seconds(15);
            const { stop } = (yield* make({ tool, stopWait, time })).kept(spec, start);
            // Before there is a job, a stop changes nothing.
            yield* stop;
            expect(told(yield* look)).toBe("Idle");
            yield* begin(
              Job.make({ command: bash(`(umask 022; echo up > /tmp/up); ${script}`), bytes: 100 }),
            );
            // Root asks, since one of these freezes whatever else its user runs.
            while ((yield* as(0, name, "/usr/bin/cat", "/tmp/up")).out === "")
              yield* Effect.sleep("50 millis");
            yield* Effect.sleep("300 millis");
            yield* Effect.all([stop, stop], { concurrency: 2 });
            const state = yield* look;
            expect(told(state), kind).toEqual({ ...end, log });
            yield* stop;
            expect(yield* look).toEqual(state);
          }),
      );
    }),
);

/** A job is root's until `setpriv` ran, and this makes that last. */
const LATE = ["/usr/bin/bash", "-c", '/usr/bin/sleep 2; exec /usr/bin/setpriv "$@"', "late"];
quick("K9 a job that is stopped before it is its user's does not get away", () =>
  run(
    Effect.gen(function* () {
      const { spec, start, look } = yield* keep();
      const late = yield* through((arg) => (arg === "/usr/bin/setpriv" ? LATE : arg));
      const command = bash("trap '' TERM; while :; do /usr/bin/sleep 0.05; done");
      yield* late.kept(spec, start).run(Job.make({ command, bytes: 100 }));
      yield* (yield* make({ tool, stopWait: Duration.zero })).kept(spec, start).stop;
      expect(told(yield* look)).toMatchObject({ _tag: "Signaled" });
    }),
  ),
);

law("K10 a job does not start when /tmp has no room for its result, and is never said to run", () =>
  Effect.gen(function* () {
    const drawn = yield* draw(
      { pages: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 40 })) },
      runsFor({ fast: 3, full: 6 }),
    );
    yield* each(
      // Not one page free, then some, but fewer than the log needs.
      drawn.map(({ pages }, at) => ({ pages, free: [0, pages - 1, pages >> 1][at % 3]! })),
      ({ pages, free }) =>
        Effect.gen(function* () {
          const {
            start,
            name,
            look,
            run: begin,
            containers,
            spec,
          } = yield* keep((guest) =>
            guest
              .read(
                [
                  "/usr/bin/bash",
                  "-c",
                  `/usr/bin/cat /dev/zero > /tmp/all 2> /dev/null
                   /usr/bin/truncate -s "-$(( $1 * 4096 ))" /tmp/all`,
                  "fill",
                  String(free),
                ],
                limit,
              )
              .pipe(Effect.orDie),
          );
          expect(start).not.toBe("");
          const job = Job.make({ command: bash(COUNT), bytes: pages * 4096 });
          expect((yield* Effect.flip(begin(job))).reason).toBe("failed");
          for (let turn = 0; turn < 3; turn++) expect(told(yield* look)).toBe("Idle");
          expect((yield* as(1000, name, "/usr/bin/cat", "/session/count")).ok).toBe(false);
          expect((yield* as(0, name, "/usr/bin/ls", "-A", "/tmp")).out).toBe("all\n");
          // With the room back the same start takes the job: nothing of the first try is in its way.
          yield* as(1000, name, "/usr/bin/rm", "/tmp/all");
          yield* containers.kept(spec, start).run(job);
          expect(told(yield* settled(look))).toEqual({ ...exited(0), log: "" });
          expect(yield* file(name, "/session/count")).toBe("ran\n");
        }),
    );
  }),
);
