// One run of an installed check: its folders on both computers, the build in them, its throwaway project and the programs of that. The steps and the
// laws of the check use it.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { Duration, Schema } from "effect";

import { inOrder, type Who } from "../../../kalfa/os/src/InstalledRoom.test-support.ts";
import manifest from "../package.json" with { type: "json" };
import { projectFile, savedIn, wronglyLeftOut } from "./TwoComputers.project.test-support.ts";
import { prompts } from "./TwoComputers.prompt.test-support.ts";
import {
  CheckStopped,
  inTurn,
  joined,
  type Names,
  ProductWrong,
  tellable,
} from "./TwoComputers.results.test-support.ts";
import {
  fault,
  forceStop,
  given,
  here,
  kalfaEnv,
  lookHere,
  Made,
  namesBehind,
  namesOf,
  pathHere,
  quoted,
  run as command,
  runName,
  scripts,
  serveHere,
  type Serving,
  ssh,
  there,
  whyNot,
} from "./TwoComputers.test-support.ts";

const APP = join(import.meta.dirname, "..");
const ROOT = join(APP, "../..");
const Record = Schema.Struct({ host: Schema.String, here: Made, there: Schema.optionalKey(Made) });
const recordText = Schema.fromJsonString(Record);
const RECORD = "record.json";

/** One line here that is no `kalfa`. A failure is one of the check. */
const local = async (what: string, name: string, args: readonly string[], cwd?: string) => {
  const { code, out, errors } = await command(name, args, cwd ? { cwd } : {});
  if (code !== 0) throw fault(what, { code, far: false, kalfa: false, said: errors });
  return out;
};
const line = (bytes: Buffer) => bytes.toString("utf8").trim();
/** The `tmux` of one run. Its server has the run's name, so no window of the person is in it. */
const tmuxOf =
  (run: string) =>
  async (...args: readonly string[]) => {
    const { code, out, errors } = await command("tmux", ["-L", run, "-f", "/dev/null", ...args]);
    if (typeof code === "string")
      throw new CheckStopped("tmux does not run on this computer. Install it.");
    return { status: code, out: out.toString("utf8") + errors };
  };
const clock = {
  now: () => Date.now(),
  nap: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
};

type Begun = Awaited<ReturnType<typeof begin>>;
/** Looks at both computers, refuses what it may not use, and puts one build on both. */
const begin = async (
  learn: (names: Names) => void,
  leaves: (run: string) => void,
  needs: { readonly tmux: boolean },
) => {
  const settings = await given();
  const host = settings.project;
  if (!host || host.startsWith("-"))
    throw new CheckStopped(
      "Set KALFA_CHECK_PROJECT to the name of the project computer in ~/.ssh/config.",
    );
  learn(namesOf(host, settings.address));
  learn(await namesBehind(host));
  const changes = line(await local("git", "git", ["status", "--porcelain"], ROOT));
  const commit = line(await local("git", "git", ["rev-parse", "HEAD"], ROOT));
  const { engines } = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8")) as {
    engines: { node: string };
  };

  const computer = there(ssh(host));
  const near = await lookHere();
  const far = await computer.look();
  learn(namesOf(host, settings.address, near, far));
  const { address } = settings;
  const node = "v" + engines.node;
  const why = whyNot({ changes, node, runs: process.version, near, far, address });
  if (why) throw new CheckStopped(why);

  const run = runName();
  if (needs.tmux) await tmuxOf(run)("-V");
  const made = await here.make(run);
  const folder = await here.folder(made);
  const keep = (record: typeof Record.Type) =>
    writeFile(join(folder, RECORD), Schema.encodeSync(recordText)(record), { mode: 0o600 });
  await keep({ host, here: made });
  // From here on there is something to remove.
  leaves(run);
  const madeThere = await computer.make(made);
  await keep({ host, here: made, there: madeThere });
  return {
    settings,
    commit,
    run,
    computer,
    here: made,
    there: madeThere,
    node: far("node"),
    at: `${far("name")} ${address || far("address")} ${far("port")}`,
    /** Two computers. A force stop on this one is never allowed. */
    apart: far("hardware") !== near("hardware"),
    others: async () => [
      line(await local("ps", "/bin/sh", ["-c", scripts.others(run, "")])),
      line(await computer.inside(madeThere, "ps there", scripts.others(run, far("tool")))),
    ],
  };
};
/** Builds the command here, and puts the same files there. */
const install = async ({ computer, here: made, there: madeThere }: Begun) => {
  const folder = await here.folder(made);
  for (const who of ["a", "b"]) await mkdir(join(folder, who), { mode: 0o700 });
  await computer.inside(madeThere, "A new folder there", "mkdir -m 700 project");
  const [, script, , ...rest] = manifest.scripts["build:command"].split(" ");
  const build = await command(process.execPath, [script!, join(folder, "install"), ...rest], {
    cwd: APP,
    env: kalfaEnv(folder, process.execPath),
  });
  if (build.code !== 0)
    throw fault("The build", { code: build.code, far: false, kalfa: true, said: build.errors });
  const packed = await local("tar", "tar", ["-cf", "-", "install"], folder);
  await computer.inside(madeThere, "The copy of the build", "tar -xf -", { input: packed });
  await sameBuild({ computer, here: made, there: madeThere });
};
/** The check is of one build, so both computers have to hold the same bytes. */
const sameBuild = async ({
  computer,
  here: made,
  there: madeThere,
}: Pick<Begun, "computer" | "here" | "there">) => {
  const folder = await here.folder(made);
  const one = line(await local("The sum here", "/bin/sh", ["-c", scripts.sum], folder));
  const other = line(await computer.inside(madeThere, "The sum there", scripts.sum));
  if (one !== other) throw new CheckStopped("The two computers do not have the same build.");
};
/** Removes the files of a run on both computers, and nothing else. A program of it that still runs keeps them. Says what was gone already. */
const remove = async (record: typeof Record.Type) => {
  const computer = there(ssh(record.host));
  const folder = await here.folder(record.here);
  const found = await computer.find(record.here);
  if (found === "other")
    throw new CheckStopped(
      `On the project computer something else has the name ${record.here.run}. It has no mark of this run, so nothing was removed. Look at it and remove it yourself, then clean up again.`,
    );
  const far = typeof found === "string" ? undefined : found;
  // The folder that is there is the one to remove. A record that says something else was changed, or the home there was.
  const told = record.there;
  if (
    told &&
    (told.run !== record.here.run ||
      told.mark !== record.here.mark ||
      (far && told.real !== far.real))
  )
    throw new CheckStopped(
      `The record of ${record.here.run} names another folder on the project computer than the one that is there, so nothing was removed.`,
    );
  const left = [
    line(await local("ps", "/bin/sh", ["-c", scripts.left], folder)),
    far ? line(await computer.inside(far, "ps there", scripts.left)) : "",
  ].join("");
  if (left) throw new CheckStopped("Programs of this run still run, so its files stay.\n" + left);
  if (far) await computer.remove(far);
  await here.remove(record.here);
  return far ? undefined : "The project computer had no folder of this run.";
};

export const installedCheck = (needs: { readonly tmux: boolean } = { tmux: true }) => {
  const turn = inTurn();
  let names: Names = {};
  let begun: Begun | undefined;
  let before: readonly string[] = [];
  /** The run whose files are there. */
  let left: string | undefined;
  let typist: ReturnType<typeof prompts> | undefined;
  const programs = new Map<string, Serving>();
  const now = () => {
    if (!begun) throw new CheckStopped("The run has not begun.");
    return begun;
  };
  const homeOf = async (who: "a" | "b") => join(await here.folder(now().here), who);
  /** The command line of the `kalfa` there, in the project's folder. */
  const far = (args: string) => {
    const { there: made, node } = now();
    const env = Object.entries(kalfaEnv(made.real + "/project", node));
    const all = env.map(([key, value]) => `${key}=${quoted(value)}`).join(" ");
    return `cd project && exec env -i ${all} ${quoted(node)} ${quoted(made.real + "/install/kalfa")} ${args}`;
  };
  const near = async (who: "a" | "b", args: string) => {
    const home = await homeOf(who);
    return {
      args: [join(await here.folder(now().here), "install/kalfa"), ...args.split(" ")],
      options: { cwd: home, env: kalfaEnv(home, process.execPath) },
    };
  };
  const step = async (who: Who, args: string) => {
    const what = `kalfa ${args} of ${who}`;
    if (who === "project") {
      await now().computer.inside(now().there, what, far(args), { kalfa: true });
      return;
    }
    const { args: all, options } = await near(who, args);
    const { code, out, errors } = await command(process.execPath, all, options);
    const said = `${errors}\n${out.toString("utf8")}`;
    if (code !== 0) throw fault(what, { code, far: false, kalfa: true, said });
  };
  const read = async (who: Who, file: string) =>
    who === "project"
      ? now().computer.inside(now().there, "Reading a file there", `cat project/${file}`)
      : readFile(join(await homeOf(who), file));
  const give = async (who: Who, file: string, bytes: Buffer | string) => {
    if (who !== "project") return writeFile(join(await homeOf(who), file), bytes, { mode: 0o600 });
    const script = `umask 077; cat > project/${file}`;
    await now().computer.inside(now().there, "Writing a file there", script, { input: bytes });
  };
  const move = async (name: string, from: Who, to: Who) =>
    give(to, name + ".json", await read(from, name + ".json"));
  /** Starts one of the three programs, and waits until it says that it is ready. */
  const start = async (who: Who, args: string) => {
    let program: Serving;
    if (who === "project") program = now().computer.serve(now().there, "The project", far(args));
    else {
      const { args: all, options } = await near(who, args);
      program = serveHere(`The receiver of ${who}`, process.execPath, all, options);
    }
    programs.set(who, program);
    await program.ready();
    // It says so before it is ready. A script that this commit cannot load yet is no fault of it.
    const wrong = wronglyLeftOut(program.lines());
    if (wrong.length)
      throw new ProductWrong(`${program.name} left out what it should load:\n${wrong.join("\n")}`);
    return program;
  };
  const stop = async (who: Who) => {
    const program = programs.get(who);
    if (!program) throw new CheckStopped(`${who} was never started.`);
    await program.stop();
    programs.delete(who);
  };

  return {
    /** One step of the run. Its error holds no name of a real computer. */
    step: <A>(body: () => Promise<A>): Promise<A> =>
      turn(body).catch((error: unknown) => {
        throw tellable(error, names);
      }),
    /** Makes the run's two folders, and gives the commit that it is about. */
    begin: async () => {
      begun = await begin(
        (more) => (names = joined(names, more)),
        (run) => (left = run),
        needs,
      );
      before = await begun.others();
      return begun.commit;
    },
    install: () => install(now()),
    sameBuild: () => sameBuild(now()),
    folders: () => ({ here: now().here, there: now().there }),
    start,
    /** Sets the project up with both people, as documented, and starts all three programs. */
    setUp: async () => {
      await inOrder(step, move, now().at);
      // Only now: a `kalfa.toml` that is there already makes `project init` refuse, with no reason.
      await give("project", "start.fab", "");
      await give("project", "kalfa.toml", projectFile);
      const digest = createHash("sha256").update(projectFile).digest("hex");
      await step("project", `project configure start.fab kalfa.toml ${now().commit} ${digest}`);
      await start("project", "project serve invitation.json answer.json members.json");
      for (const who of ["a", "b"] as const) {
        await move("connection", "project", who);
        await (await start(who, "up connection.json")).synced();
      }
    },
    /** Stops the project and starts it again, until both receivers have heard it. */
    again: async () => {
      await stop("project");
      await start("project", "project serve");
      for (const who of ["a", "b"]) await programs.get(who)!.synced();
    },
    stopAll: async () => {
      for (const who of ["b", "a", "project"] as const) await stop(who);
    },
    /** What the stopped project has saved, read here from a copy. */
    saved: async () => {
      const { computer, here: made, there: from } = now();
      const folder = await here.folder(made);
      const script = "cd project && tar -cf - .kalfa-mini/history.db*";
      const packed = await computer.inside(from, "The copy of the saved file", script);
      const copy = join(folder, "copy");
      await mkdir(copy, { mode: 0o700 });
      const { code, errors } = await command("tar", ["-xf", "-"], { cwd: copy, input: packed });
      if (code !== 0) throw fault("tar", { code, far: false, kalfa: false, said: errors });
      return savedIn(copy, folder);
    },
    /** The prompts of the whole run. No two of its tabs have one name. */
    prompts: async () => {
      if (typist) return typist;
      const { run, settings, here: made } = now();
      const folder = await here.folder(made);
      return (typist = prompts({
        tmux: tmuxOf(run),
        clock,
        wait: Duration.toMillis(Schema.decodeSync(Schema.DurationFromString)(settings.answerWait)),
        shell: (who) => {
          const home = join(folder, who);
          const env = {
            ...kalfaEnv(home, process.execPath, join(folder, "install")),
            TERM: "xterm-256color",
            PS1: "$ ",
            // Without this, the shell of a Mac first says something about another shell.
            BASH_SILENCE_DEPRECATION_WARNING: "1",
          };
          const all = Object.entries(env).map(([key, value]) => `${key}=${quoted(value)}`);
          return { home, command: `exec env -i ${all.join(" ")} /bin/sh` };
        },
      }));
    },
    /** Stops a program there by force, if the person named it and it is this run's own. */
    force: async (name: "agents", program: Serving) => {
      const { computer, there: made, settings, apart } = now();
      await forceStop(computer, made, program, { named: settings.forceStop === name, apart });
    },
    /** Removes the run's files. Says what else changed meanwhile, which may be somebody's own work. */
    clean: async () => {
      const { others, settings, here: made, there: madeThere } = now();
      const after = await others();
      const gone = await remove({ host: settings.project, here: made, there: madeThere });
      left = undefined;
      if (gone) return gone;
      return after.every((text, at) => text === before[at])
        ? undefined
        : "Other kalfa processes or containers changed meanwhile. That may be somebody's own work.";
    },
    /** After a run that did not pass: asks its programs to stop, and says how to remove its files. */
    leave: async () => {
      for (const program of programs.values())
        if (program.running()) await program.stop().catch(() => undefined);
      return left
        ? `Its files stay. To remove them: KALFA_CHECK_CLEAN=${left} pnpm --dir fabrikalfa/app run check:installed:clean`
        : undefined;
    },
  };
};

/** Closes the prompts that a run left open, and removes its files. Says what was gone already. */
export const cleanUp = async () => {
  let names = namesOf("", "");
  try {
    const { clean } = await given();
    if (!clean) throw new CheckStopped("Set KALFA_CHECK_CLEAN to the run that said it left files.");
    if (!Schema.is(Made.fields.run)(clean)) throw new CheckStopped("That is no name of a run.");
    const record = await readFile(join(pathHere(clean), RECORD), "utf8")
      .then((text) => Schema.decodeUnknownSync(recordText)(text))
      .catch(() => {
        throw new CheckStopped(`There is no record of ${clean} on this computer.`);
      });
    // Before anything is asked of the other computer: also a first look that fails has names in it.
    names = joined(names, namesOf(record.host, ""));
    names = joined(names, await namesBehind(record.host));
    names = joined(
      names,
      namesOf(record.host, "", await lookHere(), await there(ssh(record.host)).look()),
    );
    if (record.here.run !== clean) throw new CheckStopped("That record is of another run.");
    const shell = () => ({ home: "", command: "" });
    await prompts({ tmux: tmuxOf(clean), clock, wait: 0, shell }).closeAll();
    return await remove(record);
  } catch (error) {
    throw tellable(error, names);
  }
};
