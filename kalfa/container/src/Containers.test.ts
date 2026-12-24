// C1 to C7 on the scripted tool. They prove order, refusals and arguments, never what the real tool does.
import { execFile, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect, Fiber, Schema, Stream } from "effect";
import { ChildProcess } from "effect/process";

import samples from "./fixtures/container-1.8.0.json" with { type: "json" };
import { type Guest, Job, Refused } from "./index.ts";
import * as Answers from "./internal/answers.ts";
import {
  bytes,
  closes,
  DIGEST,
  GATEWAY,
  GONE,
  inTime,
  PUBLIC,
  refusal,
  type Reply,
  RIGHTS,
  spec,
  STEPS,
  type Step,
  THERE,
  world,
} from "./Tool.test-support.ts";
import { SETUP, Spec } from "./values.ts";

it("C1 format: the reader takes what the real tool answered", () => {
  const json = (name: keyof typeof samples) => bytes(JSON.stringify(samples[name]));
  const labels = { "kalfa.probe": "1" };
  const one = [{ name: "kalfa-probe", labels }];
  for (const name of ["list-running", "list-stopped", "volume", "network"] as const)
    expect(Effect.runSync(Answers.things(json(name)))).toEqual(one);
  expect(Effect.runSync(Answers.things(json("list-empty")))).toEqual([]);
  expect(Effect.runSync(Answers.digest(json("image")))).toBe(`sha256:${"1".repeat(64)}`);
  const mounts = [
    { destination: "/tmp", tmpfs: true, volume: undefined },
    { destination: "/run", tmpfs: true, volume: undefined },
    { destination: "/session", tmpfs: false, volume: "kalfa-probe" },
  ];
  expect(Effect.runSync(Answers.container(json("inspect-running")))).toMatchObject({
    state: "running",
    image: `sha256:${"1".repeat(64)}`,
    mounts,
    networks: [{ network: "kalfa-probe", ipv4Gateway: "192.0.2.1" }],
  });
  expect(Effect.runSync(Answers.container(json("list-stopped")))).toMatchObject({
    state: "stopped",
    image: `sha256:${"1".repeat(64)}`,
    mounts,
    networks: [],
  });
});

type World = ReturnType<typeof world>;
type Bad = readonly [
  name: string,
  reply: (usual: () => Reply, world: World) => Reply,
  reason: string,
];
const out = (reply: Reply) =>
  typeof reply === "string" || typeof reply.out !== "string" ? "" : reply.out;
/** The usual answer with some of its text changed. */
const changed =
  (from: string | RegExp, to: string) =>
  (usual: () => Reply): Reply => ({ code: 0, out: out(usual()).replace(from, to) });
const says = (text: string) => (): Reply => ({ code: 0, out: text });

const HANGS: Bad = ["hangs", () => "hang", "failed"];
const MISSING: Bad = ["cannot start", () => "cannot start", "missing"];
/** The command did not do its work: the tool failed, or it could not start the program. */
const errs = (reason: string, ...codes: ReadonlyArray<number>): ReadonlyArray<Bad> =>
  [1, 126, 127, ...codes].map((code): Bad => [
    `ends with ${code}`,
    () => ({ code, by: "tool" }),
    reason,
  ]);
/** Our check before the program found no rules, or something else ended with the same code. */
const UNCHECKED: ReadonlyArray<Bad> = [
  ...errs("failed", 97),
  ["does not find the rules", () => ({ code: 97, by: "check" }), "rules"],
  ["ends with 1, after a line like the check's", () => ({ code: 1, by: "check" }), "failed"],
  ["ends with 97 after the check", () => ({ code: 97, err: GONE }), "failed"],
];
const babbles = (reason: string): ReadonlyArray<Bad> => [
  ["babbles", says("}{ no\n"), reason],
  ["says nothing", says(""), reason],
];
const LIST: ReadonlyArray<Bad> = [
  ...errs("failed"),
  ...babbles("failed"),
  ["is of an unknown shape", says('[{"name":"a","labels":{}}]'), "failed"],
];
const INSPECT: ReadonlyArray<Bad> = [
  ...LIST,
  [
    "answers for two",
    (usual) => ({ code: 0, out: out(usual()).replace(/^\[(.*)\]$/, "[$1,$1]") }),
    "failed",
  ],
];

/** What the look says first when the filter works. */
const CHANNELS = "ordinary open, vsock 129, io_uring 129\n";
/** Every wrong answer of each step, and the reason a start is then refused with. */
const BAD: Record<(typeof STEPS)[number], ReadonlyArray<Bad>> = {
  "list container": LIST,
  "list volume": LIST,
  "list network": LIST,
  stop: [...errs("failed")],
  "inspect stopped": [
    ...INSPECT,
    ["still runs", changed(/"stopped"/, '"running"'), "failed"],
    ["is in an unknown state", changed(/"stopped"/, '"stopping"'), "failed"],
  ],
  start: [...errs("failed")],
  "inspect running": [
    ...INSPECT,
    ["is not running", changed(/"running"/, '"stopped"'), "failed"],
    ["shares a folder", changed(/"tmpfs":/, '"virtiofs":'), "mounted"],
    ["has two kinds of one mount", changed(/\{"tmpfs":/, '{"virtiofs":{},"tmpfs":'), "mounted"],
    ["has another volume", changed(/"volume":\{"name":"/, '"volume":{"name":"x'), "mounted"],
    ["has its volume elsewhere", changed(/"\/session"/, '"/home"'), "mounted"],
    ["has no volume", changed(/\{"type":\{"volume".*?\},(?=\{"type")/, ""), "mounted"],
    ["is on another network", changed(/"network":"/, '"network":"x'), "mounted"],
    ["is on no network", changed(/"networks":\[.*?\]/, '"networks":[]'), "mounted"],
    [
      "is on two networks",
      changed(
        /"networks":\[(.*?)\]/,
        '"networks":[$1,{"network":"default","ipv4Gateway":"10.0.0.1"}]',
      ),
      "mounted",
    ],
    ["has a gateway that is no address", changed(GATEWAY, "10.1.0.1 } accept"), "failed"],
  ],
  own: [...errs("failed"), ["does nothing", says(""), "failed"]],
  home: [...errs("failed")],
  rights: [
    ...errs("failed", 97),
    ...babbles("rights"),
    ["is root", changed(/Uid:\t1000/, "Uid:\t0"), "rights"],
    ["can become root", changed(/(Uid:.*)1000$/m, "$10"), "rights"],
    ["is in root's group", changed(/Gid:\t1000/, "Gid:\t0"), "rights"],
    ["has another group", changed("Groups:\t", "Groups:\t27 "), "rights"],
    ...["Inh", "Prm", "Eff", "Bnd", "Amb"].map((set): Bad => [
      `keeps Cap${set}`,
      changed(`Cap${set}:\t0000000000000000`, `Cap${set}:\t0000000000001000`),
      "rights",
    ]),
    ["may gain rights", changed("NoNewPrivs:\t1", "NoNewPrivs:\t0"), "rights"],
    ["can write to the root", changed("ext4 ro", "ext4 rw"), "rights"],
    ...["/run", "/etc", "/", "/dev/vda", "/session2", "/tmp2"].map((place): Bad => [
      `can write to ${place}`,
      changed("writable /tmp", `writable /tmp\nwritable ${place}`),
      "rights",
    ]),
    ["cannot write to its home", changed("writable /session\n", ""), "rights"],
    ["did not look for places", changed(/writable [^]*/, ""), "rights"],
    ["broke off looking", changed("looked 1\n", ""), "rights"],
    ["did not start looking", changed(/writable [^]*/, "looked 127\n"), "rights"],
    ...["virtiofs", "9p", "fuse", "fuse.sshfs"].map((kind): Bad => [
      `sees a ${kind} folder`,
      says(`${RIGHTS}share /mnt ${kind} rw 0 0\n`),
      "rights",
    ]),
    // Only the filter's own error counts, for both ways to a channel. 1 is another filter, 97 a kernel without vsock.
    ...["vsock open", "vsock 1", "vsock 97", "io_uring open", "io_uring 38"].map((seen): Bad => [
      `finds ${seen}`,
      changed(new RegExp(`${seen.split(" ")[0]} 129`), seen),
      "rights",
    ]),
    ["does not say what the filter did", changed(CHANNELS, ""), "failed"],
    [
      "says what the filter did only in a later line, as a file's name could",
      changed(new RegExp(`${CHANNELS}([^]*)`), `$1${CHANNELS}`),
      "failed",
    ],
    ["cannot open an ordinary socket", changed("ordinary open", "ordinary 129"), "failed"],
  ],
  reach: [
    ...errs("failed", 97),
    ...babbles("unproven"),
    ["finds a dead port", says(`${GATEWAY} connect: Connection refused\n`), "unproven"],
    ["finds no way", says(`${GATEWAY} connect: No route to host\n`), "unproven"],
    ["meets another listener", says(`${GATEWAY} SSH-2.0\n`), "unproven"],
    ["times out", says(`${GATEWAY} \n`), "unproven"],
    ["finds only another address", changed(/^.*\n/, ""), "unproven"],
    [
      "gets through, but no visitor was counted",
      (usual, { visit }) => {
        const answer = usual();
        visit(-2);
        return answer;
      },
      "unproven",
    ],
  ],
  load: [...errs("rules"), ["loads nothing", says(""), "rules"]],
  unload: [
    ...UNCHECKED,
    ...babbles("failed"),
    ["removes the rules", says("ended 0\n"), "rights"],
    ["ends well with an error", says("Error: Operation not permitted\nended 0\n"), "rights"],
    ["fails for another reason", says("Error: No such file or directory\nended 1\n"), "failed"],
    ["cannot start nft", says("nft: Operation not permitted\nended 126\n"), "failed"],
    ["does not find nft", says("nft: No such file or directory\nended 127\n"), "failed"],
    ["does not say how nft ended", says("Error: Operation not permitted\n"), "failed"],
  ],
  refused: [
    ...UNCHECKED,
    ...babbles("reachable"),
    ...[GATEWAY, PUBLIC, "2001:db8::1", "2600::7"].flatMap((address): ReadonlyArray<Bad> => {
      const line = new RegExp(`^${address.replaceAll(".", "\\.")} .*$`, "m");
      return [
        [
          `gets through to ${address}`,
          (usual, { say }) => ({ code: 0, out: out(usual()).replace(line, `${address} ${say()}`) }),
          "reachable",
        ],
        [
          `finds a dead port at ${address}`,
          changed(line, `${address} connect: Connection refused`),
          "reachable",
        ],
        [`times out at ${address}`, changed(line, `${address} `), "reachable"],
        [`does not name ${address}`, changed(line, ""), "reachable"],
      ];
    }),
    [
      "is refused, but someone came in",
      (usual, { visit }) => {
        visit();
        return usual();
      },
      "reachable",
    ],
  ],
  count: [
    ...errs("failed", 97),
    ...babbles("rules"),
    ["counted nothing", changed(/packets \d+/, "packets 0"), "rules"],
    ["counted too few", changed(/packets \d+/, "packets 1"), "rules"],
  ],
};
// The answer of `load`, `own`, `home`, `start`, `stop` and `unload` is their exit code alone.
const CASES = STEPS.flatMap((step) =>
  [HANGS, MISSING, ...BAD[step]].map((bad) => ({ step, bad, name: `${step} ${bad[0]}` })),
);

it.effect.each(CASES)("C1 no guest when $name", ({ step, bad: [, reply, reason] }) =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    w.calls.length = 0;
    w.breakAt((now, usual) => (now === step ? reply(usual, w) : undefined));
    // The caller's scope goes on after the refusal, and holds nothing of it.
    const refused = yield* inTime(Effect.flip(containers.open(s)));
    expect(refused).toBeInstanceOf(Refused);
    expect(refused.reason).toBe(reason);
    expect(w.steps()).not.toContain("program");
    // Every step before the bad one was taken, in order.
    const taken = w.steps().filter((now, at, all) => now !== all[at - 1]);
    const reached = STEPS.slice(0, STEPS.indexOf(step) + 1);
    expect(taken.slice(0, reached.length)).toEqual(reached);
    if (step !== "stop") expect(w.things.container.get(s.name)?.running).toBe(false);
    expect(w.children()).toBe(0);
    // A refused start gives the name back, and the next one may pass.
    w.breakAt(undefined);
    yield* containers.open(s).pipe(Effect.timeout("1 hour"), inTime);
  }).pipe(Effect.scoped),
);

it.effect("C1 a guest starts nothing once its scope has closed, though its container runs on", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    w.breakAt((step) => (step === "stop" && w.steps().includes("count") ? { code: 1 } : undefined));
    const cat = ChildProcess.make("cat");
    const calls = ({ read, spawner }: Guest) =>
      [
        read(["cat"], { bytes: 9, time: Duration.seconds(1) }),
        Effect.asVoid(spawner.exitCode(cat)),
        Effect.asVoid(spawner.string(cat)),
        Effect.asVoid(Effect.scoped(spawner.spawn(cat))),
      ] as const;
    // One set is built while the guest is open, and run only after its end.
    const [guest, early] = yield* Effect.scoped(
      containers.open(s).pipe(Effect.map((one) => [one, calls(one)] as const)),
    );
    expect(w.things.container.get(s.name)?.running).toBe(true);
    w.calls.length = 0;
    for (const [read, ...spawns] of [early, calls(guest)]) {
      expect((yield* Effect.flip(read)).reason).toBe("failed");
      for (const spawn of spawns)
        expect(yield* Effect.flip(spawn)).toMatchObject({ reason: { _tag: "BadArgument" } });
    }
    expect(w.calls).toEqual([]);
  }),
);

it.effect.each([
  "socket: Address family not supported by protocol",
  "connect: Network is unreachable",
  "connect: Permission denied",
  "connect: No route to host",
])("C1 a start passes where every IPv6 call says: %s", (answer) =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    w.breakAt((step, usual) =>
      step === "refused"
        ? { code: 0, out: out(usual()).replace(/^(\S*:\S*) .*$/gm, `$1 bash: ${answer}`) }
        : undefined,
    );
    yield* Effect.scoped(containers.open(s));
    expect(w.steps()).toEqual([...w.steps().slice(0, 8), ...STEPS, "stop"]);
  }),
);

it.effect(
  "C2 vector: the rules reject every range that is not public, and the computer's own networks",
  () =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      yield* containers.make(s);
      yield* Effect.scoped(containers.open(s));
      const rules = w.inputs[w.steps().indexOf("load")]!;
      // The first and the last address of each range that RFC 6890 and RFC 5771 keep from the public internet.
      const closed = `
      0.0.0.0 0.255.255.255 10.0.0.0 10.255.255.255 100.64.0.0 100.127.255.255 127.0.0.0 127.255.255.255
      169.254.0.0 169.254.255.255 172.16.0.0 172.31.255.255 192.0.0.0 192.0.0.255 192.0.2.0 192.0.2.255
      192.168.0.0 192.168.255.255 198.18.0.0 198.19.255.255 198.51.100.0 198.51.100.255 203.0.113.0
      203.0.113.255 224.0.0.0 239.255.255.255 240.0.0.0 255.255.255.255 21.2.0.0 21.2.255.255`;
      const open = `
      1.0.0.0 9.255.255.255 11.0.0.0 100.63.255.255 100.128.0.0 126.255.255.255 128.0.0.0 169.253.255.255
      169.255.0.0 172.15.255.255 172.32.0.0 192.0.1.0 192.0.3.0 192.167.255.255 192.169.0.0 198.17.255.255
      198.20.0.0 198.51.101.0 203.0.114.0 223.255.255.255 21.1.255.255 21.3.0.0`;
      for (const address of closed.trim().split(/\s+/))
        expect(closes(rules, address), address).toBe(true);
      for (const address of open.trim().split(/\s+/))
        expect(closes(rules, address), address).toBe(false);
      // DNS on the gateway is let through first, and all of IPv6 is rejected.
      const lines = rules.split("\n").map((line) => line.trim());
      const reject = lines.findIndex((line) => line.includes("reject"));
      for (const way of ["udp", "tcp"])
        expect(lines.slice(0, reject)).toContain(`ip daddr ${GATEWAY} ${way} dport 53 accept`);
      expect(lines.slice(reject).join("\n")).toMatch(/^meta nfproto ipv6 .*reject/m);
      expect(lines.slice(reject).join("\n")).not.toContain("accept");
    }),
);

it.effect("C3 every open stops, starts and tests again, whatever ran before", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    const tables = new Set<string>();
    for (const before of ["never started", "stopped", "still running"]) {
      if (before === "still running") w.restart(s.name);
      w.calls.length = 0;
      yield* Effect.gen(function* () {
        yield* containers.open(s);
        expect(w.steps()).toEqual(STEPS);
        tables.add(w.things.container.get(s.name)!.table!.name);
        expect(w.things.container.get(s.name)!.running).toBe(true);
      }).pipe(Effect.scoped);
      expect(w.steps()).toEqual([...STEPS, "stop"]);
      expect(w.things.container.get(s.name)!.running).toBe(false);
    }
    expect(tables.size).toBe(3);
  }),
);

it.effect("C3 a guest's program does not start once the tested rules are gone", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    const guest = yield* containers.open(s);
    const limit = { bytes: 100, time: Duration.seconds(1) };
    expect(yield* guest.read(["cat"], limit, Stream.make(bytes("in")))).toEqual(bytes("in"));
    expect(yield* guest.spawner.string(ChildProcess.make("cat"))).toBe("");
    // A program's own error output is its own: our check adds nothing to it.
    const err = Effect.scoped(
      guest.spawner
        .spawn(ChildProcess.make("cat"))
        .pipe(Effect.flatMap(({ stderr }) => Stream.mkString(Stream.decodeText(stderr)))),
    );
    w.breakAt((step) => (step === "program" ? { code: 0, err: "mine" } : undefined));
    expect(yield* err).toBe("mine");
    w.breakAt(undefined);
    w.restart(s.name);
    expect((yield* Effect.flip(guest.read(["cat"], limit))).reason).toBe("rules");
    expect(yield* guest.spawner.exitCode(ChildProcess.make("cat"))).toBe(97);
  }).pipe(Effect.scoped),
);

const CODES = Array.from({ length: 255 }, (_, at) => at + 1);
it.effect("C3 a program that ran is never told as one that the rules kept from starting", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    const guest = yield* containers.open(s);
    const read = guest.read(["job"], { bytes: 100, time: Duration.seconds(1) });
    // It may know every line of ours, and say it.
    for (const code of CODES)
      for (const err of ["", GONE, `${GONE}${THERE}`, `x\n${GONE}`]) {
        w.calls.length = 0;
        w.breakAt((step) => (step === "program" ? { code, err } : undefined));
        expect((yield* Effect.flip(read)).reason, `${code} ${err}`).toBe("failed");
        expect(w.steps()).toEqual(["program"]);
      }
    // The tool itself may end so too, and then nothing is known of the rules.
    for (const code of CODES) {
      w.breakAt((step) => (step === "program" ? { code, by: "tool" } : undefined));
      expect((yield* Effect.flip(read)).reason, `the tool: ${code}`).toBe("failed");
    }
  }).pipe(Effect.scoped),
);

it.effect("C3 rules that are gone are told, however much the check's own program says", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    const guest = yield* containers.open(s);
    const read = guest.read(["job"], { bytes: 100, time: Duration.seconds(1) });
    for (const err of ["", "Error: No such file or directory\n", "e".repeat(5000)]) {
      w.breakAt((step) => (step === "program" ? { code: 97, by: "check", err } : undefined));
      expect((yield* Effect.flip(read)).reason).toBe("rules");
    }
  }).pipe(Effect.scoped),
);

it.effect("C3 the check's two lines are read apart, whatever the tool prints around them", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    const guest = yield* containers.open(s);
    const read = guest.read(["job"], { bytes: 100, time: Duration.seconds(1) });
    w.calls.length = 0;
    yield* read;
    // The check itself, as the tool was given it. It holds both of our lines.
    const command = w.calls[0]!.args.find((arg) => arg.includes(GONE.trim()))!;
    expect(command).toContain(THERE.trim());
    for (const [err, reason] of [
      // The program ran, and then said our line.
      [`half a line ${THERE}${GONE}`, "failed"],
      [`exec: ${command}\n${THERE}${GONE}`, "failed"],
      [`exec: ${command}\nhalf a line ${THERE}${GONE}`, "failed"],
      // The check found no rules.
      [`a whole line\n${GONE}`, "rules"],
      // It found none here either, but the tool said our "there" with the command, and that is no proof.
      [`exec: ${command}\n${GONE}`, "failed"],
    ] as const) {
      w.breakAt((step) => (step === "program" ? { code: 97, by: "tool", err } : undefined));
      expect((yield* Effect.flip(read)).reason, err).toBe(reason);
    }
  }).pipe(Effect.scoped),
);

/** Runs a program with room for this many open files. */
const cramped = (files: number, args: ReadonlyArray<string>) =>
  Effect.callback<{ code: unknown; stdout: string; stderr: string }>((resume) => {
    execFile(
      "bash",
      ["-c", 'ulimit -n "$0"; exec "$@"', String(files), ...args],
      (error, stdout, stderr) => resume(Effect.succeed({ code: error?.code ?? 0, stdout, stderr })),
    );
  });
// This computer has no such table, whether it has `nft` or not. A bash with room for 4 files cannot make a pipe.
it.live("C3 the check starts nothing without the rules, or when it cannot run itself", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    const guest = yield* containers.open(s);
    w.calls.length = 0;
    yield* guest.read(["job"], { bytes: 100, time: Duration.seconds(1) });
    yield* guest.spawner.exitCode(ChildProcess.make("job"));
    expect(w.steps()).toEqual(["program", "program"]);
    for (const { args } of w.calls) {
      const at = args.indexOf("-c");
      const check = ["bash", ...args.slice(at, at + 3), "/bin/echo", "ran"];
      for (const files of [4, 5, 6, 7, 8, 12, 64]) {
        const { code, stdout, stderr } = yield* cramped(files, check);
        expect(stdout, `${files}`).toBe("");
        expect(code, `${files}`).toBe(97);
        expect(stderr.slice(0, GONE.length), `${files}`).toBe(GONE);
      }
    }
  }).pipe(Effect.scoped),
);

it.effect("C5 two at once on one name take turns, and other names do not wait", () =>
  Effect.gen(function* () {
    const w = world();
    const [one, other] = [spec(), spec()];
    // Two callers in one process, each with its own service.
    const first = yield* w.make();
    const second = yield* w.make();
    yield* first.make(one);
    yield* first.make(other);
    const seen: Array<string> = [];
    const use = (who: string, containers: typeof first) =>
      Effect.gen(function* () {
        const guest = yield* containers.open(one);
        seen.push(`${who} in`);
        yield* Effect.scoped(first.open(other));
        const read = guest.read(["cat"], { bytes: 9, time: Duration.seconds(1) });
        yield* read;
        yield* Effect.sleep("3 seconds");
        yield* read;
        seen.push(`${who} out`);
      }).pipe(Effect.scoped);
    const a = yield* Effect.forkChild(use("a", first));
    const b = yield* Effect.forkChild(use("b", second));
    yield* inTime(Effect.all([Fiber.join(a), Fiber.join(b)]));
    expect([
      ["a in", "a out", "b in", "b out"],
      ["b in", "b out", "a in", "a out"],
    ]).toContainEqual(seen);

    // `remove` waits for the guest too.
    const guest = yield* Effect.forkChild(use("c", first));
    while (!seen.includes("c in")) yield* Effect.yieldNow;
    const gone = yield* Effect.forkChild(second.remove(one));
    yield* inTime(Fiber.join(guest));
    expect(seen.at(-1)).toBe("c out");
    yield* Fiber.join(gone);
    expect(w.things.container.has(one.name)).toBe(false);
    expect(w.things.container.has(other.name)).toBe(true);
  }),
);

const KINDS = ["container", "volume", "network"] as const;

it.effect.prop(
  "C5 a name in use without our labels is never touched",
  {
    kind: Schema.Literals(KINDS),
    call: Schema.Literals(["make", "open", "remove"]),
    theirs: Schema.Literals(["none", "one missing", "one different"]),
    rest: Schema.Boolean,
  },
  ({ kind, call, theirs, rest }) =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      if (rest) yield* containers.make(s);
      const labels = {
        none: {},
        "one missing": { "test.owner": "one" },
        "one different": { ...s.labels, "test.job": "8" },
      }[theirs];
      const thing = { id: 0, labels, args: [], running: true, table: undefined };
      w.things[kind].set(s.name, thing);
      const before = KINDS.map((one) => [...w.things[one].entries()]);
      w.calls.length = 0;
      const refused = yield* refusal(containers[call](s));
      expect(refused.reason).toBe("foreign");
      expect(w.steps().every((step) => step.startsWith("list"))).toBe(true);
      expect(KINDS.map((one) => [...w.things[one].entries()])).toEqual(before);
      expect(thing.running).toBe(true);
      expect(yield* containers.find(s.labels)).toHaveLength(rest && kind !== "container" ? 1 : 0);
    }),
);

it.effect.prop(
  "C5 make adds only what is missing, and a lost volume is told, never made",
  { container: Schema.Boolean, volume: Schema.Boolean, network: Schema.Boolean },
  (there) =>
    Effect.gen(function* () {
      for (const call of ["make", "open"] as const) {
        const w = world();
        const s = spec();
        const containers = yield* w.make();
        yield* containers.make(s);
        for (const kind of KINDS) if (!there[kind]) w.things[kind].delete(s.name);
        const ids = () => KINDS.map((kind) => w.things[kind].get(s.name)?.id);
        const before = ids();
        w.calls.length = 0;
        const answer = yield* Effect.exit(Effect.scoped(containers[call](s)));
        if (!there.volume && (there.container || call === "open")) {
          expect(answer).toMatchObject({ _tag: "Failure" });
          expect((yield* refusal(containers[call](s))).reason).toBe("lost");
          // Two calls, and each looked once for the image, which tells a lost volume from a wrong data folder.
          expect(w.steps().filter((step) => !step.startsWith("list"))).toEqual(["image", "image"]);
          expect(ids()).toEqual(before);
          continue;
        }
        expect(answer).toMatchObject({ _tag: "Success" });
        const after = ids();
        KINDS.forEach((kind, at) => {
          // A container keeps its network for life, so it goes with it.
          const kept = there[kind] && (kind !== "container" || there.network);
          expect(after[at] === before[at], kind).toBe(kept);
          expect(w.things[kind].get(s.name)?.labels).toMatchObject(s.labels);
        });
      }
    }),
);

it.effect("C5 a volume that goes while the container is made is refused as lost or foreign", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    w.things.container.delete(s.name);
    w.breakAt((step) => {
      if (step === "create container") w.things.volume.delete(s.name);
      return undefined;
    });
    expect((yield* refusal(containers.open(s))).reason).toBe("foreign");
    expect(w.steps()).not.toContain("start");
  }),
);

it.effect("C5 an old setup gets a new container on the same volume", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    const volume = w.things.volume.get(s.name)!.id;
    for (const next of [
      { ...s, memory: "3G" },
      { ...s, cpus: 3 },
      { ...s, image: `test/agent:2@${DIGEST}` },
    ]) {
      const old = w.things.container.get(s.name)!.id;
      const changed = Effect.scoped(containers.open(next));
      yield* changed;
      const now = w.things.container.get(s.name)!.id;
      expect(now).not.toBe(old);
      yield* changed;
      expect(w.things.container.get(s.name)!.id).toBe(now);
      expect(w.things.volume.get(s.name)!.id).toBe(volume);
    }
  }),
);

it.effect("C5 a crash after any step of making loses nothing, and the next open recovers", () =>
  Effect.gen(function* () {
    type There = ReadonlyArray<(typeof KINDS)[number]>;
    /** What is missing or old, and the changes that put it right. */
    const cases: ReadonlyArray<
      readonly [gone: There, larger: boolean, steps: ReadonlyArray<Step>]
    > = [
      [KINDS, false, ["create network", "create volume", "create container"]],
      [["container"], false, ["create container"]],
      [["network"], false, ["delete container", "create network", "create container"]],
      [["network", "container"], false, ["create network", "create container"]],
      [[], true, ["delete container", "create container"]],
      [["network"], true, ["delete container", "create network", "create container"]],
    ];
    for (const [gone, larger, steps] of cases)
      for (const last of [undefined, ...steps]) {
        const w = world();
        const old = spec();
        const s = larger ? { ...old, memory: "3G" } : old;
        yield* (yield* w.make()).make(old);
        for (const kind of gone) w.things[kind].delete(s.name);
        const volume = w.things.volume.get(s.name)?.id;
        w.calls.length = 0;
        // The change is made, and nobody is left to hear of it.
        w.breakAt((step, usual) => {
          if (step !== last) return undefined;
          usual();
          return "hang";
        });
        const start = Effect.gen(function* () {
          // Another process, with nothing in memory.
          const containers = yield* w.make();
          if (volume === undefined) yield* containers.make(s);
          yield* containers.open(s);
        }).pipe(Effect.scoped);
        const first = yield* Effect.exit(inTime(start));
        const changes = w.steps().filter((step) => /^(create|delete)/.test(step));
        const told = `without ${gone.join(", ")}, larger ${larger}, crash after ${last}`;
        expect(changes, told).toEqual(steps.slice(0, last ? steps.indexOf(last) + 1 : undefined));
        expect(first._tag, told).toBe(last ? "Failure" : "Success");
        w.breakAt(undefined);
        expect((yield* Effect.exit(start))._tag, told).toBe("Success");
        if (volume !== undefined) expect(w.things.volume.get(s.name)?.id, told).toBe(volume);
      }
  }),
);

it.effect("C5 without its image nothing old is removed, and the next open recovers", () =>
  Effect.gen(function* () {
    for (const lost of [true, false]) {
      const w = world();
      const old = spec();
      const s = lost ? old : { ...old, memory: "3G" };
      const containers = yield* w.make();
      yield* containers.make(old);
      if (lost) w.things.network.delete(s.name);
      const before = KINDS.map((kind) => w.things[kind].get(s.name)?.id);
      w.breakAt((step) => (step === "image" ? { code: 1 } : undefined));
      expect((yield* refusal(containers.open(s))).reason).toBe("image");
      expect(KINDS.map((kind) => w.things[kind].get(s.name)?.id)).toEqual(before);
      w.breakAt(undefined);
      yield* Effect.scoped(containers.open(s));
      expect(w.things.volume.get(s.name)?.id).toBe(before[1]);
    }
  }),
);

it.effect(
  "C5 a container that cannot start, as on a network that was made anew, is made again",
  () =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      yield* containers.make(s);
      const before = KINDS.map((kind) => w.things[kind].get(s.name)!.id);
      // Whoever did it gave the new network our labels.
      w.things.network.set(s.name, { ...w.things.network.get(s.name)!, id: 1000 });
      yield* Effect.scoped(containers.open(s));
      const after = KINDS.map((kind) => w.things[kind].get(s.name)!.id);
      expect(after[0]).not.toBe(before[0]);
      expect(after.slice(1)).toEqual([before[1], 1000]);
    }),
);

it.effect("C5 no container is made from an image that is gone or has another digest", () =>
  Effect.gen(function* () {
    const s = spec();
    for (const arrange of [
      (w: World) => w.dropImage(),
      (w: World) =>
        w.breakAt((step, usual) =>
          step === "image"
            ? { code: 0, out: out(usual()).replace(DIGEST, DIGEST.replaceAll("a", "c")) }
            : undefined,
        ),
    ]) {
      const w = world();
      arrange(w);
      const containers = yield* w.make();
      expect((yield* refusal(containers.make(s))).reason).toBe("image");
      expect(w.steps()).not.toContain("create container");
    }
  }),
);

it.effect(
  "C5 remove takes the container, the volume and the network, and goes on after a crash",
  () =>
    Effect.gen(function* () {
      const order = ["delete container", "delete volume", "delete network"] as const;
      for (const crash of [undefined, ...order]) {
        const w = world();
        const [s, other] = [spec(), spec()];
        const containers = yield* w.make();
        yield* containers.make(s);
        yield* containers.make(other);
        w.restart(s.name);
        w.calls.length = 0;
        if (crash) {
          w.breakAt((step) => (step === crash ? "hang" : undefined));
          expect((yield* inTime(refusal(containers.remove(s)))).reason).toBe("failed");
          w.breakAt(undefined);
          expect((yield* containers.find(s.labels)).map(({ name }) => name)).toEqual(
            crash === "delete container" ? [s.name, other.name] : [other.name],
          );
        }
        yield* containers.remove(s);
        const deletes = w.steps().filter((step): step is Step => step.startsWith("delete"));
        expect(deletes.filter((step, at) => step !== deletes[at - 1])).toEqual(order);
        yield* containers.remove(s);
        for (const kind of KINDS) expect([...w.things[kind].keys()]).toEqual([other.name]);
      }
    }),
);

// Plants: leave out the look for the labels; take a failed stop, or a container that still runs, for a stop; make what is missing.
it.effect(
  "C5 stop ends what runs in the one container of its name, and makes, starts and removes nothing",
  () =>
    Effect.gen(function* () {
      const w = world();
      const [s, other] = [spec(), spec()];
      const containers = yield* w.make();
      yield* containers.stop(s);
      expect(w.steps(), "nothing has the name").toEqual(["list container"]);
      for (const one of [s, other]) {
        yield* containers.make(one);
        w.restart(one.name);
      }
      const before = KINDS.map((kind) => [...w.things[kind].values()].map(({ id }) => id));
      // Of another image too: whatever is in the settings now, the container that is there is the one to stop.
      for (const now of [s, { ...s, image: `test/agent:2@${OTHER}`, memory: "3G" }]) {
        w.restart(s.name);
        w.calls.length = 0;
        yield* containers.stop(now);
        expect(w.steps()).toEqual(["list container", "stop", "inspect stopped"]);
        expect(w.calls[1]!.args).toEqual(["stop", s.name]);
        expect(w.things.container.get(s.name)?.running).toBe(false);
        expect(w.things.container.get(other.name)?.running).toBe(true);
      }
      expect(KINDS.map((kind) => [...w.things[kind].values()].map(({ id }) => id))).toEqual(before);
      // A stop that did not work is no stop, whatever the tool says of it.
      for (const reply of [{ code: 1 }, { code: 0 }, "hang"] as const) {
        w.restart(s.name);
        w.breakAt((step) => (step === "stop" ? reply : undefined));
        expect((yield* inTime(refusal(containers.stop(s)))).reason).toBe("failed");
        expect(w.children()).toBe(0);
      }
      w.breakAt(undefined);
      w.calls.length = 0;
      const foreign = { ...other, labels: { ...other.labels, "test.owner": "somebody" } };
      expect((yield* refusal(containers.stop(foreign))).reason).toBe("foreign");
      expect(w.steps()).toEqual(["list container"]);
    }),
);

const OTHER = `sha256:${"cd".repeat(32)}`;
/** What `image inspect` finds when a removal asks for today's image, and whether that is the image. */
const IMAGES: ReadonlyArray<
  readonly [name: string, today: string, reply: (usual: () => Reply) => Reply, there: boolean]
> = [
  ["there", DIGEST, (usual) => usual(), true],
  // The three were made with the old image, and that one is not here any more.
  ["built anew", OTHER, (usual) => ({ code: 0, out: out(usual()).replace(DIGEST, OTHER) }), true],
  ["gone", DIGEST, () => ({ code: 1 }), false],
  ["of another digest", OTHER, (usual) => usual(), false],
  ["no JSON", DIGEST, () => ({ code: 0, out: "image" }), false],
  ["never told", DIGEST, () => "hang", false],
];
const SETS = [0, 1, 2, 3, 4, 5, 6, 7].map((set) => KINDS.filter((_, at) => set & (1 << at)));
it.effect.each(
  SETS.flatMap((left) =>
    IMAGES.map(([image, today, reply, there]) => ({
      left,
      name: left.join(", ") || "nothing",
      image,
      today,
      reply,
      there,
    })),
  ),
)(
  "C5 remove is unsure only where it finds none of the three and not the image: $name left, the image $image",
  ({ left, today, reply, there }) =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      yield* containers.make(s);
      for (const kind of KINDS) if (!left.includes(kind)) w.things[kind].delete(s.name);
      w.breakAt((step, usual) => (step === "image" ? reply(usual) : undefined));
      const remove = inTime(containers.remove({ ...s, image: `test/agent:1@${today}` }));
      w.calls.length = 0;
      expect(yield* remove).toBe(left.length > 0 || there ? "gone" : "unsure");
      // What was there says that this is the right folder, so nobody asks for the image.
      expect(w.steps().slice(3)).toEqual(
        left.length > 0 ? left.map((kind) => `delete ${kind}`) : ["image"],
      );
      for (const kind of KINDS) expect(w.things[kind].size, kind).toBe(0);
      // Now nothing is left, whatever was there before.
      expect(yield* remove).toBe(there ? "gone" : "unsure");
      expect(w.children()).toBe(0);
    }),
);

const LABELS = {
  key: Schema.Union([
    Schema.Literals(["job", "a.b/c-d", "a_b", "a..b", "a.-b", "a-", "-a", "a=b", "", "A"]),
    Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9._/-]{0,12}$/)),
  ]),
  value: Schema.Union([
    // `\u0301` puts an accent on the letter or sign before it, and `\ud800` is half a character.
    Schema.Literals(["7", " 7 ", "YWJj=", "=x", "a=b", "=", "", "\u0301x", "\ud800", "ü", "a\nb"]),
    Schema.String,
  ]),
};
it.effect.prop(
  "C5 a label the tool would not keep is refused, and with any other the three are found and removed",
  LABELS,
  ({ key, value }) =>
    Effect.gen(function* () {
      const w = world();
      const s = { ...spec(), labels: { "test.owner": "one", [key]: value } };
      const containers = yield* w.make();
      if (!Schema.is(Spec)(s)) {
        for (const call of ["make", "open", "remove"] as const)
          expect((yield* refusal(containers[call](s))).reason).toBe("failed");
        return expect(w.calls).toEqual([]);
      }
      yield* containers.make(s);
      yield* Effect.scoped(containers.open(s));
      for (const kind of KINDS)
        expect(w.things[kind].get(s.name)?.labels, kind).toMatchObject(s.labels);
      expect((yield* containers.find(s.labels)).map(({ name }) => name)).toEqual([s.name]);
      yield* containers.remove(s);
      for (const kind of KINDS) expect(w.things[kind].size, kind).toBe(0);
    }),
);

it("C5 vector: the labels and names a spec takes", () => {
  const takes = (more: Partial<typeof Spec.Type>) => Schema.is(Spec)({ ...spec(), ...more });
  const long = "a".repeat(63);
  for (const key of ["a", "7", "example.job", "a.b-c.d", "a--b", long, SETUP.replace("setup", "x")])
    expect(takes({ labels: { [key]: "7" } }), key).toBe(true);
  for (const key of [
    "",
    "a_b",
    "a..b",
    "a.-b",
    "a-.b",
    "-a",
    "a-",
    ".a",
    "A",
    "a b",
    `${long}a`,
    SETUP,
  ])
    for (const labels of [{ [key]: "7" }, { job: "7", [key]: "7" }])
      expect(takes({ labels }), key).toBe(false);
  // The tool's own marks: one of them makes a network that nobody can remove.
  for (const key of ["resource.role", "plugin", "x"])
    expect(takes({ labels: { [`com.apple.container.${key}`]: "builtin" } }), key).toBe(false);
  for (const value of ["7", " a b ", "--ssh", "YWJj", "~", "a".repeat(512)])
    expect(takes({ labels: { job: value } }), value).toBe(true);
  for (const value of ["", "=", "YWJj=", "=x", "a=b", "\u0301x", "\ud800", "a\nb", "a".repeat(513)])
    expect(takes({ labels: { job: value } }), JSON.stringify(value)).toBe(false);
  expect(takes({ labels: {} })).toBe(false);
  // A network's name may not end with a dash, and a container's name has two characters or more.
  for (const name of ["a1", "a-b", long]) expect(takes({ name }), name).toBe(true);
  for (const name of ["a", "a-", "-a", "A1", "a.b", "a_b", `${long}a`])
    expect(takes({ name }), name).toBe(false);
});

it.effect.prop(
  "C5 whatever mode a program gives its home, the next open has it back",
  { mode: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0o7777 })) },
  ({ mode }) =>
    Effect.gen(function* () {
      for (const locked of new Set([mode, 0, 0o555])) {
        const w = world();
        const s = spec();
        const containers = yield* w.make();
        yield* containers.make(s);
        yield* Effect.scoped(containers.open(s));
        const volume = w.things.volume.get(s.name)!;
        volume.mode = locked;
        yield* Effect.scoped(containers.open(s));
        expect(w.things.volume.get(s.name)).toBe(volume);
        // The rest of the mode is the program's own affair.
        expect(volume.mode).toBe(locked | 0o700);
      }
    }),
);

it.effect("C4 no shell of the start test reads what a program left in its home", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    yield* Effect.scoped(containers.open(s));
    // Bash reads `~/.bashrc` even for one command, if its input is a socket.
    const shells = w.calls.flatMap(({ args }) =>
      args.flatMap((arg, at) =>
        arg.includes("/usr/bin/bash") &&
        args.includes("HOME=/session") &&
        at > args.indexOf("HOME=/session")
          ? arg === "/usr/bin/bash"
            ? [args[at + 1]]
            : [...arg.matchAll(/\/usr\/bin\/bash (\S+)/g)].map(([, option]) => option)
          : [],
      ),
    );
    expect(shells.length).toBeGreaterThanOrEqual(6);
    expect(new Set(shells)).toEqual(new Set(["--norc"]));
  }),
);

it("C4 vector: the filter refuses vsock and io_uring, and ends a program of another mode", () => {
  const steps = execFileSync("perl", [
    fileURLToPath(new URL("../vsock-filter.pl", import.meta.url)),
  ]);
  /** Runs the steps as Linux does, on what it gives a filter: call, mode, where, and the first argument. */
  const answer = (mode: number, call: number, first: bigint) => {
    const data = Buffer.alloc(64);
    data.writeUInt32LE(call, 0);
    data.writeUInt32LE(mode, 4);
    data.writeBigUInt64LE(first, 16);
    let held = 0;
    for (let at = 0; ; at += 8) {
      const [code, value] = [steps.readUInt16LE(at), steps.readUInt32LE(at + 4)];
      const skip = (yes: boolean) => (at += 8 * steps.readUInt8(at + (yes ? 2 : 3)));
      if (code === 0x20) held = data.readUInt32LE(value);
      else if (code === 0x15) skip(held === value);
      else if (code === 0x35) skip(held >= value);
      else if (code === 0x06) return value;
      else throw new Error(`no such step: ${code}`);
    }
  };
  const [X86_64, ARM64] = [0xc000003e, 0xc00000b7];
  const [KILL, ALLOW, REFUSE] = [0x80000000, 0x7fff0000, 0x00050000 + 129];
  const expected = (mode: number, call: number, first: bigint) => {
    if (mode !== X86_64 && mode !== ARM64) return KILL;
    // The second set of numbers of x86-64.
    if (mode === X86_64 && call >= 0x40000000) return KILL;
    if (call === 425) return REFUSE;
    // Linux takes the kind of socket from the low half alone.
    const socket = call === (mode === X86_64 ? 41 : 198);
    return socket && first % 2n ** 32n === 40n ? REFUSE : ALLOW;
  };
  const around = (number: number) => [number - 1, number, number + 1];
  // 32-bit x86 and arm are 0x40000003 and 0x40000028.
  const modes = [...around(X86_64), ...around(ARM64), 0, 0x40000003, 0x40000028, 0xffffffff];
  const calls = [1, 41, 198, 425, 0x40000000, 0x40000029, 0x400001a9].flatMap(around);
  const kinds = [0n, 1n, 2n, 16n, 39n, 40n, 41n];
  const firsts = [...kinds, ...kinds.flatMap((low) => [low + (7n << 32n), low + (40n << 32n)])];
  for (const mode of modes)
    for (const call of [...calls, 0xffffffff])
      for (const first of [...firsts, 2n ** 64n - 1n])
        expect(answer(mode, call, first), `${mode.toString(16)} ${call} ${first}`).toBe(
          expected(mode, call, first),
        );
});

it.effect("C4 every program of the agent's user starts behind the filter", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    const guest = yield* containers.open(s);
    yield* guest.read(["job"], { bytes: 100, time: Duration.seconds(1) });
    yield* guest.spawner.exitCode(ChildProcess.make("job"));
    const starts = w.calls.filter(({ args }) => args.includes("/usr/bin/setpriv"));
    const steps = new Set(starts.map(({ step }) => step));
    expect(steps).toEqual(new Set(["home", "rights", "reach", "unload", "refused", "program"]));
    for (const { step, args } of starts) {
      const options = args.slice(args.indexOf("/usr/bin/setpriv"), args.indexOf("--"));
      expect(options, step).toContain("--seccomp-filter=/usr/lib/kalfa/vsock-filter.bpf");
    }
  }).pipe(Effect.scoped),
);

const Limit = Schema.Int.check(Schema.isBetween({ minimum: 128, maximum: 2 ** 22 }));
it.effect.prop(
  "C4 every program of the agent's user has its spec's limit on processes, and a new one makes no new container",
  { first: Limit, second: Limit },
  ({ first, second }) =>
    Effect.gen(function* () {
      const w = world();
      const s = spec({ processes: first });
      const containers = yield* w.make();
      yield* containers.make(s);
      for (const processes of [first, second]) {
        w.calls.length = 0;
        const now = { ...s, processes };
        yield* containers.make(now);
        yield* Effect.gen(function* () {
          const guest = yield* containers.open(now);
          yield* guest.read(["job"], { bytes: 100, time: Duration.seconds(1) });
          yield* guest.spawner.exitCode(ChildProcess.make("job"));
        }).pipe(Effect.scoped);
        const { start } = yield* containers.keep(now, () => Effect.void);
        w.breakAt((step) => (step === "program" ? { code: 0, out: "started\n" } : undefined));
        yield* containers.kept(now, start).run(Job.make({ command: ["job"], bytes: 5 }));
        w.breakAt(undefined);
        const starts = w.calls.filter(({ args }) => args.includes("/usr/bin/setpriv"));
        expect(new Set(starts.map(({ step }) => step))).toEqual(
          new Set(["home", "rights", "reach", "unload", "refused", "program"]),
        );
        for (const { step, args } of starts) {
          // Set by root right before the change of user, soft and hard, so that user cannot raise it.
          const user = args.indexOf("/usr/bin/setpriv");
          expect(args.slice(user - 2, user), step).toEqual([
            "/usr/bin/prlimit",
            `--nproc=${processes}:${processes}`,
          ]);
        }
        expect(w.steps().filter((step) => /^(create|delete)/.test(step))).toEqual([]);
      }
    }),
);

const AWKWARD = ["--ssh", "/srv/a:/b", "-v", "a=b", "$(id)", "'\";", "", "--publish=1:1", "ü ş"];
const words = Schema.Union([Schema.Literals(AWKWARD), Schema.String]);
const SECRET = "s3cret-from-stdin";

it.effect.prop(
  "C6 no argument names a folder of this computer, a secret, an agent socket or a port",
  { value: words, key: words, cpus: Schema.Int, program: words },
  ({ value, key, cpus, program }) =>
    Effect.gen(function* () {
      const base = spec();
      for (const s of [
        { ...base, labels: { job: value } },
        { ...base, labels: { [key]: "x" } },
        { ...base, name: value },
        { ...base, image: value },
        { ...base, memory: value },
        { ...base, size: value },
        { ...base, tmp: value },
        { ...base, cpus },
        { ...base, processes: cpus },
      ]) {
        const w = world();
        const containers = yield* w.make();
        const done = yield* Effect.exit(
          Effect.gen(function* () {
            yield* containers.make(s);
            const guest = yield* containers.open(s);
            yield* guest.read(
              ["cat", program],
              { bytes: 1000, time: Duration.seconds(1) },
              Stream.make(bytes(SECRET)),
            );
          }).pipe(Effect.scoped),
        );
        if (!Schema.is(Spec)(s)) {
          expect(done).toMatchObject({ _tag: "Failure" });
          expect(w.calls).toEqual([]);
          continue;
        }
        expect(done).toMatchObject({ _tag: "Success" });
        const pairs = new Set(Object.entries(s.labels).map(([k, v]) => `${k}=${v}`));
        for (const { args } of w.calls) {
          // Everything from the first word of the program on is for the guest.
          const ours = args[0] === "exec" ? args.slice(0, 5) : args;
          ours.forEach((arg, n) => {
            const before = ours[n - 1];
            if (before === "--label") {
              if (!arg.startsWith(`${SETUP}=`)) expect(pairs).toContain(arg);
              return;
            }
            if (before === "--volume") return expect(arg).toBe(`${s.name}:/session`);
            if (arg.startsWith("-")) return expect(FLAGS).toContain(arg);
            if (arg.startsWith("/"))
              return expect(["/tmp:size=256M", "/usr/bin/sleep"]).toContain(arg);
          });
          expect(args.join(" ")).not.toContain(SECRET);
        }
        expect(w.inputs.filter((input) => input.includes(SECRET))).toHaveLength(1);
      }
    }),
);
const Size = Schema.Struct({
  unit: Schema.Literals(["M", "G"]),
  count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 })),
});
it.effect.prop(
  "C6 a spec takes a /tmp that is below the memory, and refuses any other before a command runs",
  { tmp: Size, memory: Size, same: Schema.Boolean },
  ({ tmp, memory, same }) =>
    Effect.gen(function* () {
      const mega = ({ unit, count }: typeof Size.Type) => (unit === "G" ? 1024 : 1) * count;
      const text = ({ unit, count }: typeof Size.Type) => `${count}${unit}`;
      const twice = same ? ({ unit: "M", count: mega(memory) } as const) : tmp;
      const s = { ...spec(), tmp: text(twice), memory: text(memory) };
      const fits = mega(twice) < mega(memory);
      expect(Schema.is(Spec)(s)).toBe(fits);
      const w = world();
      const made = yield* Effect.exit((yield* w.make()).make(s));
      expect(made._tag).toBe(fits ? "Success" : "Failure");
      if (!fits) expect(w.calls).toEqual([]);
    }),
);
it("C6 vector: 256M of /tmp, which a spec has unless it says other, needs more memory than that", () => {
  const { tmp: _, ...rest } = spec();
  expect(() => Spec.make({ ...rest, memory: "256M" })).toThrow();
  expect(Spec.make({ ...rest, memory: "257M" }).tmp).toBe("256M");
});
it.effect.prop(
  "C6 a spec takes 128 processes or more, and refuses any other number before a command runs",
  {
    processes: Schema.Union([
      Schema.Literals([-1, 0, 1, 127, 128, 129, 200.5]),
      Schema.Number,
      Schema.Int,
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 300 })),
    ]),
  },
  ({ processes }) =>
    Effect.gen(function* () {
      const s = { ...spec(), processes };
      const fits = Number.isSafeInteger(processes) && processes >= 128;
      expect(Schema.is(Spec)(s)).toBe(fits);
      const w = world();
      const made = yield* Effect.exit((yield* w.make()).make(s));
      expect(made._tag).toBe(fits ? "Success" : "Failure");
      if (!fits) expect(w.calls).toEqual([]);
    }),
);
it("C6 vector: a spec that names no number of processes has a limit that the tool's smallest machine can hold", () => {
  // A machine of 256M gives up at about 1,500 by itself, and then its service hangs for every other container.
  expect(spec().processes).toBeLessThan(1500);
});
const FLAGS = [
  "--all",
  "--force",
  "--format",
  "--init",
  "--read-only",
  "--tmpfs",
  "--cap-drop",
  "--cap-add",
  "--cpus",
  "--memory",
  "--volume",
  "--network",
  "--name",
  "--label",
  "-s",
  "--interactive",
  "--user",
];

it.effect(
  "C6 a program that brings an environment, a shell or more is refused before it starts",
  () =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      yield* containers.make(s);
      const guest = yield* containers.open(s);
      w.calls.length = 0;
      for (const command of [
        ChildProcess.make("cat", [], { env: { TOKEN: SECRET } }),
        ChildProcess.make("cat", [], { extendEnv: true }),
        ChildProcess.make("cat", [], { shell: true }),
        ChildProcess.make("cat", [], { additionalFds: { fd3: { type: "output" } } }),
        ChildProcess.make("cat").pipe(ChildProcess.pipeTo(ChildProcess.make("cat"))),
        // `env` would take these for variables.
        ChildProcess.make(`TOKEN=${SECRET}`, ["cat"]),
        ChildProcess.make("=", ["cat"]),
      ])
        expect(yield* Effect.flip(Effect.scoped(guest.spawner.spawn(command)))).toMatchObject({
          reason: { _tag: "BadArgument" },
        });
      const read = guest.read([`TOKEN=${SECRET}`, "cat"], {
        bytes: 9,
        time: Duration.seconds(1),
      });
      expect((yield* Effect.flip(read)).reason).toBe("failed");
      expect(w.calls).toEqual([]);
      // What is left goes through the check of the rules, then the change of user, then the program.
      yield* guest.spawner.exitCode(ChildProcess.make("cat", ["--ssh"], { cwd: "/session/a" }));
      const { args } = w.calls[0]!;
      const table = args.findIndex((arg) => arg.startsWith("kalfa_"));
      const user = args.indexOf("/usr/bin/setpriv");
      const folder = args.indexOf("--chdir=/session/a");
      expect([table, user, folder, args.length - 2]).toEqual(
        [table, user, folder, args.indexOf("cat")].toSorted((a, b) => a - b),
      );
      expect(args.slice(-2)).toEqual(["cat", "--ssh"]);
      // The change of user and all of the environment, so no variable of this computer or of the image is in it.
      expect(args.slice(user)).toEqual([
        "/usr/bin/setpriv",
        "--reuid=1000",
        "--regid=1000",
        "--clear-groups",
        "--bounding-set=-all",
        "--inh-caps=-all",
        "--no-new-privs",
        "--seccomp-filter=/usr/lib/kalfa/vsock-filter.bpf",
        "--",
        "/usr/bin/env",
        "-i",
        "--chdir=/session/a",
        "HOME=/session",
        "PATH=/usr/local/bin:/usr/bin:/bin",
        "LANG=C.UTF-8",
        "cat",
        "--ssh",
      ]);
    }).pipe(Effect.scoped),
);

it.effect.prop(
  "C7 a read ends at its limit of bytes or time, while the program still prints",
  { most: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })) },
  ({ most }) =>
    Effect.gen(function* () {
      const w = world();
      const s = spec();
      const containers = yield* w.make();
      yield* containers.make(s);
      const guest = yield* containers.open(s);
      let printed = 0;
      const endless = Stream.fromEffectRepeat(
        Effect.sync(() => {
          printed += 1;
          return new Uint8Array(1);
        }),
      ).pipe(Stream.take(10_000));
      const limit = { bytes: most, time: Duration.seconds(5) };
      w.breakAt((step) => (step === "program" ? { code: 0, out: endless } : undefined));
      expect((yield* Effect.flip(guest.read(["yes"], limit))).reason).toBe("failed");
      expect(printed).toBeLessThan(most + 20);
      expect(w.children()).toBe(0);
      w.breakAt((step) => (step === "program" ? "hang" : undefined));
      const start = yield* Clock.currentTimeMillis;
      expect((yield* inTime(Effect.flip(guest.read(["sleep"], limit)))).reason).toBe("failed");
      expect((yield* Clock.currentTimeMillis) - start).toBeLessThanOrEqual(6000);
      expect(w.children()).toBe(0);
      // Exactly the limit is not past it. Neither a failed program nor a tool with much to say is an answer.
      w.breakAt((step) => (step === "program" ? { code: 0, out: "x".repeat(most) } : undefined));
      expect(yield* guest.read(["cat"], limit)).toHaveLength(most);
      w.breakAt((step) => (step === "program" ? { code: 3, out: "x" } : undefined));
      expect((yield* Effect.flip(guest.read(["cat"], limit))).reason).toBe("failed");
      w.breakAt(undefined);
      const strict = yield* w.make({ bytes: 5 });
      expect((yield* Effect.flip(strict.find(s.labels))).reason).toBe("failed");
    }).pipe(Effect.scoped),
);

it.effect("C7 a stop that hangs does not hold up the end of a session for good", () =>
  Effect.gen(function* () {
    const w = world();
    const s = spec();
    const containers = yield* w.make();
    yield* containers.make(s);
    yield* inTime(
      Effect.scoped(
        Effect.gen(function* () {
          yield* containers.open(s);
          w.breakAt((step) => (step === "stop" ? "hang" : undefined));
        }),
      ),
    );
    expect(w.children()).toBe(0);
    w.breakAt(undefined);
    yield* Effect.scoped(containers.open(s));
  }),
);

/** How long a call takes on a tool that answers one step, and all that come after it, too late or never. */
const slowFrom = Effect.fnUntraced(function* (
  call: "make" | "open" | "remove",
  from: Step,
  late: Reply | "hang",
) {
  const w = world();
  const old = spec();
  const s = call === "open" ? { ...old, memory: "3G" } : old;
  const containers = yield* w.make();
  if (call !== "make") yield* containers.make(old);
  // An open that has to make as much as it can.
  if (call === "open") w.things.network.delete(s.name);
  let slow = false;
  w.breakAt((step) => {
    slow ||= step === from;
    return slow ? late : undefined;
  });
  const start = yield* Clock.currentTimeMillis;
  expect((yield* inTime(refusal(containers[call](s)))).reason).toBe("failed");
  expect(w.children()).toBe(0);
  return (yield* Clock.currentTimeMillis) - start;
});
const MAKES = ["image", "delete container", "create network", "create container"] as const;
const CALLS = [
  ...[...STEPS, ...MAKES].map((from) => ["open", from, 60] as const),
  ...(["list container", "list volume", "list network"] as const).flatMap((from) => [
    ["make", from, 30] as const,
    ["remove", from, 30] as const,
  ]),
  ...(["image", "create network", "create volume", "create container"] as const).map(
    (from) => ["make", from, 30] as const,
  ),
  ...(["delete container", "delete volume", "delete network"] as const).map(
    (from) => ["remove", from, 30] as const,
  ),
];
it.effect.each(CALLS)(
  "C7 %s ends in time on a tool that hangs from %s on: %i seconds",
  ([call, from, most]) =>
    Effect.gen(function* () {
      // The clock runs on while other work goes on, so a few seconds are the test's own.
      expect(yield* slowFrom(call, from, "hang")).toBeLessThanOrEqual((most + 3) * 1000);
    }),
);

it.effect("C7 the first program's tries share one limit of time, however each of them fails", () =>
  Effect.gen(function* () {
    // It says no after 20 seconds, 21 times.
    const no = Stream.fromEffect(Effect.as(Effect.sleep("20 seconds"), new Uint8Array()));
    expect(yield* slowFrom("open", "own", { code: 1, out: no })).toBeLessThanOrEqual(63_000);
  }),
);

it.effect("C7 an open runs at most 31 commands, however much it has to make", () =>
  Effect.gen(function* () {
    const most: number[] = [];
    // Without a fault, with a container that got another image, with one that cannot start, and with both.
    for (const [moves, fails] of [
      [false, false],
      [true, false],
      [false, true],
      [true, true],
    ]) {
      const w = world();
      const old = spec();
      const s = { ...old, memory: "3G" };
      const containers = yield* w.make();
      yield* containers.make(old);
      w.things.network.delete(s.name);
      w.calls.length = 0;
      let moved = !moves;
      let failed = !fails;
      w.breakAt((step, usual) => {
        if (step === "create container" && !moved) {
          moved = true;
          w.moveImage(`sha256:${"cd".repeat(32)}`);
          const reply = usual();
          w.moveImage(DIGEST);
          return reply;
        }
        if (step !== "start" || failed) return undefined;
        failed = true;
        w.things.network.delete(s.name);
        return { code: 1 };
      });
      yield* Effect.exit(Effect.scoped(containers.open(s)));
      expect([moved, failed]).toEqual([true, true]);
      most.push(w.calls.length);
    }
    expect(Math.max(...most)).toBe(31);
  }),
);
