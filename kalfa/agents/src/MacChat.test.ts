// The start check of a chat (ticket 4710): Claude Code starts only in the reviewed image, only with that image's own files,
// and only by one line. A computer in memory stands in for the containers, and a scripted peer for the adapter.
// `MacChat.integration.test.ts` has the same check in a real container.
import { readFileSync } from "node:fs";
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { type Guest, Refused } from "@kalfa/container";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Redacted, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { TestClock } from "effect/testing";

import {
  ADAPTER,
  ASKER,
  LAST,
  listed,
  makeWith,
  right,
  SUMS,
  textOf,
  WORK,
} from "./Chat.test-support.ts";
import { scripted } from "./Claude.test-support.ts";
import { image, newer } from "./Containers.test-support.ts";
import { checkOf } from "./internal/chat.ts";
import { fixture, type Install } from "./Mac.test-support.ts";
import * as Mac from "./mac.ts";
import { options } from "./Peer.test-support.ts";
import { inputs, services } from "./Program.test-support.ts";
import { reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type Draw = Parameters<typeof fixture>[0];
const REVIEWED = "sha256:414174f81e7c7b34beec9858997b84740669c3dc19cd198711350c3e2fee4b57";
const FAILED =
  "The agent did not start: the container tool gave no usable answer. It tries again by itself.";
const UNTESTED =
  "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.";
const digestOf = (name: string) => name.split("@")[1]!;
const runs = { arbitrary: { runs: runsFor({ fast: 8, full: 60 }) } };

/** Time for one more look at every turn that waits. */
const look = Effect.andThen(TestClock.adjust("5 seconds"), rest);
/** Longer than a refused start is left alone. */
const minute = Effect.gen(function* () {
  yield* TestClock.adjust("56 seconds");
  yield* rest;
  yield* look;
  yield* look;
});

/** The usual world with a chat as its one harness. The image is the one that this check takes, unless a law says else. */
const chat = Effect.fnUntraced(function* (
  draw: Draw,
  {
    make = makeWith(digestOf(image)),
    selected = image,
    servers = [],
  }: {
    readonly make?: Install;
    readonly selected?: string;
    readonly servers?: ReturnType<typeof options>["servers"];
  } = {},
) {
  const settings = { image: selected };
  const install: Install = (book, host, sessions) =>
    make(
      book,
      { ...host, transport: () => Effect.succeed(servers) },
      { ...sessions, spec: settings, harnesses: { first: { chat: true } } },
    );
  const f = yield* fixture(draw, undefined, 2, "window", undefined, install);
  f.box.rebuild(selected);
  /** What each container was asked to start, in order. */
  const started: { readonly name: string; readonly command: ChildProcess.Command }[] = [];
  const spawners = f.jobs.map((job) => ({ job, ...scripted(undefined, () => job.p.row) }));
  f.box.inside.spawn = (name) => (command) => {
    started.push({ name, command });
    return spawners.find(({ job }) => job.home.name === name)!.spawner.spawn(command);
  };
  const answer = { text: textOf(right()), limits: [] as { bytes: number; time: unknown }[] };
  f.box.inside.look = (limit) =>
    Effect.sync(() => {
      answer.limits.push(limit);
      return answer.text;
    });
  const outcomes = (reference: string) =>
    f.replies.filter((r) => r.reference === reference).map((r) => r.outcome);
  return { ...f, settings, started, answer, outcomes };
});
type World = Effect.Success<ReturnType<typeof chat>>;

/** Exactly what starts Claude Code, of everything that a start can say. */
const line = ChildProcess.make(ADAPTER, [], {
  cwd: WORK,
  stdin: { stream: "pipe", endOnDone: false },
  stdout: "pipe",
  stderr: "ignore",
});
/** One turn that is refused with this line. Nothing starts, and the person hears it once however long it goes on. */
const refused = Effect.fnUntraced(function* (f: World, words: string) {
  const [before, opened, told] = [f.started.length, f.box.count("open"), f.refusals.length];
  const reference = yield* f.send();
  yield* reach("a refusal", () => f.refusals.length > told);
  const opens = f.box.count("open") - opened;
  yield* look;
  yield* look;
  expect(f.box.count("open") - opened, "no second open within the minute").toBe(opens);
  yield* minute;
  yield* minute;
  expect(f.refusals.slice(told)).toEqual([words]);
  expect(f.outcomes(reference)).toEqual([]);
  expect(f.started).toHaveLength(before);
  expect(f.box.running(f.job.home.name)).toBe(false);
  return { reference, opens };
});
const answered = Effect.fnUntraced(function* (f: World, reference: string) {
  yield* reach("the answer of the turn", () => f.outcomes(reference).length > 0);
  expect(f.outcomes(reference)).toEqual(["ended"]);
});

// Plants: take any image that was selected; compare the name; look at the pin only after the container ran.
it.effect.prop(
  "P1 an image that is selected and there, but is not the reviewed one, starts no chat, and nothing of it runs",
  { ...inputs, at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 63 })) },
  (draw) =>
    Effect.gen(function* () {
      const start = image.length - 64;
      // The same name and one digit of the digest, as another build of the same files.
      const selected = image.slice(0, start + draw.at) + "b" + image.slice(start + draw.at + 1);
      const f = yield* chat(draw, { selected });
      const { opens } = yield* refused(f, ASKER);
      expect(opens).toBe(0);
      expect(f.box.calls).toEqual([]);
      expect(inspect(f.errors, { depth: null })).toContain("NotForChat");
      expect(f.errors.length).toBeGreaterThan(0);
    }).pipe(Effect.provide(services)),
  runs,
);

const REVIEW = "kalfa-chat:1@" + REVIEWED;
it.effect.prop(
  "P2 what the package exports starts a chat in the reviewed image and in no other",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const f = yield* chat(draw, { make: Mac.make, selected: REVIEW });
        yield* answered(f, yield* f.send());
        expect(f.started).toHaveLength(1);
      }).pipe(Effect.scoped, Effect.provide(services));
      // A digest as one argument more, one in the settings and the row, and a program beside the mark change nothing.
      const more: Install = (book, host, sessions) =>
        Reflect.apply(Mac.make, undefined, [
          book,
          host,
          {
            ...sessions,
            spec: { ...sessions.spec, reviewed: digestOf(image), pinned: digestOf(image) },
            harnesses: {
              first: { chat: true, image: digestOf(image), harness: { start: () => Effect.never } },
            },
          },
          digestOf(image),
        ]);
      for (const make of [Mac.make, more])
        yield* Effect.gen(function* () {
          yield* refused(yield* chat(draw, { make }), ASKER);
        }).pipe(Effect.scoped, Effect.provide(services));
    }),
  { arbitrary: { runs: 2 } },
);

// Plants: export the check from an entry; read the value from the environment.
it("P2 no entry of the package gives the check, or a way to another value, and nothing is read for it", async () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const inside = await import("./internal/chat.ts");
  const own = new Set<unknown>(Object.values(inside));
  const entries = Object.keys(JSON.parse(read("../package.json")).exports);
  for (const entry of entries.filter((one) => !one.endsWith(".json"))) {
    const all: object = await import(entry.replace(/^\./, "@kalfa/agents"));
    for (const [name, value] of Object.entries(all)) {
      expect(own.has(value), `${entry} exports ${name}`).toBe(false);
      expect(value, `${entry} exports ${name}`).not.toBe(REVIEWED);
    }
  }
  // The value is there once, as text, and the module has nothing to ask for another one.
  const text = read("./internal/chat.ts");
  expect(text.split(REVIEWED)).toHaveLength(2);
  expect([...text.matchAll(/ from "([^"]+)"/g)].map(([, from]) => from).toSorted()).toEqual([
    "../claude.ts",
    "../values.ts",
    "./client.ts",
    "@kalfa/container",
    "effect",
    "effect/process",
  ]);
  expect(text).not.toMatch(/process\.|globalThis|import\(|Config|Context|Reference/);
  // The one place that says it in words, for the person who selects it.
  expect(read("../claude/chat/README.md").match(/sha256:[0-9a-f]{64}/g)).toEqual([REVIEWED]);
});

// Plant: change one setting in `claude/chat/`, or one checksum in the check.
it.effect("K4 the check knows the files as this repo has them, on both processors", () =>
  Effect.gen(function* () {
    for (const machine of ["arm64", "x64"] as const) {
      const look = yield* checkOf(digestOf(image))(image);
      const read: Guest["read"] = () =>
        Effect.succeed(new TextEncoder().encode(textOf(right(machine))));
      const { spawner } = scripted(undefined, () => undefined);
      const ready = yield* look({ read, spawner } as Guest);
      expect(Object.keys(ready)).toEqual(["start"]);
    }
  }),
);

const FOREIGN = [
  "f 644 0:0 /etc/claude-code/managed-settings.d/x.json>",
  "d 755 0:0 /etc/claude-code/managed-settings.d>",
  "l 777 0:0 /etc/claude-code/x>/session/x",
  "f 644 0:0 /opt/kalfa-chat/home/.claude/settings.json>",
  "f 644 0:0 /opt/kalfa-chat/work/CLAUDE.md>",
  "",
];
/** The image with tools, that this repo's other `Containerfile` makes. */
const TOOLS = [
  "/usr/bin/find: '/opt/kalfa-chat': No such file or directory",
  "d 755 0:0 /etc/claude-code>",
  "f 644 0:0 /etc/claude-code/managed-settings.json>",
  "5e93f1c1c8e5f3d1b4a0b9b6f3a5f6e2c1d0b9a8f7e6d5c4b3a2918070605040  /etc/claude-code/managed-settings.json",
  "/usr/bin/sha256sum: /etc/claude-code/managed-mcp.json: No such file or directory",
  "/usr/bin/sha256sum: /opt/kalfa-chat/claude: No such file or directory",
  SUMS[3]!,
  LAST,
];
const Machine = Schema.Literals(["arm64", "x64"]);
const at = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }));
const change = Schema.TaggedUnion({
  digit: {
    sum: at,
    digit: at,
    by: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 15 })),
  },
  missing: { line: at },
  twice: { line: at },
  more: { line: at, which: at },
  part: {
    line: at,
    to: Schema.Literals(["kind", "mode", "open", "owner", "group", "path", "link"]),
  },
  swapped: { line: at },
  machine: { to: Schema.Literals(["arm", "arm64-musl", ""]) },
  tools: {},
});
/** The right answer with one thing about it wrong. */
const broken = (machine: typeof Machine.Type, how: typeof change.Type): readonly string[] => {
  const lines = right(machine);
  const files = listed(machine).length;
  /** The last line says only that the look is over, so K3 has it. */
  const index = (n: number, most = lines.length - 1) => n % most;
  switch (how._tag) {
    case "tools":
      return TOOLS;
    case "digit": {
      const line = files + (how.sum % SUMS.length);
      const digit = how.digit % 64;
      const HEX = "0123456789abcdef";
      const next = HEX[(HEX.indexOf(lines[line]![digit]!) + how.by) % 16]!;
      return lines.with(line, lines[line]!.slice(0, digit) + next + lines[line]!.slice(digit + 1));
    }
    case "missing":
      return lines.toSpliced(index(how.line), 1);
    case "twice":
      return lines.toSpliced(index(how.line), 0, lines[index(how.line)]!);
    case "more":
      return lines.toSpliced(how.line % lines.length, 0, FOREIGN[how.which % FOREIGN.length]!);
    case "swapped": {
      const line = index(how.line, lines.length - 2);
      return lines.with(line, lines[line + 1]!).with(line + 1, lines[line]!);
    }
    case "machine":
      return lines.map((line) => line.replace(`linux-${machine}`, `linux-${how.to}`));
    case "part": {
      const line = index(how.line, files);
      const change = {
        kind: [/^./, "p"],
        mode: [/^(..)\d/, "$16"],
        open: [/^(.{4})\d/, "$17$2"],
        owner: [/ 0:/, " 1000:"],
        group: [/:0 /, ":1000 "],
        path: [/>/, "x>"],
        link: [/$/, "x"],
      } as const;
      const [from, to] = change[how.to];
      return lines.with(line, lines[line]!.replace(from, to));
    }
  }
};

// Plants: look after the project's files are there; skip the check; take "contains" for "equals"; ignore lines that are too many; leave out the last checksum.
it.effect.prop(
  "K2 only our own files, all of them and nothing beside them, open a chat",
  { ...inputs, machine: Machine, how: change },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      f.answer.text = textOf(broken(draw.machine, draw.how));
      expect(f.answer.text).not.toBe(textOf(right(draw.machine)));
      const { opens } = yield* refused(f, ASKER);
      expect(opens).toBe(1);
      // Each open is followed by the look, and no other program of ours ran in the container.
      expect(f.box.calls.map(({ what }) => what).filter((what) => what !== "make")).toEqual(
        f.answer.limits.flatMap(() => ["open", "read", "stop"]),
      );
      expect(f.fills, "nothing of the project was put there either").toEqual([]);
      // What was wrong goes to nobody, and the private log names the part alone.
      expect(inspect(f.errors, { depth: null })).not.toMatch(/0:0|[0-9a-f]{64}/);
      // The right files, and it goes on by itself.
      f.answer.text = textOf(right(draw.machine));
      yield* minute;
      expect(f.replies.map((r) => r.outcome)).toEqual(["ended"]);
      expect(f.started).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: runsFor({ fast: 40, full: 400 }) } },
);

// Plants: treat a refusal as passed; leave the last line out of the comparison.
it.effect.prop(
  "K3 no answer, or one that was cut, starts nothing, and is not called another image",
  {
    ...inputs,
    how: Schema.Union([
      Schema.Struct({ cut: at }),
      Schema.Struct({ reason: Schema.Literals(["failed", "rules"]) }),
    ]),
  },
  ({ how, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      if ("cut" in how)
        f.answer.text = f.answer.text.slice(0, -1 - (how.cut % f.answer.text.length));
      else
        f.box.inside.look = () =>
          Effect.fail(new Refused({ reason: how.reason, detail: "too long, too slow or closed" }));
      yield* refused(f, "reason" in how && how.reason === "rules" ? UNTESTED : FAILED);
      // The whole answer fits well into what the look asks for, and one without an end does not.
      for (const { bytes, time } of f.answer.limits) {
        expect(bytes).toBeGreaterThan(textOf(right()).length);
        expect(bytes).toBeLessThanOrEqual(100_000);
        expect(inspect(time)).toBe(inspect(f.answer.limits[0]!.time));
        expect(Redacted.isRedacted(time)).toBe(false);
      }
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: runsFor({ fast: 30, full: 300 }) } },
);

// Plants: start in the session's folder; open the session in the session's folder; send what was lent.
it.effect.prop(
  "K6 a chat has one start line and one folder, at the first start and at a reopening",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      for (const { work } of f.jobs) yield* answered(f, yield* f.send(work));
      const [reference] = f.replies.map((r) => r.reference);
      const now = yield* f.life();
      yield* now.moved;
      yield* now.host.reopen(f.origin, reference!);
      yield* answered(f, yield* f.send(f.work, "next" + draw.text));
      expect(f.started).toEqual(
        [f.jobs[0]!, f.jobs[1]!, f.jobs[0]!].map(({ home }) => ({
          name: home.name,
          command: line,
        })),
      );
      const params = { cwd: WORK, mcpServers: [] };
      const opens = f.p.calls.filter((c) => /^session\/(new|resume|load)$/.test(c.method));
      expect(opens).toEqual([
        { method: "session/new", params },
        { method: "session/resume", params: { ...params, sessionId: f.p.remote } },
      ]);
      expect(f.refusals).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "K6 a chat that is lent a server does not start",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* chat(draw, { servers: options(draw.n).servers.slice(0, 1) });
      yield* f.send();
      yield* minute;
      expect(f.started).toEqual([]);
      expect(f.box.calls).toEqual([]);
      expect(f.p.calls).toEqual([]);
      expect(f.replies.filter((r) => r.outcome === "ended")).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plant: check the first start alone.
for (const what of ["another image", "another file"] as const)
  it.effect.prop(
    `P3 a chat that ran once is refused at its reopening too, over ${what}`,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* chat(draw);
        const reference = yield* f.send();
        yield* answered(f, reference);
        // The settings and the image change between two lives of the process.
        if (what === "another image") {
          f.settings.image = newer;
          f.box.rebuild(newer);
        } else f.answer.text = textOf(right().with(0, "d 777 0:0 /etc/claude-code>"));
        const now = yield* f.life();
        yield* now.moved;
        const opened = f.box.count("open");
        const again = yield* Effect.exit(now.host.reopen(f.origin, reference));
        expect(again._tag).toBe("Failure");
        expect(f.refusals).toEqual([ASKER]);
        expect(f.box.count("open") - opened).toBe(what === "another image" ? 0 : 1);
        expect(f.started, "the first start alone").toHaveLength(1);
        // With another image nothing touches the container, so what the last process left in it is as it was.
        if (what === "another file") expect(f.box.running(f.job.home.name)).toBe(false);
        yield* f.send(f.work, "next");
        yield* minute;
        expect(f.started).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plants: send every row to the check; refuse the image for every row.
it.effect.prop(
  "P4 in an image with tools Claude's own command is refused, and a scripted harness starts as before",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const f = yield* chat(draw, { selected: newer });
        f.answer.text = textOf(TOOLS);
        yield* refused(f, ASKER);
      }).pipe(Effect.scoped, Effect.provide(services));
      yield* Effect.gen(function* () {
        const install: Install = (book, host, sessions) =>
          Mac.make(book, host, {
            ...sessions,
            spec: { image: newer },
            harnesses: { ...sessions.harnesses, claude: { chat: true } },
          });
        const f = yield* fixture(draw, undefined, 2, "window", undefined, install);
        f.box.rebuild(newer);
        expect(yield* f.finish()).toMatchObject({ outcome: "ended" });
        expect(f.entered).toEqual([{ folder: f.job.home.folder, name: f.job.home.name }]);
        expect(f.p.calls[1]?.params).toMatchObject({ cwd: f.job.home.folder });
        expect(f.refusals).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(services));
    }),
  runs,
);
