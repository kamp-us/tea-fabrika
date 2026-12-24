/**
 * A scripted `container` command and a scripted computer beside it, in memory. It keeps containers, volumes, networks
 * and one rule table for each running container, all in the data folder its service runs over. It proves order, refusals
 * and arguments. It proves nothing about the real tool, and nothing about what its rules close.
 */
import { BlockList } from "node:net";

import { Effect, PlatformError, Predicate, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";

import { makeWith } from "./containers.ts";
import samples from "./fixtures/container-1.8.0.json" with { type: "json" };
import type { Computer } from "./internal/computer.ts";
import { type Settings, Spec } from "./values.ts";

export const GATEWAY = "10.1.0.1";
/** A public address, as a computer on a university or company network may have. */
export const PUBLIC = "21.2.3.4";
export const DIGEST = `sha256:${"ab".repeat(32)}`;
/** The file in the image that closes vsock. */
export const FILTER = "/usr/lib/kalfa/vsock-filter.bpf";
const HOST_PUBLIC_V6 = "2600::7";

/** The steps of an open, in order, by what the tool is asked to do. */
export const STEPS = [
  "list container",
  "list volume",
  "list network",
  "stop",
  "inspect stopped",
  "start",
  "inspect running",
  "own",
  "home",
  "rights",
  "reach",
  "load",
  "unload",
  "refused",
  "count",
] as const;
export type Step =
  | (typeof STEPS)[number]
  | "image"
  | "create container"
  | "create volume"
  | "create network"
  | "delete container"
  | "delete volume"
  | "delete network"
  | "filter"
  | "program"
  | "status"
  | "ps"
  | "start service"
  | "other";

export type Reply =
  | {
      readonly code: number;
      readonly out?: string | Stream.Stream<Uint8Array>;
      readonly err?: string;
      /** Who ended: the program, or our check before it, or the tool before either. */
      readonly by?: "check" | "tool";
    }
  | "hang"
  | "cannot start";

/** What our check before a program says on its error output, first of all: the rules are gone, or they are there. */
export const GONE = "kalfa: the rules are gone, so no program was started\n";
export const THERE = "kalfa: the rules are there\n";

/** What the tool answers while no service runs. The list of containers has words of its own before the ones it shares. */
export const down = (step: Step): Reply => {
  const { code, stderr } =
    samples[
      step === "list container"
        ? "down-list"
        : step === "list network"
          ? "down-network"
          : step === "image"
            ? "down-image"
            : "down-volume"
    ];
  return { code, err: stderr, by: "tool" };
};
/** What `system status` says then. */
export const UNREGISTERED: Reply = { code: 1, out: JSON.stringify(samples["down-status"]) };
/** The data folder of a service that was told no other. */
export const USUAL = "/data/usual";

type Kind = "container" | "volume" | "network";
/** All that one data folder of the service holds. */
interface Data {
  readonly things: Record<Kind, Map<string, Thing>>;
  /** The digest of its one image, if it has one. */
  image: string | undefined;
}
interface Thing {
  readonly id: number;
  readonly labels: Record<string, string>;
  /** A container's arguments, and what is true of it now. */
  readonly args: ReadonlyArray<string>;
  running: boolean;
  /** The network it was created on, which it keeps. Another one of that name is not it. */
  readonly network?: number | undefined;
  /** The digest of the image that a container was made from. It keeps that when the image's name moves. */
  readonly image?: string | undefined;
  /** A volume's top folder: whether the agent's user got it from root, and its mode, which stays with the files. */
  owned?: boolean;
  mode?: number;
  table: { name: string; text: string; packets: number } | undefined;
}

/** Whether a line of the rules rejects an address, so rules that forget one do not pass here. */
export const closes = (rules: string, address: string) => {
  const closed = new BlockList();
  for (const line of rules.split("\n"))
    if (line.includes("reject"))
      for (const [, network, length] of line.matchAll(/([\d.]+)\/(\d+)/g))
        closed.addSubnet(network!, Number(length));
  return closed.check(address);
};

const text = new TextDecoder();

/** Swift compares whole characters, so `=` with an accent on it is not `=`. */
const characters = new Intl.Segmenter("en", { granularity: "grapheme" });
/** Swift's `split`, which both of the tool's label readers use: empty parts are dropped, and cost no split. */
const split = (label: string, most: number) => {
  const parts: Array<string> = [];
  let part = "";
  for (const { segment } of characters.segment(label))
    if (segment !== "=" || parts.length === most) part += segment;
    else if (part !== "") {
      parts.push(part);
      part = "";
    }
  return part === "" ? parts : [...parts, part];
};
const KEY = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?([./][a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
/** The labels as container 1.8.0 keeps them, or nothing where it refuses them. It has one reader for each kind. */
const LABELS: Record<Kind, (pairs: ReadonlyArray<string>) => Record<string, string> | undefined> = {
  // `Parser.labels`
  container: (pairs) => {
    const all = pairs.map((pair) => split(pair, 2));
    return all.every(({ length }) => length === 1 || length === 2)
      ? Object.fromEntries(all.map(([key = "", value = ""]) => [key, value]))
      : undefined;
  },
  // `Utility.parseKeyValuePairs`
  volume: (pairs) =>
    Object.fromEntries(
      pairs.map((pair) => {
        const [key = "", value] = split(pair, 1);
        return value === undefined ? [pair, ""] : [key, value];
      }),
    ),
  // The same, and then `ResourceLabels`
  network: (pairs) => {
    const labels = LABELS.volume(pairs) ?? {};
    return Object.entries(labels).every(
      ([key, value]) => key.length <= 128 && KEY.test(key) && `${key}=${value}`.length <= 4096,
    )
      ? labels
      : undefined;
  },
};
/** The names it takes for each kind. */
const NAMES: Record<Kind, RegExp> = {
  container: /^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,62}$/,
  volume: /^[A-Za-z0-9][A-Za-z0-9_.-]*$/,
  network: /^[a-z0-9]([a-z0-9._-]{0,61}[a-z0-9])?$/,
};
export const bytes = (value: string) => new TextEncoder().encode(value);

export const RIGHTS = [
  "ordinary open, vsock 129, io_uring 129",
  "Name:\tcat",
  "Uid:\t1000\t1000\t1000\t1000",
  "Gid:\t1000\t1000\t1000\t1000",
  "Groups:\t",
  ...["Inh", "Prm", "Eff", "Bnd", "Amb"].map((set) => `Cap${set}:\t0000000000000000`),
  "NoNewPrivs:\t1",
  "/dev/vda / ext4 ro,relatime 0 0",
  "/dev/vdb /session ext4 rw,relatime 0 0",
  "tmpfs /tmp tmpfs rw,relatime 0 0",
  "writable /tmp",
  "writable /dev/shm",
  "writable /dev/mqueue",
  "writable /session",
  "looked 1",
  "",
].join("\n");

export const world = () => {
  const empty = (image?: string): Data => ({
    things: { container: new Map(), volume: new Map(), network: new Map() },
    image,
  });
  const folders = new Map([[USUAL, empty(DIGEST)]]);
  /** Folders on a disk that is not connected, and on one that does not answer. */
  const away = new Set<string>();
  const stuck = new Set<string>();
  /** Every folder that was asked for, each time. */
  const looks: Array<string> = [];
  /** The folder the service runs over, or ran over last, and what it holds. */
  let folder = USUAL;
  let data = folders.get(USUAL)!;
  let { things } = data;
  let up = true;
  const calls: Array<{
    readonly step: Step;
    readonly args: ReadonlyArray<string>;
    /** Whether it was given no input at all, so that a question ends it. */
    readonly mute: boolean;
  }> = [];
  /** What each command was given on stdin, in the order of `calls`. */
  const inputs: Array<string> = [];
  /** Answers one step in the tool's place, until it is cleared. */
  let fault: ((step: Step, usual: () => Reply) => Reply | undefined) | undefined;
  let ids = 0;
  let word = "";
  let visitors = 0;
  let children = 0;

  const add = (kind: Kind, name: string, args: ReadonlyArray<string>, network?: number): Reply => {
    const labels = LABELS[kind](args.filter((_, at) => args[at - 1] === "--label"));
    if (things[kind].has(name) || !NAMES[kind].test(name) || !labels) return { code: 1 };
    things[kind].set(name, {
      id: ++ids,
      labels,
      args,
      running: false,
      table: undefined,
      network,
      ...(kind === "container" ? { image: data.image } : {}),
    });
    return { code: 0 };
  };
  const after = (args: ReadonlyArray<string>, flag: string) => args[args.indexOf(flag) + 1] ?? "";
  const json = (value: unknown): Reply => ({ code: 0, out: JSON.stringify(value) });
  const list = (kind: Kind) =>
    json(
      [...things[kind]].map(([id, one]) => ({
        id,
        configuration: { labels: one.labels },
        status: {},
      })),
    );
  const modeOf = ({ mode = 0o755 }: Thing) => mode;
  const stop = (one: Thing) => {
    one.running = false;
    one.table = undefined;
  };

  /** Where no service runs, one starts. It makes a folder that is not there, and one that runs is left as it is. */
  const startService = (over: string) => {
    if (up) return;
    if (!folders.has(over) || away.delete(over)) folders.set(over, empty());
    up = true;
    folder = over;
    data = folders.get(over)!;
    ({ things } = data);
  };

  const classify = (args: ReadonlyArray<string>): Step => {
    const [first, second] = args;
    if (first === "system")
      return second === "status" ? "status" : second === "start" ? "start service" : "other";
    const has = (arg: string) => args.includes(arg);
    if (first === "volume" || first === "network") {
      if (second === "list") return `list ${first}`;
      if (second === "create") return `create ${first}`;
      return second === "delete" ? `delete ${first}` : "other";
    }
    if (first === "image") return "image";
    if (first === "list") return "list container";
    if (first === "create") return "create container";
    if (first === "delete") return "delete container";
    if (first === "stop" || first === "start") return first;
    if (first === "inspect")
      return things.container.get(second ?? "")?.running ? "inspect running" : "inspect stopped";
    if (first !== "exec") return "other";
    const agent = has("/usr/bin/setpriv");
    if (args.some((arg) => arg.includes("/proc/self/status"))) return agent ? "rights" : "other";
    if (has("connect")) return has("/usr/bin/setpriv") && gated(args) ? "refused" : "reach";
    if (has("/usr/bin/chown")) return "own";
    if (has("/usr/bin/chmod")) return "home";
    if (has("-f")) return "load";
    if (args.some((arg) => /\bdelete\b/.test(arg))) return agent ? "unload" : "other";
    if (has("/usr/sbin/nft") && !agent) return "count";
    if (has(FILTER) && !agent) return "filter";
    return "program";
  };
  /** The table a gated start names, which must come before the change of user. */
  const gated = (args: ReadonlyArray<string>) =>
    args.slice(0, args.indexOf("/usr/bin/setpriv")).find((arg) => arg.startsWith("kalfa_"));

  const usual = (step: Step, args: ReadonlyArray<string>, input: string): Reply => {
    if (step === "ps")
      return {
        code: 0,
        out: `/usr/sbin/distnoted\n${up ? "/usr/local/bin/container-apiserver\n" : ""}/bin/ps\n`,
      };
    if (step === "status")
      return up
        ? json({ ...samples.status, paths: { ...samples.status.paths, appRoot: folder } })
        : UNREGISTERED;
    if (step === "start service") {
      startService(args.includes("--app-root") ? after(args, "--app-root") : USUAL);
      // Without the flag it asks about a kernel, and nobody answers.
      return { code: args.includes("--disable-kernel-install") ? 0 : 1 };
    }
    if (!up) return down(step);
    const name =
      args[0] === "exec" ? (args[args.indexOf("--user") + 2] ?? "") : (args.at(-1) ?? "");
    const one = things.container.get(name);
    switch (step) {
      case "list container":
      case "list volume":
      case "list network":
        return list(step.slice(5) as Kind);
      case "image":
        return data.image === undefined
          ? { code: 1 }
          : json([{ configuration: { descriptor: { digest: data.image } } }]);
      case "create volume":
      case "create network":
        return add(step.slice(7) as Kind, name, args);
      case "create container": {
        const [volume = ""] = after(args, "--volume").split(":");
        // The real tool makes a missing volume silently too.
        if (!things.volume.has(volume)) add("volume", volume, []);
        const network = things.network.get(after(args, "--network"));
        return network ? add("container", after(args, "--name"), args, network.id) : { code: 1 };
      }
      case "delete container":
        return { code: things.container.delete(name) ? 0 : 1 };
      case "delete volume":
      case "delete network": {
        const kind = step.slice(7) as Kind;
        // It keeps what a container still refers to, and its own network.
        const own = things[kind].get(name)?.labels["com.apple.container.resource.role"];
        return { code: !one && own !== "builtin" && things[kind].delete(name) ? 0 : 1 };
      }
      case "stop":
        if (!one) return { code: 1 };
        stop(one);
        return { code: 0 };
      case "start":
        if (!one || !things.volume.has(name)) return { code: 1 };
        if (things.network.get(name)?.id !== one.network) return { code: 1 };
        one.running = true;
        return { code: 0 };
      case "inspect stopped":
      case "inspect running": {
        if (!one) return { code: 1 };
        const [volume, destination] = after(one.args, "--volume").split(":");
        return json([
          {
            id: name,
            configuration: {
              image: { descriptor: { digest: one.image }, reference: "test/agent:1" },
              labels: one.labels,
              mounts: [
                { type: { volume: { name: volume } }, source: "volume.img", destination },
                { type: { tmpfs: {} }, source: "tmpfs", destination: "/tmp" },
              ],
            },
            status: {
              state: one.running ? "running" : "stopped",
              networks: one.running ? [{ network: name, ipv4Gateway: GATEWAY }] : [],
            },
          },
        ]);
      }
      default:
        break;
    }
    // Everything else is an `exec`.
    if (!one?.running) return { code: 1 };
    const table = gated(args);
    if (table !== undefined && table !== one.table?.name)
      return { code: 97, by: "check", err: "Error: No such table\n" };
    const to = args.slice(args.indexOf("connect") + 2);
    switch (step) {
      case "own":
        things.volume.get(name)!.owned = true;
        return { code: 0 };
      case "home": {
        const volume = things.volume.get(name)!;
        // Only an owner may change a mode, whatever the mode is. Root has no right past that here.
        const owner = (volume.owned ?? false) === args.includes("/usr/bin/setpriv");
        if (!owner || !args.includes("u+rwx")) return { code: 1 };
        volume.mode = modeOf(volume) | 0o700;
        return { code: 0 };
      }
      case "rights": {
        const volume = things.volume.get(name)!;
        const may = volume.owned ? modeOf(volume) : 0;
        // A look into a home that is closed to writing finds what is open in it.
        const seen =
          may & 0o200 ? "writable /session\n" : may & 0o100 ? "writable /session/deep\n" : "";
        return { code: 0, out: RIGHTS.replace("writable /session\n", seen) };
      }
      case "reach":
      case "refused":
        return {
          code: 0,
          out: to
            .map((address) => {
              if (address.includes(":"))
                return `${address} bash: socket: Address family not supported by protocol\n`;
              if (one.table && closes(one.table.text, address)) {
                one.table.packets += 1;
                return `${address} bash: connect: No route to host\n`;
              }
              visitors += 1;
              return `${address} ${word}\n`;
            })
            .join(""),
        };
      case "load":
        one.table = { name: /table inet (\S+)/.exec(input)?.[1] ?? "", text: input, packets: 0 };
        return { code: 0 };
      case "unload":
        return {
          code: 0,
          out: "netlink: Error: cache initialization failed: Operation not permitted\nended 1\n",
        };
      case "count":
        return args.at(-1) === one.table?.name
          ? {
              code: 0,
              out: `ip daddr { 10.0.0.0/8,\n 0.0.0.0/8 } counter packets ${one.table?.packets} bytes 9 reject`,
            }
          : { code: 1 };
      // The file is there.
      case "filter":
        return { code: 0 };
      case "program":
        return { code: 0, out: input };
      default:
        return { code: 2 };
    }
  };

  /** What comes on error output. The check speaks before the program does, if it is asked to say that it passed. */
  const heard = (args: ReadonlyArray<string>, { err = "", by }: Exclude<Reply, string>) => {
    if (by === "tool" || gated(args) === undefined) return err;
    if (by === "check") return GONE + err;
    return args.some((arg) => arg.includes(THERE.trim())) ? THERE + err : err;
  };

  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die("a pipe");
      // What is not whole Unicode does not survive the way to another program.
      const args = command.args.filter(Predicate.isString).map((arg) => text.decode(bytes(arg)));
      const step = command.command === "/bin/ps" ? "ps" : classify(args);
      const { stdin } = command.options;
      const input = text.decode(
        yield* Effect.orDie(Stream.mkUint8Array(Stream.isStream(stdin) ? stdin : Stream.empty)),
      );
      calls.push({ step, args, mute: stdin === "ignore" });
      inputs.push(input);
      // A real command takes a moment, so two at once can meet.
      yield* Effect.yieldNow;
      const normal = () => usual(step, args, input);
      const answer = fault?.(step, normal) ?? normal();
      const reply = typeof answer === "string" ? answer : { ...answer, err: heard(args, answer) };
      if (reply === "cannot start")
        return yield* PlatformError.badArgument({ module: "Tool", method: "spawn" });
      children += 1;
      yield* Effect.addFinalizer(() => Effect.sync(() => (children -= 1)));
      const hangs = reply === "hang";
      const code = ChildProcessSpawner.ExitCode(hangs ? 0 : reply.code);
      const out = hangs ? undefined : reply.out;
      const stdout = hangs
        ? Stream.never
        : Predicate.isString(out)
          ? Stream.make(bytes(out))
          : (out ?? Stream.empty);
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: hangs ? Effect.never : Effect.succeed(code),
        exitStatus: hangs ? Effect.never : Effect.succeed({ _tag: "Exited", code }),
        isRunning: Effect.succeed(hangs),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout,
        stderr: hangs || !reply.err ? Stream.empty : Stream.make(bytes(reply.err)),
        all: stdout,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
  const computer: Computer = {
    data: USUAL,
    there: (path) =>
      Effect.suspend(() => {
        looks.push(path);
        return stuck.has(path)
          ? Effect.never
          : Effect.succeed(folders.has(path) && !away.has(path));
      }),
    addresses: Effect.succeed([
      { address: GATEWAY, family: "IPv4", cidr: `${GATEWAY}/24` },
      { address: PUBLIC, family: "IPv4", cidr: `${PUBLIC}/16` },
      { address: HOST_PUBLIC_V6, family: "IPv6", cidr: `${HOST_PUBLIC_V6}/64` },
    ]),
    listen: (said) =>
      Effect.sync(() => {
        word = said;
        visitors = 0;
        return { port: 4000, visitors: Effect.sync(() => visitors) };
      }),
  };

  return {
    /** What the folder of the service holds, also while the service is down. */
    get things() {
      return things;
    },
    calls,
    inputs,
    steps: () => calls.map(({ step }) => step),
    children: () => children,
    visit: (more = 1) => (visitors += more),
    say: () => word,
    breakAt: (next: typeof fault) => (fault = next),
    dropImage: () => (data.image = undefined),
    /** The one image name leads to this digest from now on. */
    moveImage: (digest: string) => (data.image = digest),
    service: {
      /** The folder it runs over, or nothing while it is down. */
      over: () => (up ? folder : undefined),
      /** What a restart of the Mac does: it ends, and every container with it. */
      stop: () => {
        for (const one of things.container.values()) stop(one);
        up = false;
      },
      /** What a person does with `container system start`. */
      start: (over = USUAL) => startService(over),
      /** A folder an earlier service used, which holds an image or nothing. */
      folder: (path: string, image?: string) => folders.set(path, empty(image)),
      /** Whether the disk with this folder is connected. */
      connect: (path: string, there: boolean) => (there ? away.delete(path) : away.add(path)),
      /** Whether that disk never answers. */
      stick: (path: string, sticks = true) => (sticks ? stuck.add(path) : stuck.delete(path)),
      looks,
    },
    /** What a person at the computer does with the tool, past this package. */
    restart: (name: string) => {
      const one = things.container.get(name)!;
      stop(one);
      one.running = true;
    },
    make: (settings?: Partial<Settings>) =>
      makeWith(computer, settings).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ),
  };
};

let names = 0;
export const spec = (more: Partial<typeof Spec.Type> = {}) =>
  Spec.make({
    name: `t-${++names}`,
    labels: { "test.owner": "one", "test.job": "7" },
    image: `test/agent:1@${DIGEST}`,
    ...more,
  });

/** Runs an effect while the test clock runs on, so a hung command meets its time limit. */
export const inTime = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(
    effect,
    Effect.gen(function* () {
      // Whatever is not waiting for the clock gets well past its next command first.
      for (let turn = 0; turn < 100; turn++) yield* Effect.yieldNow;
      yield* TestClock.adjust("1 second");
    }).pipe(Effect.forever),
  );

/** Runs an effect in a scope of its own, and answers its failure. */
export const refusal = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(Effect.scoped(effect));
