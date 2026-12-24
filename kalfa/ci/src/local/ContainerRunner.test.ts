// The container runner over containers in memory: which container each job gets, in what order it is made, and what is asked of it. The git programs
// it starts on this computer are stand-ins. `ContainerRunner.integration.test.ts` runs the real ones.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import * as Container from "@kalfa/container";
import type { CommitId } from "@kalfa/git/CommitId";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Array as Arr,
  ConfigProvider,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Result,
  Schema,
  Sink,
  Stream,
} from "effect";
import { layerWebCrypto } from "effect/crypto/Digest";
import { ChildProcess, ChildProcessSpawner as Process } from "effect/process";

import {
  asBuildId,
  between,
  buildText,
  commitsFrom,
  HEX,
  ID_CHARS,
  pick,
  text,
  toJob,
} from "../BuildHost.test-support.ts";
import { Trouble } from "../Builds.ts";
import { type ContainerOptions, containerRunner, runnerOver } from "./ContainerRunner.ts";
import * as Local from "./index.ts";
import type { JobKey, Work } from "./JobRunner.ts";

const check = { arbitrary: { runs: runsFor({ fast: 30, full: 300 }) } };
const PACK = new TextEncoder().encode("the pack of the commit");
const options: ContainerOptions = {
  builds: "/data/one/builds.db",
  gitDirectory: "/data/one/repo.git",
  image: `kalfa@sha256:${"a".repeat(64)}`,
  size: "20G",
  cpus: 2,
  memory: "2G",
  processes: 300,
  tmp: "256M",
  stopWait: Duration.seconds(5),
};

/** This computer's own programs: each prints the pack, or fails, unless `says` has another answer. */
const computer = (
  usual = 0,
  printed = PACK,
  says: (
    args: ReadonlyArray<string>,
  ) => { readonly code: number; readonly out: string; readonly err?: string } | undefined = () =>
    undefined,
) => {
  const ran: Array<ReadonlyArray<string>> = [];
  const spawner = Process.make((command) =>
    Effect.sync(() => {
      const args = ChildProcess.isStandardCommand(command)
        ? [command.command, ...command.args.map(String)]
        : [];
      ran.push(args);
      const { code, out, err = "" } = says(args) ?? { code: usual, out: undefined };
      const bytes = (text: string) => new TextEncoder().encode(text);
      const stdout = Stream.make(out === undefined ? printed : bytes(out));
      return Process.makeHandle({
        pid: Process.ProcessId(1),
        exitStatus: Effect.succeed({ _tag: "Exited", code: Process.ExitCode(code) }),
        exitCode: Effect.succeed(Process.ExitCode(code)),
        kill: () => Effect.void,
        isRunning: Effect.succeed(false),
        stdin: Sink.drain,
        stdout,
        stderr: Stream.make(bytes(err)),
        all: stdout,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
  return {
    ran,
    layer: Layer.merge(Layer.succeed(Process.ChildProcessSpawner)(spawner), layerWebCrypto),
  };
};

type Step = "find" | "remove" | "make" | "keep" | "guest" | "run" | "look" | "stop";
const START = Container.Start.make(`kalfa_${"1".repeat(32)}`);
/** All containers of one computer. */
const machine = (
  answer: {
    readonly head: string;
    readonly refuse?: readonly [Step, Container.Refused["reason"]];
  } = {
    head: "",
  },
) => {
  const made = new Map<string, Container.Spec>();
  const steps: Array<{ readonly step: Step; readonly name?: string; readonly args?: unknown }> = [];
  const note = (step: Step, name?: string, args?: unknown) =>
    Effect.suspend(() => {
      steps.push({
        step,
        ...(name !== undefined && { name }),
        ...(args !== undefined && { args }),
      });
      return answer.refuse?.[0] === step
        ? new Container.Refused({ reason: answer.refuse[1], detail: "drawn" })
        : Effect.void;
    });
  const packs: string[] = [];
  const guest = {
    read: (args, _limit, stdin) =>
      Effect.gen(function* () {
        yield* note("guest", undefined, args);
        if (stdin) packs.push(yield* Stream.mkString(Stream.decodeText(stdin)));
        return new TextEncoder().encode(args.includes("rev-parse") ? answer.head + "\n" : "");
      }),
  } as Partial<Container.Guest> as Container.Guest;
  const containers: Container.Containers = {
    find: (labels) =>
      Effect.map(note("find", undefined, labels), () =>
        [...made.values()].filter((spec) =>
          Object.entries(labels).every(([name, value]) => spec.labels[name] === value),
        ),
      ),
    make: (spec) =>
      Effect.andThen(
        note("make", spec.name),
        Effect.sync(() => made.set(spec.name, spec)),
      ),
    open: () => Effect.die("the runner keeps its containers"),
    stop: () => Effect.die("the runner stops the job, not its container"),
    keep: (spec, ready) =>
      Effect.gen(function* () {
        yield* note("keep", spec.name);
        return { start: START, value: yield* ready(guest) };
      }),
    kept: (spec, start) => ({
      run: (job) => note("run", spec.name, [start, job]),
      look: Effect.as(note("look", spec.name, start), { _tag: "Running" } as const),
      stop: note("stop", spec.name, start),
    }),
    remove: (spec) =>
      Effect.andThen(
        note("remove", spec.name),
        Effect.sync(() => {
          made.delete(spec.name);
          return "gone" as const;
        }),
      ),
  };
  return { containers, made, steps, packs };
};

const draw = {
  id: text(ID_CHARS, 1, 200),
  pool: text(HEX, 40, 100),
  name: pick(["check", "constructor", "LiNt", "test.3", "a".repeat(100)]),
};
const keyOf = (id: string, name: string): JobKey => ({
  build: asBuildId(buildText(id)),
  job: toJob(name),
});
const firstOf = (pool: string): CommitId => Arr.getUnsafe(commitsFrom(pool, 1), 0);

// Plants: say the commit that was asked for; keep before `make`; leave what an earlier try made; put the files at the top of the volume.
it.effect.prop(
  "R7 a job's container is made anew with the commit's files, and its commit is what the container says before any program of the job",
  { ...draw, asked: between(0, 1) },
  ({ id, pool, name, asked }) =>
    Effect.gen(function* () {
      const commits = commitsFrom(pool, 2);
      const inside = Arr.getUnsafe(commits, 0);
      const { ran, layer } = computer();
      const { containers, made, steps, packs } = machine({ head: inside });
      const key = keyOf(id, name);
      const runner = yield* runnerOver(containers, options).pipe(Effect.provide(layer));
      const commit = Arr.getUnsafe(commits, asked);
      const answer = yield* runner.prepare(key, commit);
      expect(answer).toEqual({ start: START, actual: inside });
      expect(steps.map(({ step }) => step).join(" ")).toMatch(/^remove make keep( guest){3,}$/);
      const spec = Arr.getUnsafe([...made.values()], 0);
      expect(made.size).toBe(1);
      expect(Schema.is(Container.Spec)(spec)).toBe(true);
      const { size, cpus, memory, processes, tmp, image } = spec;
      expect({ size, cpus, memory, processes, tmp, image }).toEqual({
        size: "20G",
        cpus: 2,
        memory: "2G",
        processes: 300,
        tmp: "256M",
        image: options.image,
      });
      expect(steps.filter(({ name: of }) => of !== undefined && of !== spec.name)).toEqual([]);
      expect(packs, "the files go in as the pack of this computer").toEqual([
        "the pack of the commit",
      ]);
      expect(ran).toHaveLength(1);
      expect(ran[0]).toEqual(expect.arrayContaining([options.gitDirectory, commit]));
      const guest = steps.filter(({ step }) => step === "guest").map(({ args }) => args);
      for (const args of guest) expect(args).not.toContain(options.gitDirectory);
      for (const args of guest)
        expect(JSON.stringify(args), "one folder down").toContain("/session/work");
    }),
  check,
);

// Plants: leave the file out of the name; mark with the build alone; look for every container of kalfa.
it.effect.prop(
  "R6 each job of each project has a container of its own, and one project's host finds only its own",
  { ...draw, more: text(ID_CHARS, 1, 5) },
  ({ id, pool, name, more }) =>
    Effect.gen(function* () {
      const commit = firstOf(pool);
      const { containers, made } = machine({ head: commit });
      const { layer } = computer();
      const over = (builds: string) =>
        runnerOver(containers, { ...options, builds }).pipe(Effect.provide(layer));
      const [one, two] = [yield* over("/data/one/builds.db"), yield* over("/data/two/builds.db")];
      const keys = [keyOf(id, name), keyOf(id, "other"), keyOf(id + more, name)];
      for (const key of keys) yield* one.prepare(key, commit);
      for (const key of keys.slice(0, 2)) yield* two.prepare(key, commit);
      expect(made.size).toBe(5);
      const sorted = (list: ReadonlyArray<JobKey>) =>
        list.map(({ build, job }) => `${build} ${job}`).toSorted();
      expect(sorted(yield* one.left)).toEqual(sorted(keys));
      const [key] = keys;
      if (!key) return;
      yield* two.remove(key);
      expect(sorted(yield* two.left)).toEqual(sorted(keys.slice(1, 2)));
      expect(sorted(yield* one.left), "the other project keeps its own").toEqual(sorted(keys));
      const again = yield* over("/data/one/builds.db");
      yield* again.remove(key);
      expect(sorted(yield* one.left), "a later host finds what an earlier one made").toEqual(
        sorted(keys.slice(1)),
      );
    }),
  check,
);

// Plants: ask for the bytes that are kept and no more; give the job no folder; make the container again before `run`.
it.effect.prop(
  "R1 R2 a started job is reached by its start alone, and nothing restarts its container",
  {
    ...draw,
    bytes: pick([1, 8192, 16 * 1024 * 1024 - 1, 16 * 1024 * 1024, 2 ** 40]),
    wait: between(0, 10),
  },
  ({ id, name, bytes, wait }) =>
    Effect.gen(function* () {
      const { containers, steps } = machine();
      const { ran, layer } = computer();
      const runner = yield* runnerOver(containers, options).pipe(Effect.provide(layer));
      const key = keyOf(id, name);
      const work: Work = { command: ["pnpm", "check"], bytes, wait: Duration.seconds(wait) };
      yield* runner.run(key, START, work);
      expect(yield* runner.look(key, START)).toEqual({ _tag: "Running" });
      yield* runner.stop(key, START);
      expect(steps.map(({ step }) => step)).toEqual(["run", "look", "stop"]);
      expect(steps[0]?.args).toEqual([
        START,
        {
          command: ["pnpm", "check"],
          cwd: "/session/work",
          bytes: Math.min(bytes + 1, 16 * 1024 * 1024),
          wait: Duration.seconds(wait),
        },
      ]);
      expect(steps.slice(1).map(({ args }) => args)).toEqual([START, START]);
      expect(ran, "nothing of it runs on this computer").toEqual([]);
      const bad = yield* Effect.exit(runner.run(key, START, { ...work, command: ["a=b"] }));
      expect(Exit.isFailure(bad) && Exit.hasFails(bad), "a command no container takes").toBe(true);
    }),
  check,
);

const STEPS = ["remove", "make", "keep", "guest", "run", "look", "stop", "find"] as const;
// Plants: say `failed` for each refusal; say that Git failed when the container refused its rules.
it.effect.prop(
  "R5 a refusal keeps the reason of the container tool, and files that did not get in are named so",
  {
    ...draw,
    step: pick([...STEPS, "git", "commit"]),
    reason: pick(Container.Refused.fields.reason.literals),
  },
  ({ id, pool, name, step, reason }) =>
    Effect.gen(function* () {
      const refuse = STEPS.find((each) => each === step);
      const { containers } = machine({
        head: step === "commit" ? "no commit" : firstOf(pool),
        ...(refuse && { refuse: [refuse, reason] as const }),
      });
      const { layer } = computer(step === "git" ? 128 : 0);
      const runner = yield* runnerOver(containers, options).pipe(Effect.provide(layer));
      const key = keyOf(id, name);
      const calls = {
        run: runner.run(key, START, {
          command: ["check"],
          bytes: 100,
          wait: Duration.seconds(1),
        }),
        look: runner.look(key, START),
        stop: runner.stop(key, START),
        remove: runner.remove(key),
        find: runner.left,
      };
      const call: Effect.Effect<unknown, { readonly reason: Trouble }> =
        step in calls && step !== "remove"
          ? calls[step as keyof typeof calls]
          : runner.prepare(key, firstOf(pool));
      const answer = yield* Effect.result(call);
      const inside = ["git", "commit"].includes(step) || (step === "guest" && reason === "failed");
      expect(Result.isFailure(answer) && answer.failure.reason).toBe(inside ? "checkout" : reason);
    }),
  check,
);

// Plants: say `Gone` for a container that is not there; leave `data` out; refuse a removal that found nothing and no image.
it.effect(
  "R5 a down service is started over the folder of the options, and one without the image never says that a job is gone, and holds up no removal",
  () =>
    Effect.gen(function* () {
      const data = import.meta.dirname;
      let up = false;
      const { ran, layer } = computer(0, PACK, (args) => {
        const asked = args.slice(1, 3).join(" ");
        if (args[0] === "/bin/ps") return { code: 0, out: "/bin/ps\n" };
        if (asked === "system start") {
          up = true;
          return { code: 0, out: "" };
        }
        if (asked === "system status") return { code: 1, out: '{"status":"unregistered"}' };
        if (!up)
          return {
            code: 1,
            out: "",
            err: 'Error: interrupted: "XPC connection error: Connection invalid"',
          };
        return asked === "image inspect" ? { code: 1, out: "" } : { code: 0, out: "[]" };
      });
      const [answer, removed] = yield* Local.JobRunner.use((runner) =>
        Effect.all([
          Effect.result(runner.look(keyOf("one", "check"), START)),
          Effect.result(runner.remove(keyOf("one", "check"))),
        ]),
      ).pipe(Effect.provide(containerRunner({ ...options, data }).pipe(Layer.provide(layer))));
      expect(Result.isFailure(answer) && answer.failure.reason).toBe("image");
      // A canceled build ends once its removal passes.
      expect(Result.isSuccess(removed)).toBe(true);
      expect(ran.filter((args) => args[2] === "start")).toEqual([
        ["container", "system", "start", "--disable-kernel-install", "--app-root", data],
      ]);
    }),
);

// Plants: hold it to no limit; to a larger one.
it.effect(
  "R5 a commit whose pack is over 512 MiB is refused, and no container is made for it",
  () =>
    Effect.gen(function* () {
      // Never written to, so it takes no memory.
      const { layer } = computer(0, new Uint8Array(512 * 1024 * 1024 + 1));
      const { containers, steps } = machine();
      const runner = yield* runnerOver(containers, options).pipe(Effect.provide(layer));
      const answer = yield* Effect.result(
        runner.prepare(keyOf("one", "check"), firstOf("a".repeat(40))),
      );
      expect(Result.isFailure(answer) && answer.failure.message).toBe("checkout: printed too much");
      expect(steps).toEqual([]);
    }),
);

// Plant: take the options as they are.
it.effect.prop(
  "R5 containers that no tool can make stop the host at its start",
  {
    bad: pick([
      { image: "kalfa:latest" },
      { tmp: "2G" },
      { cpus: 0 },
      { memory: "lots" },
      { processes: 127 },
      { size: "" },
    ]),
  },
  ({ bad }) =>
    Effect.gen(function* () {
      const built = (more: Partial<ContainerOptions>) =>
        Layer.build(containerRunner({ ...options, ...more })).pipe(
          Effect.provide(NodeServices.layer),
          Effect.exit,
          Effect.map(Exit.isSuccess),
        );
      expect(yield* built({})).toBe(true);
      expect(yield* built(bad)).toBe(false);
    }),
  check,
);

const disk = (settings: string) =>
  Layer.merge(
    FileSystem.layerNoop({
      readFileString: (path) => Effect.succeed(path === "/p/.kalfa/kalfa.toml" ? settings : ""),
    }),
    Path.layer,
  );
// Plants: give the image a default; let a variable name the image.
it.effect(
  "R5 scenario: a project names its image in its own file, and the rest has a default that a container takes",
  () =>
    Effect.gen(function* () {
      const group = SettingGroup.make(
        "kalfa",
        Local.image,
        Local.size,
        Local.cpus,
        Local.memory,
        Local.processes,
        Local.tmp,
        Local.stopWait,
        Local.retryInterval,
      );
      const read = (settings: string, env: Record<string, string> = {}) =>
        group.pipe(
          Effect.provide(
            SettingGroup.layer(group, { version: "0.0.0", repo: "/p" }).pipe(
              Layer.provide(disk(settings)),
            ),
          ),
          Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })),
        );
      const line = `[ci.local]\nimage = "${options.image}"\n`;
      const { image, size, cpus, memory, processes, tmp, stopWait, retryInterval } =
        yield* read(line);
      const labels = { a: "b" };
      const spec = { name: "kalfa-a", labels, image, size, cpus, memory, processes, tmp };
      expect(spec).toEqual({
        name: "kalfa-a",
        labels,
        image: options.image,
        size: "20G",
        cpus: 2,
        memory: "2G",
        // The limit that every container has, which was measured there.
        processes: Container.Spec.make({ name: "kalfa-a", labels, image }).processes,
        tmp: "256M",
      });
      expect(Schema.is(Container.Spec)(spec)).toBe(true);
      expect((yield* read(`${line}processes = 3000\n`)).processes).toBe(3000);
      expect([stopWait, retryInterval]).toEqual(["5 seconds", "30 seconds"]);
      for (const [settings, env] of [
        ["", {}],
        ['[ci.local]\nimage = "kalfa:latest"\n', {}],
        [`${line}processes = 127\n`, {}],
        [line, { KALFA_CI_LOCAL_IMAGE: options.image }],
      ] as const)
        expect(Exit.isFailure(yield* Effect.exit(read(settings, env)))).toBe(true);
    }),
);
