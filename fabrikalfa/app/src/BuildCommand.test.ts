// Ticket 4569: where the build host's containers get their data folder from. The files are in memory, and the container tool is a stand-in.
import { expect, it } from "@effect/vitest";
import * as Builds from "@kalfa/ci/local";
import { runsFor } from "@kalfa/quality/vitest";
import {
  ConfigProvider,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Path,
  Schema,
  Sink,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner as Process } from "effect/process";

import { containerOptions } from "./BuildCommand.ts";

const image = `x@sha256:${"a".repeat(64)}`;
const PROJECT = `[ci.local]\nimage = "${image}"\n`;
const own = "/project/.kalfa/kalfa.toml";
const personal = "/home/.kalfa/kalfa.toml";
/** What the build host gives to its containers, by the project's file, the person's own and the variables. */
const optionsBy = (theirs: string, more = "", variables: Record<string, string> = {}) => {
  const files: Readonly<Record<string, string>> = { [own]: PROJECT + more, [personal]: theirs };
  return containerOptions("/project").pipe(
    Effect.provide(
      Layer.mergeAll(
        FileSystem.layerNoop({ readFileString: (path) => Effect.succeed(files[path] ?? "") }),
        Path.layer,
        ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", ...variables })),
      ),
    ),
  );
};
const table = (folder: string) => `[containers]\ndata = ${JSON.stringify(folder)}\n`;
const reasonOf = (...from: Parameters<typeof optionsBy>) =>
  Effect.map(Effect.flip(optionsBy(...from)), ({ reason }) => reason);

/** A container tool whose service is down until somebody starts it, and every start it was asked for. */
const downService = () => {
  const starts: Array<ReadonlyArray<string>> = [];
  const answer = ([program, ...args]: ReadonlyArray<string>) => {
    const asked = args.slice(0, 2).join(" ");
    if (program === "/bin/ps") return { code: 0, out: "/bin/ps\n" };
    if (asked === "system status") return { code: 1, out: '{"status":"unregistered"}' };
    if (asked === "system start") {
      starts.push(args);
      return { code: 0 };
    }
    return starts.length ? { code: 0, out: "[]" } : { code: 1, err: "Connection invalid" };
  };
  const text = (words = "") => Stream.make(new TextEncoder().encode(words));
  const spawner = Process.make((command) =>
    Effect.sync(() => {
      const { code, out, err } = answer(
        ChildProcess.isStandardCommand(command)
          ? [command.command, ...command.args.map(String)]
          : [],
      );
      return Process.makeHandle({
        pid: Process.ProcessId(1),
        exitStatus: Effect.succeed({ _tag: "Exited", code: Process.ExitCode(code) }),
        exitCode: Effect.succeed(Process.ExitCode(code)),
        kill: () => Effect.void,
        isRunning: Effect.succeed(false),
        stdin: Sink.drain,
        stdout: text(out),
        stderr: text(err),
        all: text(out),
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
  return { starts, layer: Layer.succeed(Process.ChildProcessSpawner, spawner) };
};

// Plants: leave the setting out of the group; read it and pass nothing on.
it.effect("D1 a down service is started over the folder that the person's own file names", () =>
  Effect.gen(function* () {
    // The package starts no folder that is not there, so this one is.
    const folder = import.meta.dirname;
    const { starts, layer } = downService();
    const options = yield* optionsBy(table(folder));
    yield* Builds.JobRunner.use(({ left }) => left).pipe(
      Effect.provide(
        Builds.containerRunner({
          ...options,
          builds: "/project/builds.db",
          gitDirectory: "/project/repository.git",
        }).pipe(Layer.provide(layer)),
      ),
    );
    expect(starts).toEqual([["system", "start", "--disable-kernel-install", "--app-root", folder]]);
  }),
);

// Plants: change the text of the folder; let it change another option.
it.effect.prop(
  "D2 the folder comes through letter for letter, from the file or the variable, and changes nothing else",
  { name: Schema.String.check(Schema.isPattern(/^[^\p{C}\p{Z}/][^\p{C}/]{0,20}$/u)) },
  ({ name }) =>
    Effect.gen(function* () {
      const folder = `/Volumes/One Disk/${name}`;
      const { data, ...rest } = yield* optionsBy(table(folder));
      expect(data).toBe(folder);
      expect(rest).toEqual(yield* optionsBy(""));
      const set = yield* optionsBy("", "", { KALFA_CONTAINERS_DATA: folder });
      expect(set).toEqual({ ...rest, data: folder });
    }),
  { arbitrary: { runs: runsFor({ fast: 30, full: 300 }) } },
);

// Plants: give the setting a folder of its own as its default; pass an empty one on.
it.effect("D3 with no folder set, or an empty one, the tool's own default is left alone", () =>
  Effect.gen(function* () {
    for (const theirs of ["", table("")])
      expect(yield* optionsBy(theirs)).toEqual({
        image,
        size: "20G",
        cpus: 2,
        memory: "2G",
        processes: 1024,
        tmp: "256M",
        stopWait: Duration.seconds(5),
      });
  }),
);

// Plant: let both files set it.
it.effect(
  "D4 the project's file may not name the folder, and the refusal says where it belongs",
  () =>
    Effect.gen(function* () {
      // Also when the person's file names one: the project's is wrong all the same.
      for (const theirs of ["", table("/Volumes/One Disk")])
        expect(yield* reasonOf(theirs, table("/data"))).toBe(
          "kalfa.toml, line 4: containers.data may be set only in ~/.kalfa/kalfa.toml, or as KALFA_CONTAINERS_DATA. Fix the file and run: kalfa project configure start.fab kalfa.toml <commit> <sha256>",
        );
    }),
);

// Plants: take any text; let `~` through.
it.effect(
  "D5 a folder that is not written from the root is refused at the start, with what to write",
  () =>
    Effect.gen(function* () {
      const why =
        "is not an absolute path. Write the whole path of the folder, as /Volumes/One Disk/containers.";
      for (const folder of ["data", "./data", "../data", "~/data", " /data", "--app-root"]) {
        expect(yield* reasonOf(table(folder)), folder).toBe(
          `~/.kalfa/kalfa.toml, line 2: containers.data ${why} Fix that file and run this again.`,
        );
        const variable = yield* reasonOf("", "", { KALFA_CONTAINERS_DATA: folder });
        expect(variable, folder).toContain(`KALFA_CONTAINERS_DATA ${why}`);
        expect(variable, folder).toMatch(/ Change or unset that variable and run this again\.$/u);
      }
    }),
);
