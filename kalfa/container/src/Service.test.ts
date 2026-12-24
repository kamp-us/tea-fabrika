// V1 to V10 on the scripted tool: when the container service is started, and what a missing container then means. They
// prove order, refusals and arguments, never what the real service does.
import { execFileSync } from "node:child_process";

import { expect, it } from "@effect/vitest";
import { Clock, Effect, Fiber, Logger, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import samples from "./fixtures/container-1.8.0.json" with { type: "json" };
import { type Containers, Job, type Refused, type Spec, type Start } from "./index.ts";
import * as Answers from "./internal/answers.ts";
import {
  bytes,
  DIGEST,
  down,
  inTime,
  type Reply,
  spec,
  STEPS,
  type Step,
  UNREGISTERED,
  USUAL,
  world,
} from "./Tool.test-support.ts";
import type { Settings } from "./values.ts";

type World = ReturnType<typeof world>;
const KINDS = ["container", "volume", "network"] as const;
const OTHER = "/data/other";
const nothing = () => Effect.void;
const job = Job.make({ command: ["job"], bytes: 5 });

/** Everything that can be asked of this package. */
const CALLS: Record<
  "find" | "make" | "open" | "keep" | "halt" | "remove" | "run" | "look" | "stop",
  (containers: Containers, s: Spec, start: Start) => Effect.Effect<unknown, Refused>
> = {
  find: ({ find }, s) => Effect.map(find(s.labels), ({ length }) => length),
  make: ({ make }, s) => make(s),
  open: ({ open }, s) => Effect.asVoid(Effect.scoped(open(s))),
  keep: ({ keep }, s) => Effect.asVoid(keep(s, nothing)),
  halt: ({ stop }, s) => stop(s),
  remove: ({ remove }, s) => remove(s),
  run: ({ kept }, s, start) => kept(s, start).run(job),
  look: ({ kept }, s, start) => kept(s, start).look,
  stop: ({ kept }, s, start) => kept(s, start).stop,
};
type Call = keyof typeof CALLS;
const names = Object.keys(CALLS) as ReadonlyArray<Call>;

/** What was asked about the service or of it, and never of a container. */
const ABOUT: ReadonlyArray<Step> = ["status", "ps", "start service"];
const about = (w: World) => w.steps().filter((step) => ABOUT.includes(step));
const others = (w: World) => w.steps().filter((step) => !ABOUT.includes(step));
const starts = (w: World) => w.calls.filter(({ step }) => step === "start service");
const ids = (w: World) => KINDS.map((kind) => w.things[kind].size);

/** A world with one kept container, and every sentence that this package logs in it. */
const setting = Effect.fnUntraced(function* (settings?: Partial<Settings>) {
  const w = world();
  const s = spec();
  const said: Array<unknown> = [];
  const logger = Logger.layer([Logger.make(({ message }) => void said.push(message))]);
  const containers = yield* w.make(settings);
  yield* containers.make(s);
  const { start } = yield* containers.keep(s, nothing);
  w.calls.length = 0;
  return {
    w,
    s,
    start,
    said: () => said.map((one) => (Array.isArray(one) && one.length === 1 ? one[0] : one)),
    call: (name: Call) => CALLS[name](containers, s, start).pipe(Effect.provide(logger)),
  };
});
type Setting = Effect.Success<ReturnType<typeof setting>>;
/** What a call answered: its value, or its reason. */
const answer = (one: Setting, name: Call) =>
  Effect.match(one.call(name), {
    onFailure: ({ reason }): unknown => reason,
    onSuccess: (value) => ({ value }),
  });

const STARTED = "The container service did not run, so it was started.";
const RUN =
  "The container service does not run and could not be started. Run: container system start";
const NO_FOLDER =
  "The container service does not run, and its usual data folder is not there. If it never ran on this computer, run: container system start. If it keeps its data in another folder, run: container system start --app-root <folder>";
const SLOW =
  "The container service did not run. A start was asked for and has not answered yet. It is asked again. If this goes on, run: container system start";
const stuck = (folder: string, more = "") =>
  `The container service does not run, and its data folder has not answered: ${folder}. It is asked again. If this goes on, check the disk it is on${more}.`;

it.effect.each(names)("V1 %s brings a down service up, each time it is down", (name) =>
  Effect.gen(function* () {
    const one = yield* setting();
    // The same world, where the containers stopped and the service did not.
    const never = yield* setting();
    for (const time of [1, 2]) {
      one.w.service.stop();
      never.w.service.stop();
      never.w.service.start();
      for (const { w } of [one, never]) w.calls.length = 0;
      expect(yield* answer(one, name), `time ${time}`).toEqual(yield* answer(never, name));
      expect(starts(one.w)).toHaveLength(1);
      expect(about(never.w)).toEqual([]);
      expect(others(one.w)).toEqual(["list container", ...others(never.w)]);
      expect(ids(one.w)).toEqual(ids(never.w));
      expect(one.w.service.over()).toBe(USUAL);
      expect(one.said()).toEqual(Array.from({ length: time }, () => STARTED));
    }
  }),
);

/** What the first list says. Only the first of these is of a service that is not there. */
const LISTS: ReadonlyArray<readonly [name: string, reply: Reply]> = [
  ["is down", down("list container")],
  ["fails in another way", { code: 1, err: "XPC connection error: Connection interrupted" }],
  ["fails without a word", { code: 1 }],
  ["hangs", "hang"],
];
const STATUS: ReadonlyArray<readonly [name: string, reply: Reply]> = [
  ["unregistered", UNREGISTERED],
  ["not running", { code: 1, out: '{"status":"not running"}' }],
  ["another word", { code: 1, out: '{"status":"stopping"}' }],
  ["no JSON", { code: 1, out: "apiserver is not running and not registered with launchd" }],
  ["nothing", { code: 1 }],
  ["hangs", "hang"],
  ["cannot start", "cannot start"],
];
const PS: ReadonlyArray<readonly [name: string, reply: Reply]> = [
  ["none", { code: 0, out: "/usr/sbin/distnoted\n/usr/local/bin/container\n/bin/ps\n" }],
  ["one", { code: 0, out: "/usr/local/bin/container-apiserver\n/bin/ps\n" }],
  ["one by its bare name", { code: 0, out: "/bin/ps\ncontainer-apiserver" }],
  ["one that ends", { code: 0, out: "/bin/ps\n(container-apiserver)\n" }],
  ["no process at all", { code: 0, out: "\n" }],
  ["fails", { code: 1, out: "/bin/ps\n" }],
  ["hangs", "hang"],
  ["cannot start", "cannot start"],
];
it.effect.each(
  LISTS.flatMap(([list, first]) =>
    STATUS.flatMap(([status, second]) =>
      PS.map(([ps, third]) => ({ list, status, ps, replies: [first, second, third] as const })),
    ),
  ),
)("V2 a list that $list, a status of $status and a ps of $ps", ({ list, status, ps, replies }) =>
  Effect.gen(function* () {
    const one = yield* setting();
    const { w } = one;
    w.service.stop();
    let lists = 0;
    w.breakAt((step) => {
      if (step === "list container") return lists++ === 0 ? replies[0] : undefined;
      if (step === "status") return replies[1];
      return step === "ps" ? replies[2] : undefined;
    });
    const absent = list === "is down" && status === "unregistered" && ps === "none";
    const said = yield* inTime(answer(one, "find"));
    expect(starts(w)).toHaveLength(absent ? 1 : 0);
    expect(w.service.over()).toBe(absent ? USUAL : undefined);
    expect(w.steps().filter((step) => step === "list container")).toHaveLength(absent ? 2 : 1);
    if (absent) expect(said).toEqual({ value: 1 });
    // A tool that is not there any more is told as that.
    else expect(said).toBe(list === "is down" && status === "cannot start" ? "missing" : "failed");
    if (list !== "is down") expect(about(w)).toEqual([]);
    expect(one.said()).toEqual(absent ? [STARTED] : []);
    expect(w.children()).toBe(0);
  }),
);

it("V2 format: the reader takes what the real tool said of its service", () => {
  const read = (sample: unknown) => Effect.runSync(Answers.status(bytes(JSON.stringify(sample))));
  expect(read(samples.status)).toBe("running");
  expect(read(samples["down-status"])).toBe("unregistered");
});

it.effect("V2 a service that goes between two lists is brought back by the next one", () =>
  Effect.gen(function* () {
    // The list of containers has other words for a service that is not there than these two.
    for (const last of ["list volume", "list network"] as const) {
      const one = yield* setting();
      const { w } = one;
      let went = false;
      w.breakAt((step) => {
        if (step === last && !went) {
          went = true;
          w.service.stop();
        }
        return undefined;
      });
      expect(yield* answer(one, "make"), last).toEqual({ value: undefined });
      expect(starts(w), last).toHaveLength(1);
    }
  }),
);

it.effect("V2 a service that somebody else just started is asked once more, and not started", () =>
  Effect.gen(function* () {
    for (const comes of [true, false]) {
      const one = yield* setting();
      const { w } = one;
      w.service.stop();
      w.breakAt((step) => {
        if (step !== "status") return undefined;
        if (comes) w.service.start();
        return { code: 0, out: '{"status":"running"}' };
      });
      const said = yield* answer(one, "find");
      if (comes) expect(said).toEqual({ value: 1 });
      else expect(said).toBe("failed");
      expect(w.steps()).toEqual(["list container", "status", "list container"]);
      expect(one.said()).toEqual([]);
    }
  }),
);

it.effect.each(names)(
  "V3 %s leaves a service that runs alone, whatever folder it is over",
  (name) =>
    Effect.gen(function* () {
      const usual = yield* setting();
      yield* answer(usual, name);
      expect(about(usual.w)).toEqual([]);
      for (const data of [undefined, USUAL, "/data/third"]) {
        const w = world();
        w.service.folder(OTHER, DIGEST);
        w.service.stop();
        w.service.start(OTHER);
        const s = spec();
        const containers = yield* w.make(data === undefined ? {} : { data });
        yield* containers.make(s);
        const { start } = yield* containers.keep(s, nothing);
        w.calls.length = 0;
        yield* CALLS[name](containers, s, start).pipe(Effect.exit);
        expect(w.steps()).toEqual(usual.w.steps());
        expect(w.service.over()).toBe(OTHER);
      }
    }),
);

const folder = Schema.Union([
  Schema.Literals(["/Volumes/One Disk/container data", "/a", "/ü/ş", "/--app-root", '/a "b"']),
  Schema.String.check(Schema.isPattern(/^\/[^\0]*$/)),
]);
it.effect.prop(
  "V4 a start names the folder of the setting word for word, asks for no kernel and hears nobody",
  { data: Schema.UndefinedOr(folder) },
  ({ data }) =>
    Effect.gen(function* () {
      const one = yield* setting(data === undefined ? {} : { data });
      const { w } = one;
      if (data !== undefined) w.service.folder(data, DIGEST);
      w.service.stop();
      w.calls.length = 0;
      yield* one.call("find");
      const told = new TextDecoder().decode(bytes(data ?? ""));
      expect(starts(w).map(({ args }) => args)).toEqual([
        [
          "system",
          "start",
          "--disable-kernel-install",
          ...(data === undefined ? [] : ["--app-root", told]),
        ],
      ]);
      expect(w.calls.filter(({ step }) => step === "status").map(({ args }) => args)).toEqual([
        ["system", "status", "--format", "json"],
      ]);
      expect(w.calls.filter(({ step }) => step === "ps").map(({ args }) => args)).toEqual([
        ["-x", "-o", "comm="],
      ]);
      for (const { step, mute } of w.calls) expect(mute, step).toBe(true);
    }),
);

it.effect(
  "V5 over a wrong folder no job is told as gone, no files as lost and no removal as done, and nothing is made",
  () =>
    Effect.gen(function* () {
      for (const image of [undefined, DIGEST.replaceAll("a", "c")]) {
        const one = yield* setting();
        const { w, s } = one;
        const volume = w.things.volume.get(s.name)!.id;
        w.service.folder(OTHER, image);
        // A person stops the service, and then starts it over another folder.
        w.service.stop();
        w.service.start(OTHER);
        for (const name of ["look", "stop", "run", "make", "open", "keep"] as const)
          expect(yield* answer(one, name), name).toBe("image");
        expect(yield* answer(one, "remove")).toEqual({ value: "unsure" });
        expect(ids(w)).toEqual([0, 0, 0]);
        // And over the right one again. The stop ended the job, so now its end is true.
        w.service.stop();
        w.service.start();
        expect(yield* answer(one, "look")).toEqual({ value: { _tag: "Gone" } });
        yield* one.call("open");
        expect(w.things.volume.get(s.name)!.id).toBe(volume);
        expect(ids(w)).toEqual([1, 1, 1]);
        expect(yield* answer(one, "remove")).toEqual({ value: "gone" });
        expect(ids(w)).toEqual([0, 0, 0]);
      }
    }),
);

it.effect(
  "V6 a container or volume that is truly gone is told so, and the image is not asked for twice",
  () =>
    Effect.gen(function* () {
      const one = yield* setting();
      one.w.things.container.delete(one.s.name);
      expect(yield* answer(one, "look")).toEqual({ value: { _tag: "Gone" } });
      expect(one.w.steps()).toEqual(["list container", "image"]);
      expect(yield* answer(one, "stop")).toEqual({ value: undefined });
      expect(yield* answer(one, "run")).toBe("failed");
      one.w.things.volume.delete(one.s.name);
      for (const name of ["open", "keep"] as const) expect(yield* answer(one, name)).toBe("lost");
    }),
);

it.effect(
  "V7 no folder is started that is not there, and once it is there the next call starts",
  () =>
    Effect.gen(function* () {
      for (const data of [undefined, OTHER]) {
        const one = yield* setting(data === undefined ? {} : { data });
        const { w } = one;
        if (data !== undefined) w.service.folder(data, DIGEST);
        w.service.stop();
        w.service.connect(data ?? USUAL, false);
        for (const name of ["find", "open", "look"] as const)
          expect(yield* answer(one, name)).toBe("service");
        expect(starts(w)).toEqual([]);
        expect(w.service.over()).toBeUndefined();
        const why =
          data === undefined
            ? NO_FOLDER
            : `The data folder of the container service is not there: ${data}. Connect its disk, or correct the setting containers.data.`;
        expect(one.said()).toEqual([why]);
        w.service.connect(data ?? USUAL, true);
        yield* one.call("find");
        expect(w.service.over()).toBe(data ?? USUAL);
        expect(one.said()).toEqual([why, STARTED]);
      }
    }),
);

it.effect(
  "V7 a folder that does not answer is not told as missing, and is asked once for each pause",
  () =>
    Effect.gen(function* () {
      for (const data of [undefined, OTHER]) {
        const one = yield* setting(data === undefined ? {} : { data });
        const { w } = one;
        const folder = data ?? USUAL;
        const why = stuck(folder, data === undefined ? "" : ", or correct containers.data");
        w.service.folder(OTHER, DIGEST);
        w.service.stop();
        w.service.stick(folder);
        for (const time of [1, 2]) {
          expect(yield* inTime(answer(one, "find"))).toBe("service");
          expect(yield* inTime(answer(one, "find"))).toBe("service");
          expect(w.service.looks).toEqual(Array.from({ length: time }, () => folder));
          yield* TestClock.adjust("31 seconds");
        }
        expect(starts(w)).toEqual([]);
        expect(one.said()).toEqual([why]);
        w.service.stick(folder, false);
        yield* one.call("find");
        expect(w.service.over()).toBe(folder);
        expect(one.said()).toEqual([why, STARTED]);
      }
    }),
);

it.effect("V7 a folder that is not named from the root is never started", () =>
  Effect.gen(function* () {
    for (const data of ["", "data", "./data", "~/data", "--app-root"]) {
      const one = yield* setting({ data });
      one.w.service.folder(data, DIGEST);
      one.w.service.stop();
      expect(yield* answer(one, "find")).toBe("service");
      expect(starts(one.w)).toEqual([]);
    }
  }),
);

it.effect.prop(
  "V8 many callers at once make one start for each pause, and hear one sentence for each state",
  {
    callers: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 })),
    fails: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
    how: Schema.Literals(["ends with 1", "hangs", "cannot start"]),
    data: Schema.UndefinedOr(Schema.Literal("/Volumes/One Disk")),
  },
  ({ callers, fails, how, data }) =>
    Effect.gen(function* () {
      const one = yield* setting(data === undefined ? {} : { data });
      const { w } = one;
      if (data !== undefined) w.service.folder(data, DIGEST);
      const reply: Reply =
        how === "ends with 1" ? { code: 1 } : how === "hangs" ? "hang" : "cannot start";
      // One that gave no answer may work yet, so nobody is told that it failed.
      const told = how === "hangs" ? SLOW : RUN;
      const sentence = data === undefined ? told : `${told} --app-root '${data}'`;
      const all = Effect.all(
        Array.from({ length: callers }, () => answer(one, "find")),
        { concurrency: "unbounded" },
      );
      /** The service goes, some starts fail, and then one works. */
      const round = Effect.gen(function* () {
        w.service.stop();
        w.calls.length = 0;
        w.breakAt((step) => (step === "start service" ? reply : undefined));
        for (let failed = 1; failed <= fails; failed++) {
          expect(yield* inTime(all)).toEqual(Array.from({ length: callers }, () => "service"));
          expect(starts(w)).toHaveLength(failed);
          // Nobody tries again before the pause is over.
          yield* TestClock.adjust("20 seconds");
          expect(yield* inTime(answer(one, "find"))).toBe("service");
          expect(starts(w)).toHaveLength(failed);
          yield* TestClock.adjust("11 seconds");
        }
        w.breakAt(undefined);
        const found = data === undefined ? 1 : 0;
        for (const each of yield* inTime(all)) expect(each).toEqual({ value: found });
        expect(starts(w)).toHaveLength(fails + 1);
      });
      yield* round;
      expect(one.said()).toEqual([sentence, STARTED]);
      yield* round;
      expect(one.said()).toEqual([sentence, STARTED, sentence, STARTED]);
      expect(w.children()).toBe(0);
    }),
);

/**
 * What the tool would get from this text, typed into a shell. Were the folder not quoted, drawn text would run as commands. So
 * this shell is a restricted one that finds no program, writes no file and sends no signal. An empty `PATH` would be the
 * current folder.
 */
const typed = (text: string) =>
  execFileSync(
    "/bin/bash",
    ["-r", "-c", `enable -n kill\ncontainer() { printf '%s\\0' "$@"; }\n${text}`],
    {
      encoding: "utf8",
      env: { PATH: "/nowhere" },
    },
  )
    .split("\0")
    .slice(0, -1);
/** Whether the command is the same text in a line of JSON. A single quote is no such case: the command holds a backslash for it. */
const sameInJson = (folder: string) =>
  JSON.stringify(folder) === `"${folder}"` && !folder.includes("'");
// Plants: put the folder in double quotes; in none; leave a single quote in it as it is.
it.effect.prop(
  "V8 the start that a person copies from the sentence gives the tool the very folder of the setting, also out of a line of JSON unless the folder holds a quote, a backslash or a control character",
  {
    data: Schema.Union([
      Schema.Literals([
        "/Volumes/Data/containers",
        "/Volumes/One Disk/containers",
        "/Volumes/$Data/`id`/$(id)",
        "/it's/'''",
        '/a "b"',
        "/a\\b\\",
        "/--app-root ",
      ]),
      Schema.String.check(Schema.isPattern(/^\/[^\0\p{Cs}]*$/u)),
    ]),
    how: Schema.Literals(["ends with 1", "hangs"]),
  },
  ({ data, how }) =>
    Effect.gen(function* () {
      const one = yield* setting({ data });
      const { w } = one;
      w.service.folder(data, DIGEST);
      w.service.stop();
      w.breakAt((step) =>
        step === "start service" ? (how === "hangs" ? "hang" : { code: 1 }) : undefined,
      );
      expect(yield* inTime(answer(one, "find"))).toBe("service");
      const say = String(one.said()[0]);
      const start = ["system", "start", "--app-root", data];
      const after = (text: string) => text.slice(text.search(/[Rr]un: /u) + "run: ".length);
      expect(typed(after(say)), "the sentence").toEqual(start);
      if (!sameInJson(data)) return;
      // As the build host prints it. A person copies what is between `run: ` and the end of the string.
      const line = JSON.stringify({ state: "waiting", say });
      expect(typed(after(line).slice(0, -'"}'.length)), "the line of JSON").toEqual(start);
    }),
);

it.effect("V8 a start that works and answers too late is never told as failed", () =>
  Effect.gen(function* () {
    const one = yield* setting();
    const { w } = one;
    w.service.stop();
    w.breakAt((step, usual) => {
      if (step !== "start service") return undefined;
      usual();
      return "hang";
    });
    const refused = yield* inTime(Effect.flip(one.call("find")));
    expect(refused.reason).toBe("service");
    expect(refused.message).toContain("no start of it has worked yet");
    expect(yield* answer(one, "find")).toEqual({ value: 1 });
    expect(starts(w)).toHaveLength(1);
    expect(one.said()).toEqual([SLOW]);
  }),
);

it.effect("V8 a failure is told again when the service ran in between, whoever started it", () =>
  Effect.gen(function* () {
    const one = yield* setting();
    const { w } = one;
    w.breakAt((step) => (step === "start service" ? { code: 1 } : undefined));
    for (const time of [1, 2]) {
      w.service.stop();
      expect(yield* answer(one, "find")).toBe("service");
      expect(one.said()).toEqual(Array.from({ length: time }, () => RUN));
      w.service.start();
      yield* one.call("find");
      yield* TestClock.adjust("31 seconds");
    }
  }),
);

it.effect("V8 a caller that gives up leaves the start to the next one", () =>
  Effect.gen(function* () {
    const one = yield* setting();
    const { w } = one;
    w.service.stop();
    w.breakAt((step) => (step === "start service" && starts(w).length === 1 ? "hang" : undefined));
    const settle = Effect.gen(function* () {
      for (let turn = 0; turn < 100; turn++) yield* Effect.yieldNow;
    });
    const first = yield* Effect.forkChild(one.call("find"));
    yield* settle;
    const second = yield* Effect.forkChild(answer(one, "find"));
    yield* settle;
    expect(starts(w)).toHaveLength(1);
    yield* Fiber.interrupt(first);
    expect(yield* Fiber.join(second)).toEqual({ value: 1 });
    expect(starts(w)).toHaveLength(2);
    expect(one.said()).toEqual([STARTED]);
    expect(w.children()).toBe(0);
  }),
);

it.effect("V9 no command but a list is run again because the service went", () =>
  Effect.gen(function* () {
    // It did its work, and the service went after it, or before its answer came.
    for (const answers of [false, true]) {
      for (const step of STEPS.slice(3)) {
        // These two are tried again after any failure, as before: the container may not be ready, or not able to start.
        if (!answers && (step === "own" || step === "start")) continue;
        const one = yield* setting();
        const { w } = one;
        let went = false;
        w.breakAt((now, usual) => {
          if (now !== step || went) return undefined;
          went = true;
          const reply = usual();
          w.service.stop();
          return answers ? reply : down(now);
        });
        yield* Effect.exit(inTime(one.call("open")));
        // The one stop more is of the guest's end. A container that this open made again is another one, so it gets its own look.
        const again = step === "inspect stopped" && w.steps().includes("create container");
        const most = step === "stop" || again ? 2 : 1;
        expect(w.steps().filter((now) => now === step).length, step).toBeLessThanOrEqual(most);
      }
      const one = yield* setting();
      const { w } = one;
      w.breakAt((now) => {
        if (now !== "program") return undefined;
        w.service.stop();
        return answers ? { code: 0, out: "started\n" } : down(now);
      });
      expect(yield* answer(one, "run")).toEqual(answers ? { value: undefined } : "failed");
      expect(others(w)).toEqual(["list container", "program"]);
      expect(starts(w)).toEqual([]);
    }
  }),
);

/** The same answer, 25 seconds later. */
const slow = (reply: Reply): Reply =>
  typeof reply === "string"
    ? reply
    : {
        ...reply,
        out: Stream.fromEffect(
          Effect.as(
            Effect.sleep("25 seconds"),
            bytes(typeof reply.out === "string" ? reply.out : ""),
          ),
        ),
      };
it.effect("V10 a call that meets a hang on the way ends in time, however many wait with it", () =>
  Effect.gen(function* () {
    for (const [hangs, reason] of [
      ["status", "failed"],
      ["ps", "failed"],
      ["the folder", "service"],
      ["start service", "service"],
      ["list container", "failed"],
    ] as const) {
      const one = yield* setting();
      const { w } = one;
      w.service.stop();
      if (hangs === "the folder") w.service.stick(USUAL);
      let started = false;
      w.breakAt((step) => {
        started ||= step === "start service";
        return step === hangs && (step !== "list container" || started) ? "hang" : undefined;
      });
      const from = yield* Clock.currentTimeMillis;
      const all = Array.from({ length: 8 }, () => answer(one, "find"));
      const said = yield* inTime(Effect.all(all, { concurrency: "unbounded" }));
      expect(new Set(said), hangs).toEqual(new Set([reason]));
      // One hang of the 30 seconds, and a few of the test's own.
      expect((yield* Clock.currentTimeMillis) - from, hangs).toBeLessThanOrEqual(33_000);
      expect(w.children(), hangs).toBe(0);
    }
    // A tool that is slow and answers adds up: three more commands, and the list again.
    const one = yield* setting();
    one.w.service.stop();
    const from = yield* Clock.currentTimeMillis;
    one.w.breakAt((step, usual) => (ABOUT.includes(step) ? slow(usual()) : undefined));
    yield* inTime(one.call("find"));
    expect((yield* Clock.currentTimeMillis) - from).toBeLessThanOrEqual(99_000);
  }),
);
