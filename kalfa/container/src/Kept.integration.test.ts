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

import { able, image, tool } from "./Image.test-support.ts";
import {
  type Containers,
  type Guest,
  Job,
  type JobState,
  make,
  Spec,
  type Start,
} from "./index.ts";
import { Told } from "./Kept.test-support.ts";

const exec = promisify(execFile);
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
const place = Effect.gen(function* () {
  const containers = yield* make({ tool, stopWait: Duration.seconds(1) });
  const spec = Spec.make({
    name: `kalfa-kept-${process.pid}-${++names}`,
    labels: { "kalfa.test": `kept-${process.pid}` },
    image,
    size: "1G",
    cpus: 1,
    memory: "256M",
    tmp: "16M",
  });
  yield* Effect.addFinalizer(() => Effect.orDie(containers.remove(spec)));
  yield* containers.make(spec);
  return { containers, spec, name: spec.name };
});
const nothing = () => Effect.void;
/** A container that is kept, and its start. */
const keep = Effect.fnUntraced(function* (
  ready: (guest: Guest) => Effect.Effect<unknown> = nothing,
) {
  const at = yield* place;
  const { start } = yield* at.containers.keep(at.spec, ready);
  return { ...at, start, ...at.containers.kept(at.spec, start) };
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

law("K1 a job whose starter is killed at any moment runs once and gives its own exit and log", () =>
  Effect.gen(function* () {
    const runs = runsFor({ fast: 6, full: 12 });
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
      kill: KILLS[at % KILLS.length]!,
      // Each way to be killed meets both ways to end at full depth.
      end: (at + Math.floor(at / KILLS.length)) % 2 === 0 ? exited(one.code) : signaled(one.signal),
      // Every byte there is, so a log is never taken for text.
      output: Buffer.from(
        Array.from(
          { length: Math.ceil(one.bytes * SIZES[at % SIZES.length]!) },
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
            if (state._tag === "Idle") yield* Effect.exit(after.run(Job.make({ command, bytes })));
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

law("K3 a program cannot read, change or fake a job's result, or end its keeper", () =>
  Effect.gen(function* () {
    const fake = yield* passed;
    const forms = [...(Object.keys(BEFORE) as Array<keyof typeof BEFORE>), "a watcher" as const];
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
            return expect((yield* as(1000, name, "/usr/bin/cat", "/session/count")).ok).toBe(false);
          }
          const text = Buffer.from(fake[1]!, "hex").toString("latin1");
          const state = yield* settled(look);
          expect(state, form).toMatchObject({ _tag: "Ended", status: exited(code) });
          expect(state._tag === "Ended" && Buffer.from(state.log).toString("latin1"), form).toBe(
            `${text}\nmarks 1, root's seen, got \n`,
          );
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
law("K4 a job that takes all it can get still gives its own exit and the end of its log", () =>
  Effect.gen(function* () {
    const kinds = Object.keys(GREEDY);
    const drawn = yield* draw(
      { code: Code, bytes: Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 9000 })) },
      runsFor({ fast: kinds.length, full: kinds.length * 2 }),
    );
    yield* each(
      [
        ...drawn.map(({ code, bytes }, at) => {
          const kind = kinds[at % kinds.length]!;
          const [script, log, wait = Duration.seconds(1)] = GREEDY[kind]!;
          return {
            kind,
            command: bash(`${script}; exit ${code}`),
            bytes,
            end: exited(code),
            log: log(bytes),
            wait,
          };
        }),
        ...(
          [
            ["takes all memory", ["/usr/bin/perl", "-e", 'push @all, "x" x 1e6 while 1']],
            // Each of these is smaller than the keeper, so by size alone the keeper would go first.
            [
              "fills the memory with small programs",
              bash("while :; do /usr/bin/sleep 1000 & done 2> /dev/null"),
            ],
          ] as const
        ).map(([kind, command]) => ({
          kind,
          command,
          bytes: 100,
          end: signaled("SIGKILL"),
          log: "",
          wait: Duration.seconds(1),
        })),
      ],
      ({ kind, command, bytes, end, log, wait }) =>
        Effect.gen(function* () {
          const { look, run: begin } = yield* keep();
          yield* begin(Job.make({ command, bytes, wait }));
          expect(told(yield* settled(look)), kind).toEqual({ ...end, log });
        }),
    );
    // What a child goes on to print has no end, so of this log only the length is known.
    yield* each(drawn.slice(0, 1), ({ code, bytes }) =>
      Effect.gen(function* () {
        const { look, run: begin } = yield* keep();
        yield* begin(Job.make({ command: bash(`/usr/bin/yes & exit ${code}`), bytes }));
        const state = yield* settled(look);
        expect(state).toMatchObject({ _tag: "Ended", status: exited(code) });
        expect(state._tag === "Ended" && state.log.length).toBe(bytes);
      }),
    );
  }),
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
      const outer = yield* ChildProcessSpawner.ChildProcessSpawner;
      const without = ChildProcessSpawner.make((command) =>
        outer.spawn(
          ChildProcess.isStandardCommand(command)
            ? ChildProcess.make(
                command.command,
                command.args.map((arg) =>
                  String(arg).replaceAll("/usr/sbin/nft", "/usr/bin/false"),
                ),
                command.options,
              )
            : command,
        ),
      );
      const broken = yield* make({ tool }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, without),
      );
      expect((yield* Effect.flip(broken.kept(spec, start).look)).reason).toBe("failed");
      expect(told(yield* look)).toBe("Idle");
    }),
  ),
);

quick(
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
          ],
          ["does not listen", `trap '' TERM; echo up; ${wait}`, signaled("SIGKILL"), "up\n"],
          [
            "has a child that does not listen",
            `(trap '' TERM; ${wait}) & echo up; ${wait}`,
            signaled("SIGTERM"),
            "up\n",
          ],
        ] as const,
        ([kind, script, end, log]) =>
          Effect.gen(function* () {
            const { name, look, stop, run: begin } = yield* keep();
            // Before there is a job, a stop changes nothing.
            yield* stop;
            expect(told(yield* look)).toBe("Idle");
            yield* begin(Job.make({ command: bash(`${COUNT}; ${script}`), bytes: 100 }));
            while ((yield* file(name, "/session/count")) === "") yield* Effect.sleep("50 millis");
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

quick(
  "K10 a job does not start when /tmp has no room for its result, and is never said to run",
  () =>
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
            // With the room back the same start takes the job: nothing of the first try is in its way.
            yield* as(1000, name, "/usr/bin/rm", "/tmp/all");
            yield* containers.kept(spec, start).run(job);
            expect(told(yield* settled(look))).toEqual({ ...exited(0), log: "" });
            expect(yield* file(name, "/session/count")).toBe("ran\n");
          }),
      );
    }),
);
