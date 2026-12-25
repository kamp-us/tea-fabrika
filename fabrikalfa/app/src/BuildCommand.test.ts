// Ticket 4569: where the build host's containers get their data folder from. The files are in memory, and the container tool is a stand-in.
import { expect, it } from "@effect/vitest";
import { Sentence, words } from "@kalfa/agents/mac";
import { Build } from "@kalfa/ci";
import * as Builds from "@kalfa/ci/local";
import { runsFor } from "@kalfa/quality/vitest";
import {
  ConfigProvider,
  Duration,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Logger,
  Path,
  Schema,
  Sink,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner as Process } from "effect/process";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import { containerOptions } from "./BuildCommand.ts";
import { noteLine } from "./BuildLines.ts";

/** A folder on a disk that never answers, and whether it was asked. */
const stuck = vi.hoisted(() => ({ folder: "/Volumes/Gone/containers", asked: false }));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const stat = (path: string) => {
    if (path !== stuck.folder) return real.stat(path);
    stuck.asked = true;
    return new Promise(() => {});
  };
  return { ...real, stat };
});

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

/** A container tool whose service is down until a start works, and every start it was asked for. */
const downService = (start: "works" | "fails" | "hangs" = "works") => {
  const starts: Array<ReadonlyArray<string>> = [];
  const answer = ([program, ...args]: ReadonlyArray<string>) => {
    const asked = args.slice(0, 2).join(" ");
    if (program === "/bin/ps") return { code: 0, out: "/bin/ps\n" };
    if (asked === "system status") return { code: 1, out: '{"status":"unregistered"}' };
    if (asked === "system start") {
      starts.push(args);
      return { code: start === "works" ? 0 : 1, hangs: start === "hangs" };
    }
    return starts.length && start === "works"
      ? { code: 0, out: "[]" }
      : { code: 1, err: "Connection invalid" };
  };
  const text = (words = "") => Stream.make(new TextEncoder().encode(words));
  const spawner = Process.make((command) =>
    Effect.sync(() => {
      const { code, out, err, hangs } = answer(
        ChildProcess.isStandardCommand(command)
          ? [command.command, ...command.args.map(String)]
          : [],
      );
      return Process.makeHandle({
        pid: Process.ProcessId(1),
        exitStatus: Effect.succeed({ _tag: "Exited", code: Process.ExitCode(code) }),
        exitCode: hangs ? Effect.never : Effect.succeed(Process.ExitCode(code)),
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

/** What the build host does first: it asks for the containers that an earlier one left. */
const look = (options: Effect.Success<ReturnType<typeof optionsBy>>) =>
  Builds.JobRunner.use(({ left }) => left).pipe(
    Effect.provide(
      Builds.containerRunner({
        ...options,
        builds: "/project/builds.db",
        gitDirectory: "/project/repository.git",
      }),
    ),
  );

// Plants: leave the setting out of the group; read it and pass nothing on.
it.effect("D1 a down service is started over the folder that the person's own file names", () =>
  Effect.gen(function* () {
    // The package starts no folder that is not there, so this one is.
    const folder = import.meta.dirname;
    const { starts, layer } = downService();
    const options = yield* optionsBy(table(folder));
    yield* look(options).pipe(Effect.provide(layer));
    expect(starts).toEqual([["system", "start", "--disable-kernel-install", "--app-root", folder]]);
  }),
);

const comesThrough = Effect.fnUntraced(function* (name: string) {
  const folder = `/Volumes/One Disk/${name}`;
  const { data, ...rest } = yield* optionsBy(table(folder));
  expect(data).toBe(folder);
  expect(rest).toEqual(yield* optionsBy(""));
  const set = yield* optionsBy("", "", { KALFA_CONTAINERS_DATA: folder });
  expect(set).toEqual({ ...rest, data: folder });
});
// Plants: change the text of the folder; let it change another option.
it.effect.prop(
  "D2 the folder comes through letter for letter, from the file or the variable, and changes nothing else",
  { name: Schema.String.check(Schema.isPattern(/^[^\p{C}\p{Z}/][^\p{C}/]{0,20}$/u)) },
  ({ name }) => comesThrough(name),
  { arbitrary: { runs: runsFor({ fast: 30, full: 300 }) } },
);
// The names that a careless reading would change, and that are seldom drawn.
// Plants: trim the folder; write its letters in the one form or the other; take out its quotes.
it.effect.each([
  { what: "a space at its end", name: "end " },
  { what: "a letter in one piece", name: "\u00e9" },
  { what: "a letter in two pieces", name: "e\u0301" },
  { what: "double quotes", name: '"b"' },
  { what: "what a shell would read", name: "$c `d` 'e' \\" },
])("D2 vector: a folder with $what comes through letter for letter", ({ name }) =>
  comesThrough(name),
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

// Plants: end the slow start without a command; leave its folder out of the command; tell a person to build before they looked at the folder.
it.effect(
  "D6 each sentence about a service that is down, its folder, a slow start or a missing image says what to do, and none speaks against another",
  () =>
    Effect.gen(function* () {
      /** What the terminal of the build host says while its service does not come up. */
      const saidBy = Effect.fnUntraced(function* (folder: string, start: "fails" | "hangs") {
        const said: string[] = [];
        const logger = Logger.layer([
          Logger.make(({ message }) => void said.push(String(message))),
        ]);
        const { starts, layer } = downService(start);
        const asked = yield* look(yield* optionsBy(table(folder))).pipe(
          Effect.flip,
          Effect.provide([layer, logger]),
          Effect.forkChild,
        );
        // The look for the folder is on the real disk, and only what hangs waits for the clock.
        while (!starts.length && !asked.pollUnsafe() && !stuck.asked)
          yield* TestClock.withLive(Effect.sleep("2 millis"));
        yield* TestClock.adjust("31 seconds");
        expect(yield* Fiber.join(asked)).toMatchObject({ reason: "service" });
        expect(said).toHaveLength(1);
        return said[0]!;
      });
      const there = import.meta.dirname;
      const failed = yield* saidBy(there, "fails");
      const slow = yield* saidBy(there, "hangs");
      const away = yield* saidBy("/not there/containers", "fails");
      const silent = yield* saidBy(stuck.folder, "fails");
      // The person at that computer always gets something to do, and a start they type opens the very folder of the setting.
      for (const say of [failed, slow])
        expect(say).toMatch(/ [Rr]un: container system start --app-root '[^']+'$/u);
      for (const say of [failed, slow]) expect(say).toContain(`'${there}'`);
      expect(away).toContain("/not there/containers. Connect its disk, or correct the setting ");
      expect(silent).toContain(`has not answered: ${stuck.folder}. `);
      expect(silent).toMatch(/ check the disk it is on, or correct containers\.data\.$/u);
      expect(slow, "a start that may work yet").not.toContain("could not be started");

      const build = Build.BuildId.make("build:7f3a");
      const job = Build.JobName.make("lint");
      const builds = (["service", "image"] as const).flatMap((reason) =>
        (["NotStarted", "NoAnswer"] as const).map(
          (tag) => noteLine(build, Builds.Note.cases[tag].make({ job, reason })).say,
        ),
      );
      const agents = Sentence.literals.filter((say) => /container service|image/u.test(say));
      expect(agents).toHaveLength(3);
      for (const say of [...builds, ...agents]) {
        // Whoever reads these may sit elsewhere, so they say what goes on without them.
        expect(say).toMatch(/ by itself\.$|Kalfa keeps trying to start it\.$/u);
        // The image that a chat needs may be there. Then it is another one, and no data folder mends that.
        if (!say.includes("image") || say === words.chat) continue;
        const folder = say.indexOf("another data folder");
        expect(folder, say).toBeGreaterThan(0);
        const toBuild = say.search(/(?<!not )build (?:it|the image)/iu);
        if (toBuild >= 0) expect(folder, say).toBeLessThan(toBuild);
      }
    }),
);
