/**
 * A scripted `container` command and a scripted computer beside it, in memory. It keeps containers, volumes, networks
 * and one rule table for each running container. It proves order, refusals and arguments. It proves nothing about the
 * real tool, and nothing about what its rules close.
 */
import { BlockList } from "node:net";

import { Effect, PlatformError, Predicate, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";

import { makeWith } from "./containers.ts";
import type { Computer } from "./internal/computer.ts";
import { type Settings, Spec } from "./values.ts";

export const GATEWAY = "10.1.0.1";
/** A public address, as a computer on a university or company network may have. */
export const PUBLIC = "21.2.3.4";
export const DIGEST = `sha256:${"ab".repeat(32)}`;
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
  | "program"
  | "other";

export type Reply =
  | { readonly code: number; readonly out?: string | Stream.Stream<Uint8Array> }
  | "hang"
  | "cannot start";

type Kind = "container" | "volume" | "network";
interface Thing {
  readonly id: number;
  readonly labels: Record<string, string>;
  /** A container's arguments, and what is true of it now. */
  readonly args: ReadonlyArray<string>;
  running: boolean;
  /** The network it was created on, which it keeps. Another one of that name is not it. */
  readonly network?: number | undefined;
  /** Whether the agent's user got a volume from root. */
  owned?: boolean;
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
export const bytes = (value: string) => new TextEncoder().encode(value);

export const RIGHTS = [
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
  const things: Record<Kind, Map<string, Thing>> = {
    container: new Map(),
    volume: new Map(),
    network: new Map(),
  };
  const calls: Array<{ readonly step: Step; readonly args: ReadonlyArray<string> }> = [];
  /** What each command was given on stdin, in the order of `calls`. */
  const inputs: Array<string> = [];
  /** Answers one step in the tool's place, until it is cleared. */
  let fault: ((step: Step, usual: () => Reply) => Reply | undefined) | undefined;
  let ids = 0;
  let word = "";
  let visitors = 0;
  let children = 0;
  let removedImage = false;

  const labels = (args: ReadonlyArray<string>) =>
    Object.fromEntries(
      args.flatMap((arg, at) => {
        const pair = args[at - 1] === "--label" ? arg : undefined;
        const cut = pair?.indexOf("=") ?? 0;
        return pair === undefined ? [] : [[pair.slice(0, cut), pair.slice(cut + 1)]];
      }),
    );
  const add = (kind: Kind, name: string, args: ReadonlyArray<string>, network?: number): Reply => {
    if (things[kind].has(name)) return { code: 1 };
    things[kind].set(name, {
      id: ++ids,
      labels: labels(args),
      args,
      running: false,
      table: undefined,
      network,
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
  const stop = (one: Thing) => {
    one.running = false;
    one.table = undefined;
  };

  const classify = (args: ReadonlyArray<string>): Step => {
    const [first, second] = args;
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
    if (has("-f")) return "load";
    if (args.some((arg) => /\bdelete\b/.test(arg))) return agent ? "unload" : "other";
    if (has("/usr/sbin/nft") && !agent) return "count";
    return "program";
  };
  /** The table a gated start names, which must come before the change of user. */
  const gated = (args: ReadonlyArray<string>) =>
    args.slice(0, args.indexOf("/usr/bin/setpriv")).find((arg) => arg.startsWith("kalfa_"));

  const usual = (step: Step, args: ReadonlyArray<string>, input: string): Reply => {
    const name =
      args[0] === "exec" ? (args[args.indexOf("--user") + 2] ?? "") : (args.at(-1) ?? "");
    const one = things.container.get(name);
    switch (step) {
      case "list container":
      case "list volume":
      case "list network":
        return list(step.slice(5) as Kind);
      case "image":
        return removedImage
          ? { code: 1 }
          : json([{ configuration: { descriptor: { digest: DIGEST } } }]);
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
      case "delete network":
        return { code: !one && things[step.slice(7) as Kind].delete(name) ? 0 : 1 };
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
    if (table !== undefined && table !== one.table?.name) return { code: 97 };
    const to = args.slice(args.indexOf("connect") + 2);
    switch (step) {
      case "own":
        things.volume.get(name)!.owned = true;
        return { code: 0 };
      case "rights":
        return {
          code: 0,
          out: things.volume.get(name)?.owned ? RIGHTS : RIGHTS.replace("writable /session\n", ""),
        };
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
      case "program":
        return { code: 0, out: input };
      default:
        return { code: 2 };
    }
  };

  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (!ChildProcess.isStandardCommand(command)) return yield* Effect.die("a pipe");
      const args = command.args.filter(Predicate.isString);
      const step = classify(args);
      const { stdin } = command.options;
      const input = text.decode(
        yield* Effect.orDie(Stream.mkUint8Array(Stream.isStream(stdin) ? stdin : Stream.empty)),
      );
      calls.push({ step, args });
      inputs.push(input);
      // A real command takes a moment, so two at once can meet.
      yield* Effect.yieldNow;
      const normal = () => usual(step, args, input);
      const reply = fault?.(step, normal) ?? normal();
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
        stderr: Stream.empty,
        all: stdout,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      });
    }),
  );
  const computer: Computer = {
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
    things,
    calls,
    inputs,
    steps: () => calls.map(({ step }) => step),
    children: () => children,
    visit: (more = 1) => (visitors += more),
    say: () => word,
    breakAt: (next: typeof fault) => (fault = next),
    dropImage: () => (removedImage = true),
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
