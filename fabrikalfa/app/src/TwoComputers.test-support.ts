// The two computers of an installed check: this one, and the project computer over `ssh`. It is the one file of the check that starts programs. What it
// gives back has no way to end one: a program ends when `stop` is typed at it, or when its input ends.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { Setting, SettingGroup } from "@kalfa/config";
import { ConfigProvider, Effect, FileSystem, Layer, Path, Schema } from "effect";

import { CheckStopped, type Names, ProductWrong } from "./TwoComputers.results.test-support.ts";

const Text = Schema.String;
const group = SettingGroup.make(
  "kalfa",
  Setting.make("check.project", Text).pipe(
    Setting.withDefault(""),
    Setting.withDescription("The project computer, by its name in ~/.ssh/config."),
  ),
  Setting.make("check.address", Text).pipe(
    Setting.withDefault(""),
    Setting.withDescription("Its private address. Empty: the one it reports."),
  ),
  Setting.make("check.answer-wait", Setting.DurationText).pipe(
    Setting.withDefault("180 seconds"),
    Setting.withDescription("How long a question may take."),
  ),
  Setting.make("check.force-stop", Schema.Literals(["", "agents"])).pipe(
    Setting.withDefault(""),
    Setting.withDescription("The one program that may be stopped by force, there."),
  ),
  Setting.make("check.clean", Text).pipe(
    Setting.withDefault(""),
    Setting.withDescription("The run whose files to remove."),
  ),
);
/** What the person who started the check gave, from the environment alone. No settings file is opened. */
export const given = () =>
  Effect.runPromise(
    group.pipe(
      Effect.provide(
        SettingGroup.layer(group, { version: "0.0.0" }).pipe(
          Layer.provide([
            FileSystem.layerNoop({ readFileString: () => Effect.succeed("") }),
            Path.layer,
            // Read now. Effect's own provider keeps the variables of its first use.
            ConfigProvider.layer(
              ConfigProvider.fromEnv({ env: { ...process.env } as Record<string, string> }),
            ),
          ]),
        ),
      ),
      Effect.mapError(
        ({ message, closing }) => new CheckStopped(message.slice(0, -closing.length).trimEnd()),
      ),
    ),
  );

/** The exit code of a guard that refuses a folder. */
const REFUSED = 97;
/** What a command that did not end well says. Only `kalfa` itself can show that the product is wrong. */
export const fault = (
  what: string,
  ended: {
    /** The exit code, or the word for why there is none, such as `ENOENT`. */
    readonly code: number | string;
    readonly far: boolean;
    readonly kalfa: boolean;
    readonly said: string;
  },
) => {
  const { code, far, kalfa, said } = ended;
  const text = `${what} ended with ${code}. ${said}`.trim();
  if (code === REFUSED)
    return new CheckStopped(`${what}: refused, this run did not make that folder.`);
  if (far && code === 255)
    return new CheckStopped(
      // Its own words can hold an address that it looked up, which nobody could mask.
      `${what}: ssh did not get through to the project computer. Try it yourself with the same name.`,
    );
  // 126 and 127 are the shell's own: the program is not there.
  if (typeof code === "string" || code === 126 || code === 127) return new CheckStopped(text);
  return kalfa ? new ProductWrong(text) : new CheckStopped(text);
};

interface Begun {
  readonly env: Readonly<Record<string, string>>;
  readonly cwd?: string;
}
/** Starts a program that only its own end or the end of its input can stop. */
const begin = (command: string, args: readonly string[], { env, cwd }: Begun) => {
  const child = spawn(command, args, { env, ...(cwd && { cwd }) });
  const out: Buffer[] = [];
  const errors: Buffer[] = [];
  child.stdout.on("data", (data: Buffer) => out.push(data));
  child.stderr.on("data", (data: Buffer) => errors.push(data));
  // A program that ends early closes its input. Its end says why.
  child.stdin.on("error", () => {});
  const ended = new Promise<number | string>((resolve) => {
    child.on("error", (error: NodeJS.ErrnoException) => resolve(error.code ?? "an error"));
    child.on("close", (code, signal) => resolve(code ?? signal ?? "no code"));
  });
  return {
    write: (text: string) => child.stdin.write(text),
    end: (input?: Buffer | string) =>
      input === undefined ? child.stdin.end() : child.stdin.end(input),
    out: () => Buffer.concat(out),
    errors: () => Buffer.concat(errors).toString("utf8").trim(),
    ended,
  };
};
/** The environment of every command that is not `kalfa`: no home, no setting of this person. */
export const plain = () => ({
  PATH: process.env["PATH"] ?? "",
  LANG: "en_US.UTF-8",
  // `ssh` finds its own settings without HOME. Its agent it cannot find by itself.
  ...(process.env["SSH_AUTH_SOCK"] && { SSH_AUTH_SOCK: process.env["SSH_AUTH_SOCK"] }),
  // Without this, `tar` on a Mac adds files of its own.
  COPYFILE_DISABLE: "1",
});
/** Runs one command here to its end. */
export const run = async (
  command: string,
  args: readonly string[],
  options: Partial<Begun> & { readonly input?: Buffer | string } = {},
) => {
  const child = begin(command, args, { env: plain(), ...options });
  child.end(options.input ?? "");
  const code = await child.ended;
  return { code, out: child.out(), errors: child.errors() };
};

export const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const FOLDER = ".local/share/kalfa-check";
/** The home of the person who started the check. Only their run's folder is used in it. */
const homeHere = () => process.env["HOME"] || homedir();
/** Where a run's folder is here, whoever made what is there. */
export const pathHere = (run: string) => join(homeHere(), FOLDER, run);
/** A folder of a run, on one computer. The word in its mark was made for this run alone. */
export const Made = Schema.Struct({
  run: Schema.String.check(Schema.isPattern(/^run-[0-9a-f]{8}$/u)),
  // Never empty: to the shell a folder without a mark says nothing, and that would be the same.
  mark: Schema.String.check(Schema.isUUID()),
  /** Its real path when it was made. */
  real: Schema.String,
});
export type Made = typeof Made.Type;
/** The name and the mark of a run, or nothing is done. Each path that the check changes ends in this name, so it can never be a folder above it. */
const sure = <A extends Omit<Made, "real">>(made: A): A => {
  if (!Schema.is(Made.fields.run)(made.run) || !Schema.is(Made.fields.mark)(made.mark))
    throw new CheckStopped("Refused: that is no folder of a run.");
  return made;
};
/** What is at a path now. */
export type There =
  | { readonly kind: "nothing" | "link" | "file" }
  | { readonly kind: "folder"; readonly mark?: string; readonly real: string };
/** Whether a run may write into, or remove, what is at the path of its folder. */
export const isOurs = (there: There, made: Made) =>
  there.kind === "folder" && there.mark === made.mark && there.real === made.real;
const lookAt = async (path: string): Promise<There> => {
  const stat = await lstat(path).catch(() => undefined);
  if (!stat) return { kind: "nothing" };
  if (stat.isSymbolicLink()) return { kind: "link" };
  if (!stat.isDirectory()) return { kind: "file" };
  const mark = await readFile(join(path, "mark"), "utf8").catch(() => undefined);
  return { kind: "folder", real: await realpath(path), ...(mark !== undefined && { mark }) };
};
/** The shell's own form of `isOurs`. It leaves the shell in the folder. */
const guard = (made: Made) => {
  const { run, mark, real } = sure(made);
  return [
    `d="$HOME/${FOLDER}/${run}"`,
    `[ -d "$d" ] && [ ! -L "$d" ] && [ "$(cat "$d/mark" 2>/dev/null)" = ${quoted(mark)} ] && [ "$(cd "$d" && pwd -P)" = ${quoted(real)} ] || exit ${REFUSED}`,
    `cd "$d" || exit ${REFUSED}`,
  ].join("\n");
};

export const here = {
  /** Makes the folder of a run. One that exists is refused, whatever it is. */
  make: async (run: string): Promise<Made> => {
    const all = join(homeHere(), FOLDER);
    await mkdir(all, { recursive: true, mode: 0o700 });
    const path = join(all, run);
    await mkdir(path, { mode: 0o700 }).catch(() => {
      throw new CheckStopped(`The folder ${path} exists already.`);
    });
    const mark = randomUUID();
    await writeFile(join(path, "mark"), mark, { mode: 0o600, flag: "wx" });
    return { run, mark, real: await realpath(path) };
  },
  /** The real path of a run's folder, once it is sure that the run made what is there. One spelling, so a search for its programs finds them. */
  folder: async (made: Made) => {
    const path = pathHere(sure(made).run);
    if (!isOurs(await lookAt(path), made))
      throw new CheckStopped(`Refused: this run did not make ${path}.`);
    return made.real;
  },
  remove: async (made: Made) => rm(await here.folder(made), { recursive: true }),
};

const SSH = [
  "BatchMode=yes",
  "ConnectTimeout=5",
  "ServerAliveInterval=15",
  "ControlPath=none",
  // No greeting and no warning of its own between the words of the other computer.
  "LogLevel=ERROR",
].flatMap((option) => ["-o", option]);
/** How a line of shell reaches the project computer: a command here, and its arguments. */
type Reach = (script: string) => readonly [command: string, args: readonly string[]];
/** What a line there starts with: a shell with these few variables and nothing else. The login shell of a person can set a `CDPATH`, functions with the
 * names of our commands, options of the shell or of `grep`, or another PATH, and each would change what a line does. It keeps the umask of the person,
 * since the product has to be right under it. */
const CLEAN =
  'exec /usr/bin/env -i HOME="$HOME" SHELL="$SHELL" USER="$USER" LOGNAME="$LOGNAME" LANG=en_US.UTF-8 COPYFILE_DISABLE=1 PATH=/usr/bin:/bin:/usr/sbin:/sbin /bin/sh -c';
/** Over `ssh`, by a name of `~/.ssh/config`. The one place that knows of it. */
export const ssh =
  (host: string): Reach =>
  (script) => ["ssh", [...SSH, host, `${CLEAN} ${quoted(script)}`]];
const NO_HOST = new Set(["none", "ssh", "nc", "ncat", "exec"]);
/** The computers in one way through others, as `ssh` writes it: a list of jumps, or a command with their names somewhere in it. */
const jumpsIn = (way: string) =>
  way
    .split(/[\s,]+/u)
    .filter((word) => !/^-|%|^\d+$/u.test(word))
    .map((word) => word.replace(/^ssh:\/\//u, "").replace(/:\d+$/u, ""))
    .filter((word) => word && !word.includes("/") && !NO_HOST.has(word));
/** What the settings of `ssh` put behind this name, and behind each computer on the way. It asks `ssh` itself, which connects to nothing for it. */
export const namesBehind = async (host: string): Promise<Names> => {
  const names: { name: string[]; account: string[] } = { name: [], account: [] };
  const asked = [host];
  // The list grows while it is read. The limit is for names that lead to each other.
  for (const one of asked) {
    if (asked.length > 20) break;
    const { code, out } = await run("ssh", ["-G", one]);
    if (code !== 0) {
      if (one !== host) continue;
      throw new CheckStopped(
        "ssh cannot read its settings for the project computer. Try `ssh -G` with its name.",
      );
    }
    for (const line of out.toString("utf8").split("\n")) {
      const at = line.indexOf(" ");
      const [key, value] = [line.slice(0, at), line.slice(at + 1).trim()];
      if (key === "hostname" || key === "hostkeyalias") names.name.push(value);
      if (key === "user") names.account.push(value);
      if (key !== "proxyjump" && key !== "proxycommand") continue;
      for (const jump of jumpsIn(value)) {
        const [name = "", ...user] = jump.split("@").toReversed();
        names.name.push(name);
        names.account.push(...user);
        if (!asked.includes(name)) asked.push(name);
      }
    }
  }
  return names;
};
/** The project computer. */
export const there = (reach: Reach) => {
  /** A command that is no part of a run's folder. Only a look and the making of the folder are. */
  const bare = async (what: string, script: string, kalfa = false, input: Buffer | string = "") => {
    const { code, out, errors } = await run(...reach(script), { input });
    if (code !== 0)
      throw fault(what, { code, far: true, kalfa, said: `${errors}\n${out.toString("utf8")}` });
    return out;
  };
  const inside = async (
    made: Made,
    what: string,
    script: string,
    { kalfa = false, input = "" as Buffer | string } = {},
  ) => bare(what, `${guard(made)}\n${script}`, kalfa, input);
  return {
    look: async () => facts((await bare("The first look", LOOK)).toString("utf8")),
    make: async (made: Made): Promise<Made> => {
      const { run, mark } = sure(made);
      const script = [
        "umask 077",
        `mkdir -p "$HOME/${FOLDER}" && cd "$HOME/${FOLDER}" && mkdir ${run} && cd ${run} || exit 1`,
        `printf %s ${quoted(mark)} > mark && pwd -P`,
      ].join("\n");
      const real = await bare("A new folder there", script);
      return { run, mark, real: real.toString("utf8").trim() };
    },
    inside,
    /** What is under the name of this run there. The clean-up asks, since a run can be cut between any two words of `ssh`. */
    find: async (made: Made) => {
      const { run, mark } = sure(made);
      const script = [
        `d="$HOME/${FOLDER}/${run}"`,
        `if [ -L "$d" ]; then echo other; elif [ ! -e "$d" ]; then echo nothing`,
        `elif [ -d "$d" ] && [ "$(cat "$d/mark" 2>/dev/null)" = ${quoted(mark)} ]; then echo "ours $(cd "$d" && pwd -P)"`,
        // Cut before the mark was written. `rmdir` takes an empty folder alone.
        `elif rmdir "$d" 2>/dev/null; then echo nothing; else echo other; fi`,
      ].join("\n");
      const said = (await bare("A look for the folder there", script)).toString("utf8").trim();
      return said.startsWith("ours ") ? { run, mark, real: said.slice(5) } : said;
    },
    remove: (made: Made) =>
      inside(made, "The clean-up there", `cd .. && rm -rf -- ${quoted(made.run)}`),
    /** A program that serves until it is told to stop. The first thing the shell says is the process that it becomes. */
    serve: (made: Made, name: string, command: string) =>
      serving(
        name,
        true,
        begin(...reach(`${guard(made)}\necho "$$"\n${command}`), { env: plain() }),
      ),
  };
};
type ProjectComputer = ReturnType<typeof there>;

/** What each computer is asked first. Each answer is a line of its own. */
const WHO = `
card() { route -n get default 2>/dev/null | sed -n 's/.*interface: //p'; }
echo "hardware $(ioreg -rd1 -c IOPlatformExpertDevice | sed -n 's/.*"IOPlatformUUID" = "\\(.*\\)"/\\1/p')"
echo "name $(scutil --get LocalHostName).local"
echo "address $(ipconfig getifaddr "$(card)")"
echo "account $(id -un)"
echo "addresses $(ifconfig | awk '$1 ~ /^inet6?$/ { sub(/%.*/, "", $2); print $2 }' | grep -vE '^(127[.]|::1$|fe80:)' | tr '\\n' ' ')"
`;
/** What the project computer is asked beside that. Its tools are those of a login shell there. */
const LOOK = `${WHO}
login() { "\${SHELL:-/bin/sh}" -lc "command -v $1" </dev/null 2>/dev/null | tail -n 1; }
node=$(login node)
tool=$(login container); [ -n "$tool" ] || { [ ! -x /usr/local/bin/container ] || tool=/usr/local/bin/container; }
echo "home $HOME"
echo "node $node"
[ -z "$node" ] || echo "version $("$node" --version)"
[ -z "$node" ] || echo "port $("$node" -e 'const s=require("node:net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})')"
echo "tool $tool"
[ -z "$tool" ] || echo "service $("$tool" system status --format json 2>/dev/null | tr -d ' \\n' | sed -n 's/.*"status":"\\([a-z]*\\)".*/\\1/p')"
`;
const facts = (said: string) => {
  const all = new Map(
    said.split("\n").map((line) => {
      const [name = "", ...rest] = line.split(" ");
      return [name, rest.join(" ")] as const;
    }),
  );
  return (name: string) => all.get(name) ?? "";
};
export const lookHere = async () => {
  const { code, out, errors } = await run("/bin/sh", ["-c", WHO]);
  if (code !== 0)
    throw fault("The first look here", { code, far: false, kalfa: false, said: errors });
  return facts(out.toString("utf8"));
};
/** Why a run may not begin, or nothing. A check that would look at something else than it says stops here. */
export const whyNot = (about: {
  /** What Git says of the checkout, the Node that this repo needs, and the one that runs here. */
  readonly changes: string;
  readonly node: string;
  readonly runs: string;
  readonly near: (name: string) => string;
  readonly far: (name: string) => string;
  /** The address that the person gave. */
  readonly address: string;
}) => {
  const { changes, node, runs, near, far, address } = about;
  const reasons: readonly (readonly [boolean, string])[] = [
    [!!changes, "The checkout has changes, so its commit does not say what is checked."],
    [runs !== node, `This computer runs Node ${runs}, not ${node}.`],
    [
      !far("hardware") || !near("hardware"),
      "A computer does not say which one it is. Both must be Macs.",
    ],
    [far("hardware") === near("hardware"), "The project computer must be another one than this."],
    [far("version") !== node, `A login shell there finds no Node ${node}.`],
    // The service is one for the whole Mac. Started over another data folder, it would hide the containers of somebody's agents.
    [
      !!far("tool") && far("service") !== "running",
      "The container service there is down. Its owner starts it.",
    ],
    [!address && !far("address"), "The project computer has no address. Set KALFA_CHECK_ADDRESS."],
    [
      !!address && !far("addresses").split(" ").includes(address),
      "KALFA_CHECK_ADDRESS is no address of the project computer that another one can reach.",
    ],
  ];
  return reasons.find(([applies]) => applies)?.[1];
};
/** What must never be in a text of the check. */
export const namesOf = (
  host: string,
  address: string,
  ...computers: readonly ((name: string) => string)[]
): Names => ({
  "project computer": [host],
  name: computers.flatMap((one) => [one("name"), one("name").replace(/\.local$/u, "")]),
  address: [address, ...computers.map((one) => one("address"))],
  home: [homeHere(), ...computers.map((one) => one("home"))],
  account: [userInfo().username, ...computers.map((one) => one("account"))],
});

const State = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ state: Schema.String })),
);
/** A serving `kalfa`, here or there. Only `stop` and `sync` are typed at it, and only `stopped` and `synced` answer them. */
const serving = (name: string, far: boolean, child: ReturnType<typeof begin>) => {
  let code: number | string | undefined;
  void child.ended.then((ended) => (code = ended));
  const lines = () => child.out().toString("utf8").split("\n").slice(0, -1);
  const said = () => `${lines().slice(-12).join("\n")}\n${child.errors()}`.trim();
  /** Waits for a line with one of these states, after the first `from` lines. */
  const until = async (states: readonly string[], ms: number, from = 0) => {
    const end = Date.now() + ms;
    for (;;) {
      const found = lines()
        .slice(from)
        .some((line) => {
          const answer = State(line);
          return answer._tag === "Some" && states.includes(answer.value.state);
        });
      if (found) return true;
      if (code !== undefined) throw fault(name, { code, far, kalfa: true, said: said() });
      if (Date.now() > end) return false;
      await setTimeout(50);
    }
  };
  const needs = async (what: string, met: Promise<boolean>) => {
    if (!(await met)) throw new ProductWrong(`${name} never said ${what}.\n${said()}`);
  };
  return {
    name,
    running: () => code === undefined,
    ready: () => needs("ready", until(["ready", "offline"], 60_000)),
    /** Types `sync` until the project has heard it. */
    synced: async () => {
      const end = Date.now() + 90_000;
      for (;;) {
        const from = lines().length;
        child.write("sync\n");
        if (await until(["synced"], 2_000, from)) return;
        if (Date.now() > end) return needs("synced", Promise.resolve(false));
      }
    },
    /** A program that stays is left as it is, and told. */
    stop: async () => {
      const from = lines().length;
      child.write("stop\n");
      await needs("stopped", until(["stopped"], 60_000, from));
      child.end();
      // A program whose link is down waits up to 30 seconds for the other side.
      const ended = await Promise.race([
        child.ended,
        setTimeout(60_000, "nothing", { ref: false }),
      ]);
      if (ended === "nothing")
        throw new ProductWrong(`${name} said stopped and still runs. It is left running.`);
      if (ended !== 0) throw fault(name, { code: ended, far, kalfa: true, said: said() });
    },
    /** The process it is there, once it has said so. */
    process: () => /^\d+$/u.exec(lines()[0] ?? "")?.[0],
    said,
    /** Every whole line so far. */
    lines,
  };
};
export type Serving = ReturnType<typeof serving>;
export const serveHere = (
  name: string,
  command: string,
  args: readonly string[],
  options: Begun,
): Serving => serving(name, false, begin(command, args, options));

/** A force stop needs all four. Each alone could reach a process of somebody else. */
export const mayForce = (asked: {
  /** The person named this program when they started the check. */
  readonly named: boolean;
  /** This run started the process over `ssh`. */
  readonly started: boolean;
  /** Its command still holds this run's folder. */
  readonly holds: boolean;
  /** The project computer is not this one. */
  readonly apart: boolean;
}) => asked.named && asked.started && asked.holds && asked.apart;
/** Stops a program of this run there, by force. */
export const forceStop = async (
  computer: ProjectComputer,
  made: Made,
  program: Serving,
  asked: { readonly named: boolean; readonly apart: boolean },
) => {
  const id = program.running() ? program.process() : undefined;
  const command =
    id &&
    (await computer.inside(made, "A look at a process", `ps -ww -p ${id} -o command= || true`));
  const holds = !!command && command.toString("utf8").includes(`${made.real}/`);
  if (!id || !mayForce({ ...asked, started: id !== undefined, holds }))
    throw new CheckStopped(`Refused: ${program.name} may not be stopped by force.`);
  // Asked once more in the same breath: the process of a second ago may have ended, and its number may be another's.
  await computer.inside(
    made,
    "A force stop there",
    `case "$(ps -ww -p ${id} -o command=)" in *${quoted(made.real + "/")}*) kill -KILL ${id};; *) exit ${REFUSED};; esac`,
  );
};

/** Every process, in `$all`. A `ps` that fails or says nothing is no "nothing runs", so the line ends there. */
const PS =
  'all="$(ps -axww -o pid=,command=)" && [ -n "$all" ] || { echo "ps does not say what runs." >&2; exit 1; }';
export const scripts = {
  /** The build's files in one line, the same on both computers. */
  sum: "cd install && find . -type f -exec shasum -a 256 {} + | LC_ALL=C sort | shasum -a 256",
  /** Other people's `kalfa` processes and containers, to tell a change afterwards. */
  others: (run: string, tool: string) =>
    [
      PS,
      `printf '%s\\n' "$all" | grep '/kalfa ' | grep -vF -e grep -e ${quoted(run)} | awk '{print "process " $1}'`,
      ...(tool ? [`${quoted(tool)} list --all --quiet | sed 's/^/container /'`] : []),
      "true",
    ].join("\n"),
  /** The programs of a run that are still there. It starts in the run's folder. */
  left: `${PS}\nprintf '%s\\n' "$all" | grep -F "$(pwd -P)/install/" || true`,
};
export const runName = () => "run-" + randomUUID().slice(0, 8);
/** The folder of a home, and of the `kalfa` and Node that its programs use: nothing of the person who started the check. */
export const kalfaEnv = (home: string, node: string, ...first: readonly string[]) => ({
  HOME: home,
  PATH: [...first, dirname(node), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
  LANG: "en_US.UTF-8",
});
