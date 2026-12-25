// The start check of a chat (ticket 4710): Claude Code starts only in the reviewed image, only with that image's own files,
// and only by one line. A computer in memory stands in for the containers, and a scripted peer for the adapter.
// `MacChat.integration.test.ts` has the same check in a real container.
import { readdirSync, readFileSync } from "node:fs";
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { type Guest, Refused, type Spec } from "@kalfa/container";
import { EntryId, Revision, StorageFailed } from "@kalfa/ledger";
import { type Cause, Effect, Fiber, Redacted, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import {
  ASKER,
  LAST,
  listed,
  OPENING,
  REVIEW,
  right,
  SUMS,
  textOf,
  ways,
  WORK,
} from "./Chat.test-support.ts";
import { answered, chat, line, refused, type World } from "./ChatWorld.test-support.ts";
import { scripted } from "./Claude.test-support.ts";
import { image, newer } from "./Containers.test-support.ts";
import { check } from "./internal/chat.ts";
import { fixture, type Install, said } from "./Mac.test-support.ts";
import * as Mac from "./mac.ts";
import { look, minute } from "./MacApart.test-support.ts";
import { mentions, speak } from "./MacMention.test-support.ts";
import { options } from "./Peer.test-support.ts";
import { inputs, services } from "./Program.test-support.ts";
import { reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

const REVIEWED = REVIEW.split("@")[1]!;
const Ways = Object.entries(ways);
const FAILED =
  "The agent did not start: the container tool gave no usable answer. It tries again by itself.";
const UNTESTED =
  "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.";
const at = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }));
const runs = { arbitrary: { runs: 8 } };

/** Each no by an image that the private log was told, whether it came as a failure or as a defect. */
const noes = (errors: readonly Cause.Cause<unknown>[]) =>
  errors.flatMap((cause) =>
    cause.reasons.flatMap((reason) => {
      const said = Object(
        reason._tag === "Fail" ? reason.error : reason._tag === "Die" ? reason.defect : {},
      ) as { readonly _tag?: string; readonly first?: object };
      return said._tag === "NotForChat" || said._tag === "NotStopped" ? [said] : [];
    }),
  );
const told = (errors: readonly Cause.Cause<unknown>[]) => noes(errors).map(({ _tag }) => _tag);
/** How a turn that was cut ends, once somebody saw that nothing works on it. */
const CUT = ["stuck"];
/** The settings name another image from the next life of the process on, and that image is there. */
const select = (f: World, image: string) => {
  f.settings.image = image;
  f.box.rebuild(image);
};

// Plants: take any image that was selected, in either way in; compare the name; look at the pin only after the container ran.
for (const [way, make] of Ways) {
  it.effect.prop(
    `P1 ${way}: an image that is selected and there, but is not the reviewed one, starts no chat, and nothing is made for it`,
    { ...inputs, at, by: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 15 })) },
    (draw) =>
      Effect.gen(function* () {
        // The same name and one digit of the digest, as another build of the same files.
        const start = REVIEW.length - 64 + (draw.at % 64);
        const digit = ((Number.parseInt(REVIEW[start]!, 16) + draw.by) % 16).toString(16);
        const selected = REVIEW.slice(0, start) + digit + REVIEW.slice(start + 1);
        const f = yield* chat(draw, { make, selected });
        const { reference, opens } = yield* refused(f, ASKER);
        expect(opens).toBe(0);
        expect(f.box.calls).toEqual([]);
        expect(f.box.cli.commands, "a home that was never made").toEqual([]);
        expect(inspect(f.errors, { depth: null })).toContain("NotForChat");
        // As the line says: with the right image in the settings of the next life, the same question goes on by itself.
        select(f, REVIEW);
        const now = yield* f.life();
        yield* now.moved;
        yield* answered(f, reference);
        expect(f.started).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    runs,
  );

  it.effect.prop(
    `P2 ${way}: a chat starts and opens again in the reviewed image, and no argument, setting or program beside it changes which one that is`,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        yield* Effect.gen(function* () {
          const f = yield* chat(draw, { make });
          const reference = yield* f.send();
          yield* answered(f, reference);
          const now = yield* f.life();
          yield* now.moved;
          yield* now.host.reopen(f.origin, reference);
          expect(f.started).toHaveLength(2);
          expect(f.refusals).toEqual([]);
        }).pipe(Effect.scoped, Effect.provide(services));
        const other = image.split("@")[1]!;
        const more: Install = (book, host, sessions) =>
          Reflect.apply(make, undefined, [
            book,
            host,
            {
              ...sessions,
              spec: { ...sessions.spec, reviewed: other, pinned: other },
              harnesses: {
                first: { chat: true, image: other, harness: { start: () => Effect.never } },
              },
            },
            other,
            () => Effect.succeed(() => Effect.succeed({ start: Effect.never })),
          ]);
        yield* Effect.gen(function* () {
          yield* refused(yield* chat(draw, { make: more, selected: image }), ASKER);
        }).pipe(Effect.scoped, Effect.provide(services));
      }),
    { arbitrary: { runs: 2 } },
  );
}

// Plants: let the check take another digest; export a call around it, or around the check itself, from an entry; read the value from the environment.
it("P2 nothing in the package makes a check for another image, so no entry can give one", async () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const inside = await import("./internal/chat.ts");
  // The check is a constant that takes the selected image alone. Whoever wants another one has to change this module.
  expect(Object.keys(inside).toSorted()).toEqual(["NotForChat", "WORK", "check"]);
  expect(inside.check).toHaveLength(1);
  const own = new Set<unknown>(Object.values(inside));
  const entries = Object.keys(JSON.parse(read("../package.json")).exports);
  for (const entry of entries.filter((one) => !one.endsWith(".json"))) {
    const all: object = await import(entry.replace(/^\./, "@kalfa/agents"));
    for (const [name, value] of Object.entries(all))
      expect(own.has(value), `${entry} exports ${name}`).toBe(false);
  }
  // Nothing else reaches the module, so no entry can give a call around the check either. A law is no entry.
  const users = readdirSync(new URL(".", import.meta.url), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .filter((file) => /["/]chat\.ts"/.test(read("./" + file)));
  expect(users.toSorted()).toEqual(["mac/guard.ts", "mac/homes.ts"]);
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
  // Whoever puts the check to use reads no file and no setting for it either.
  expect(read("./mac/guard.ts")).not.toMatch(
    /"node:|process\.env|globalThis|import\(|FileSystem|Config/,
  );
  // The one place that says it in words, for the person who selects it.
  expect(read("../claude/chat/README.md").match(/sha256:[0-9a-f]{64}/g)).toEqual([REVIEWED]);
});

// Plant: change one setting in `claude/chat/`, or one checksum in the check.
it.effect("K4 the check knows the files as this repo has them, on both processors", () =>
  Effect.gen(function* () {
    for (const machine of ["arm64", "x64"] as const) {
      const look = yield* check(REVIEW);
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
        mode: [/\d{3}/, "700"],
        open: [/\d{3}/, "757"],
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
  { arbitrary: { runs: 40 } },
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
  { arbitrary: { runs: 30 } },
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

// Plants: check the first start alone; refuse without a stop; stop by the project's label, so all of its homes; open to stop.
for (const [way, make] of Ways)
  for (const what of ["another image", "another file"] as const)
    it.effect.prop(
      `P3 ${way}: a chat that ran once is refused at its reopening too, over ${what}`,
      inputs,
      (draw) =>
        Effect.gen(function* () {
          const f = yield* chat(draw, { make });
          const reference = yield* f.send();
          yield* answered(f, reference);
          // Another job of the same project, whose container has to go on.
          const other = f.jobs[1]!;
          yield* answered(f, yield* f.send(other.work));
          const { name } = f.job.home;
          // The last process left both running. The settings and the image change before the next one.
          expect([name, other.home.name].map(f.box.running)).toEqual([true, true]);
          if (what === "another image") {
            select(f, newer);
          } else f.answer.text = textOf(right().with(0, "d 777 0:0 /etc/claude-code>"));
          const now = yield* f.life();
          yield* now.moved;
          const before = f.box.calls.length;
          const again = yield* Effect.exit(now.host.reopen(f.origin, reference));
          expect(again._tag).toBe("Failure");
          expect(f.refusals).toEqual([ASKER]);
          expect(told(f.errors)).toEqual(["NotForChat"]);
          const calls = f.box.calls.slice(before).map(({ what, name }) => ({ what, name }));
          expect(calls).toEqual(
            (what === "another image"
              ? (["stop"] as const)
              : (["open", "read", "stop"] as const)
            ).map((what) => ({ what, name })),
          );
          const { list, stop } = OWN(name);
          expect(f.box.cli.commands).toEqual(what === "another image" ? [list, stop, list] : []);
          expect(f.started, "the two first starts alone").toHaveLength(2);
          expect([name, other.home.name].map(f.box.running)).toEqual([false, true]);
          expect(f.box.files(name)?.size, "its files stay").toBeGreaterThan(0);
          yield* f.send(f.work, "next");
          yield* minute;
          expect(f.started).toHaveLength(2);
        }).pipe(Effect.provide(services)),
      runs,
    );

const OWN = (name: string) => ({
  list: ["list", "--all", "--format", "json"],
  stop: ["stop", name],
});
/** What can keep the stop from being seen to work, in a home whose container has this name and these labels. */
const TROUBLE = {
  "the service is down": (cli) => {
    cli.up = false;
  },
  "there is no tool": (cli) => {
    cli.fault = () => "cannot start";
  },
  "the list fails": (cli) => {
    cli.fault = ([first]) => (first === "list" ? { code: 1, out: "[]" } : undefined);
  },
  "the list has another shape": (cli) => {
    cli.fault = ([first]) => (first === "list" ? { code: 0, out: '[{"id":1}]' } : undefined);
  },
  "the list is longer than we read": (cli) => {
    const out = "[" + " ".repeat(4 * 1024 * 1024) + "]";
    cli.fault = ([first]) => (first === "list" ? { code: 0, out } : undefined);
  },
  "the list hangs": (cli) => {
    cli.fault = ([first]) => (first === "list" ? "hang" : undefined);
  },
  "the stop fails": (cli) => {
    cli.fault = ([first]) => (first === "stop" ? { code: 1 } : undefined);
  },
  "the stop hangs": (cli) => {
    cli.fault = ([first]) => (first === "stop" ? "hang" : undefined);
  },
  "the stop holds against the first signal": (cli) => {
    cli.fault = ([first]) => (first === "stop" ? "holds" : undefined);
  },
  "the second list fails": (cli) => {
    let asked = false;
    cli.fault = ([first]) => {
      if (first !== "stop") return asked ? { code: 1, out: "[]" } : undefined;
      asked = true;
      return { code: 0 };
    };
  },
  /** No command takes long enough to be a hang, and all of them together do. */
  "every command is slow": (cli) => {
    cli.slow = "12 seconds";
    cli.fault = ([first]) => (first === "stop" ? { code: 0 } : undefined);
  },
  "the tool says it stopped, and it runs on": (cli) => {
    cli.fault = ([first]) => (first === "stop" ? { code: 0 } : undefined);
  },
  "its state is one that is neither running nor stopped": (cli, { name, labels }) => {
    const one = { id: name, configuration: { labels }, status: { state: "stopping" } };
    cli.fault = ([first]) => ({ code: 0, out: first === "list" ? JSON.stringify([one]) : "" });
  },
  "its name is somebody else's": (cli) => {
    cli.labels = { "kalfa.session": "another", "kalfa.project": "another" };
  },
  "its name is another session's": (cli, { labels }) => {
    cli.labels = { ...labels, "kalfa.session": "another" };
  },
  "its name is another project's": (cli, { labels }) => {
    cli.labels = { ...labels, "kalfa.project": "another" };
  },
} as const satisfies Record<
  string,
  (cli: World["box"]["cli"], own: { name: string; labels: Spec["labels"] }) => void
>;

// Plants: take a stop that was not seen for one that worked; start the service; ask the container package, which starts it; no limit
// of time, or one for each command; no limit of length; no look at one of the labels; take only `running` for a program that runs.
it.effect.prop(
  "P3 a stop that nobody saw work is a refusal that says so, in bounded time: nothing starts, no service either, and it is tried again",
  { ...inputs, what: Schema.Literals(Object.keys(TROUBLE) as (keyof typeof TROUBLE)[]) },
  ({ what, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      const reference = yield* f.send();
      yield* answered(f, reference);
      const { name } = f.job.home;
      const { cli } = f.box;
      select(f, newer);
      TROUBLE[what](cli, f.box.specOf(name)!);
      const now = yield* f.life();
      yield* now.moved;
      const calls = f.box.calls.length;
      const again = Effect.exit(now.host.reopen(f.origin, reference));
      const first = yield* Effect.forkChild(again);
      yield* rest;
      // Thirty for the three commands, and two more where one has to be killed.
      const within = what.includes("signal") ? "33 seconds" : "31 seconds";
      yield* TestClock.adjust(within);
      yield* rest;
      expect(first.pollUnsafe(), "within " + within).toBeDefined();
      expect((yield* Fiber.join(first))._tag).toBe("Failure");
      expect(f.refusals).toEqual([ASKER]);
      const errors = () => inspect(f.errors, { depth: null });
      expect(told(f.errors)).toEqual(["NotStopped"]);
      expect(errors(), "nothing that the tool printed").not.toContain("kalfa.session");
      expect(f.box.running(name)).toBe(true);
      const { list, stop } = OWN(name);
      // What is not ours is not touched, and nothing follows a list that said nothing.
      const allowed =
        what.startsWith("its name") || what.startsWith("the list") ? [list] : [list, stop];
      for (const command of cli.commands) expect(allowed).toContainEqual(command);
      expect(cli.commands.length).toBeGreaterThan(0);
      expect(cli.up).toBe(what !== "the service is down");
      expect(f.box.calls, "the container package is not asked").toHaveLength(calls);
      // Within the minute it fails the same way, and the tool is left alone. After it the stop is tried again.
      const asked = cli.commands.length;
      f.errors.length = 0;
      Object.assign(cli, { up: true, fault: undefined, labels: undefined, slow: undefined });
      expect((yield* again)._tag).toBe("Failure");
      expect(cli.commands).toHaveLength(asked);
      expect(errors()).toContain("NotStopped");
      yield* minute;
      f.errors.length = 0;
      expect((yield* again)._tag).toBe("Failure");
      expect(errors()).toContain("NotForChat");
      expect(f.box.running(name)).toBe(false);
      expect(f.started).toHaveLength(1);
      expect(f.box.count("open")).toBe(1);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 80 } },
);

// Plants: leave the line to a try that is quiet; say the milder no for a question that waited.
it.effect.prop(
  "P3 a mention that waited says its no by the image too: which image, or that nobody saw the older program stop",
  { ...inputs, late: Schema.Boolean, down: Schema.Boolean, absent: Schema.Boolean },
  ({ late, down, absent, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      // As the installed agents process does: it lends no server, and a chat that is lent one does not start.
      const bare = { transport: () => Effect.succeed([]) };
      const one = yield* f.life(undefined, bare);
      f.harness.prompt = (wire) => speak(wire, "I heard you");
      yield* f.mention("one");
      yield* minute;
      one.end();
      const { name } = f.job.home;
      expect(f.box.running(name)).toBe(true);
      // The next process runs a chat: over an image that nobody reviewed, or over the reviewed one that is not there.
      f.parts.chat = true;
      if (absent) f.parts.image = REVIEW;
      f.box.cli.up = !down;
      f.door.up = !late;
      f.errors.length = 0;
      const two = yield* f.life(undefined, bare);
      yield* two.host.takeUp;
      yield* rest;
      const post = yield* f.mention("two");
      yield* minute;
      if (late) {
        expect(told(f.errors), "nobody has looked yet").toEqual([]);
        f.door.up = true;
        yield* minute;
      }
      yield* minute;
      // An image that is not there, with its program seen to stop, is said as before, and by another line.
      expect([...new Set(told(f.errors))]).toEqual(
        down ? ["NotStopped"] : absent ? [] : ["NotForChat"],
      );
      expect(f.box.running(name)).toBe(down);
      expect(f.answers(post)).toEqual([]);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 24 } },
);

// Plants: stop for the pin alone; stop for `image` and not for `lost`; the unseen stop takes the place of the first reason.
it.effect.prop(
  "P3 a chat that the container package refuses before its own stop, for its image or its files, stops the older program too",
  {
    ...inputs,
    how: Schema.Literals(["absent", "another", "lost", "there"]),
    down: Schema.Boolean,
  },
  ({ how, down, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      const reference = yield* f.send();
      yield* answered(f, reference);
      const other = f.jobs[1]!;
      yield* answered(f, yield* f.send(other.work));
      const { name } = f.job.home;
      if (how === "absent") f.box.rebuild(newer);
      if (how === "lost") f.box.lose(name);
      if (how === "another")
        f.parts.at = (moment) =>
          moment === "before open"
            ? Effect.fail(new Refused({ reason: "image", detail: "it got another image" }))
            : Effect.void;
      f.box.cli.up = !down;
      const now = yield* f.life();
      yield* now.moved;
      f.errors.length = 0;
      const again = Effect.exit(now.host.reopen(f.origin, reference));
      if (how === "there") {
        expect((yield* again)._tag).toBe("Success");
        expect([f.refusals, f.box.cli.commands]).toEqual([[], []]);
        expect(f.started).toHaveLength(3);
        return;
      }
      const why = how === "lost" ? "lost" : "image";
      expect((yield* again)._tag).toBe("Failure");
      expect(f.refusals).toEqual([Mac.words[why]]);
      expect(told(f.errors)).toEqual(down ? ["NotStopped"] : []);
      if (down)
        expect(noes(f.errors)[0]!.first).toMatchObject({ _tag: "ContainerRefused", reason: why });
      const { list, stop } = OWN(name);
      expect(f.box.cli.commands).toEqual(down ? [list] : [list, stop, list]);
      expect(f.box.cli.up).toBe(!down);
      expect([name, other.home.name].map(f.box.running)).toEqual([down, true]);
      expect(f.started).toHaveLength(2);
      // With the service back, the next try stops it.
      f.box.cli.up = true;
      yield* minute;
      expect((yield* again)._tag).toBe("Failure");
      expect([name, other.home.name].map(f.box.running)).toEqual([false, true]);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 32 } },
);

// Plant: end the job without the stop.
it.effect.prop(
  "P3 an end of the job that is refused first stops the older program itself, and a start within the minute asks the tool nothing more",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      const reference = yield* f.send();
      yield* answered(f, reference);
      const { name } = f.job.home;
      f.box.rebuild(newer);
      const now = yield* f.life();
      yield* now.moved;
      expect(yield* now.host.finish(f.origin)).toEqual({ _tag: "kept", why: "image" });
      const { list, stop } = OWN(name);
      expect(f.box.cli.commands).toEqual([list, stop, list]);
      expect(f.box.running(name)).toBe(false);
      const again = Effect.exit(now.host.reopen(f.origin, reference));
      expect((yield* again)._tag).toBe("Failure");
      expect(f.refusals).toEqual([Mac.words.image]);
      // Within the minute the tool is left alone.
      expect((yield* again)._tag).toBe("Failure");
      expect(f.box.cli.commands).toHaveLength(3);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plant: stop in a home that no container was ever opened in.
it.effect.prop(
  "P3 a chat whose home was never opened asks the tool nothing, also where nobody could answer",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      f.box.rebuild(newer);
      f.box.cli.up = false;
      yield* refused(f, Mac.words.image);
      expect([f.box.cli.commands, told(f.errors)]).toEqual([[], []]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plant: stop by the name alone where the files are gone.
it.effect.prop(
  "P3 a chat whose files are gone leaves a container with a wrong label alone",
  { ...inputs, label: Schema.Literals(["kalfa.session", "kalfa.project"]) },
  ({ label, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      const reference = yield* f.send();
      yield* answered(f, reference);
      const { name } = f.job.home;
      f.box.lose(name);
      f.box.cli.labels = { ...f.box.specOf(name)!.labels, [label]: "another" };
      const now = yield* f.life();
      yield* now.moved;
      f.errors.length = 0;
      expect((yield* Effect.exit(now.host.reopen(f.origin, reference)))._tag).toBe("Failure");
      expect(f.refusals).toEqual([Mac.words.lost]);
      expect(f.box.cli.commands).toEqual([OWN(name).list]);
      expect(f.box.running(name)).toBe(true);
      expect(told(f.errors)).toEqual(["NotStopped"]);
    }).pipe(Effect.provide(services)),
  runs,
);

/** A chat with one turn. Where it stays open, its answer never comes before the process ends. */
const cut = Effect.fnUntraced(function* (
  draw: Parameters<typeof chat>[0],
  turn: "open" | "answered" = "open",
) {
  const f = yield* chat(draw);
  if (turn === "open") f.answers.prompt = () => {};
  const reference = yield* f.send();
  if (turn === "open") yield* reach("the prompt on the wire", () => f.job.wires.length > 0);
  else yield* answered(f, reference);
  return { ...f, reference };
});

// Plants: stop without the home's lock, before a no or at a look.
it.effect.prop(
  "P3 while a stop goes on, before a no or at a look, nothing else works in this home: a read waits for it",
  { ...inputs, by: Schema.Literals(["a reopening", "a look"]) },
  ({ by, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* cut(draw, by === "a look" ? "open" : "answered");
      const { name } = f.job.home;
      select(f, newer);
      f.box.cli.slow = "5 seconds";
      const now = yield* f.life();
      if (by === "a reopening") {
        yield* now.moved;
        yield* Effect.forkChild(Effect.exit(now.host.reopen(f.origin, f.reference)));
      }
      yield* reach("the first list of a stop", () => f.box.cli.commands.length > 0);
      const home = yield* now.host.home(f.origin);
      const read = yield* Effect.forkChild(Effect.exit(said(home, "names")));
      yield* rest;
      yield* TestClock.adjust("2 seconds");
      yield* rest;
      const { list, stop } = OWN(name);
      expect(f.box.cli.commands).toEqual([list]);
      expect(read.pollUnsafe(), "the read waits for the stop").toBeUndefined();
      yield* minute;
      expect((yield* Fiber.join(read))._tag).toBe("Failure");
      expect(f.box.cli.commands.slice(0, 3)).toEqual([list, stop, list]);
      expect(f.box.running(name)).toBe(false);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: open for the look in any image; take a name that is not listed for a stop; leave the unseen stop unsaid; try it at every look.
it.effect.prop(
  "P5 a look at a cut answer makes, starts and runs nothing in an image that is not accepted: the private stop is all it does",
  { ...inputs, down: Schema.Boolean, listed: Schema.Boolean },
  ({ down, listed, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* cut(draw);
      const { name } = f.job.home;
      select(f, newer);
      if (!listed) f.box.clear(name);
      f.box.cli.up = !down;
      const before = f.box.calls.length;
      const ran = () => f.box.calls.slice(before).filter(({ what }) => what !== "stop");
      f.errors.length = 0;
      // The look comes by itself. Nobody has asked this process for anything yet.
      const now = yield* f.life();
      yield* look;
      yield* look;
      const { list, stop } = OWN(name);
      expect(f.box.cli.commands).toEqual(down || !listed ? [list] : [list, stop, list]);
      expect(ran()).toEqual([]);
      expect(f.box.cli.up).toBe(!down);
      const seen = !down && listed;
      expect(f.box.running(name)).toBe(down && listed);
      expect([...new Set(told(f.errors))]).toEqual(seen ? [] : ["NotStopped"]);
      if (!seen) {
        // At each look, and not at the first failure alone: what goes on is still there to be read.
        f.errors.length = 0;
        yield* minute;
        yield* minute;
        expect(told(f.errors), "said again while it goes on").toContain("NotStopped");
      }
      yield* now.moved;
      yield* minute;
      // Seen stopped is the proof that the turn is over. Without it the turn stays open.
      expect(f.outcomes(f.reference)).toEqual(seen ? CUT : []);
      expect(ran()).toEqual([]);
      if (!listed) return;
      f.box.cli.up = true;
      yield* minute;
      yield* minute;
      expect(f.box.running(name)).toBe(false);
      expect(f.outcomes(f.reference)).toEqual(CUT);
      expect(ran()).toEqual([]);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 16 } },
);

// Plant: keep the look closed in an accepted image too.
it.effect.prop(
  "P5 a look at a cut answer opens a chat's home in the accepted image, as before",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* cut(draw);
      const opens = f.box.count("open");
      const now = yield* f.life();
      yield* look;
      yield* look;
      expect(f.box.count("open")).toBe(opens + 1);
      expect(f.box.cli.commands).toEqual([]);
      yield* now.moved;
      yield* minute;
      expect(f.outcomes(f.reference)).toEqual(CUT);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: read it, or judge it at the end of the job, in any image; take a name that is no row for a script.
it.effect.prop(
  "P5 a chat's home is not read and not judged in an image that is not accepted, also under a name that is no row now",
  { ...inputs, row: Schema.Literals(["first", "second"]) },
  ({ row, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      yield* answered(f, yield* f.send());
      f.parts.unpublished = () => Effect.die("nobody may look at this home");
      select(f, newer);
      f.settings.row = row;
      const before = f.box.calls.length;
      const now = yield* f.life();
      yield* now.moved;
      const home = yield* now.host.home(f.origin);
      expect((yield* Effect.exit(said(home, "names")))._tag).toBe("Failure");
      expect(yield* now.host.finish(f.origin)).toEqual({ _tag: "kept", why: "unread" });
      // The private stop is all that reaches the container.
      expect(f.box.calls.slice(before).filter(({ what }) => what !== "stop")).toEqual([]);
      expect(f.box.files(f.job.home.name)?.size).toBeGreaterThan(0);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: leave the look without its stop where the image or the files are gone; stop only for the image; leave the turn open
// though the stop was seen.
it.effect.prop(
  "P5 a cut answer whose image or files are gone: the look stops the older program, and the mention behind it gets its line",
  { ...inputs, how: Schema.Literals(["absent", "lost"]), down: Schema.Boolean },
  ({ how, down, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* mentions(draw);
      const bare = { transport: () => Effect.succeed([]) };
      // A chat in the reviewed image, from the first process on.
      f.at.text = OPENING;
      f.parts.chat = true;
      f.parts.image = REVIEW;
      f.box.rebuild(REVIEW);
      f.box.inside.look = () => Effect.succeed(textOf(right()));
      const peer = scripted(undefined, () => f.job.p.row);
      f.box.inside.spawn = () => (command) => peer.spawner.spawn(command);
      const one = yield* f.life(undefined, bare);
      // Its answer never comes before the process ends.
      f.harness.prompt = () => {};
      const first = yield* f.mention("one");
      yield* reach("the prompt on the wire", () => f.texts().length > 0);
      one.end();
      const { name } = f.job.home;
      expect(f.box.running(name)).toBe(true);
      if (how === "absent") f.box.rebuild(newer);
      else f.box.lose(name);
      f.box.cli.up = !down;
      f.errors.length = 0;
      const two = yield* f.life(undefined, bare);
      yield* two.host.takeUp;
      yield* look;
      const post = yield* f.mention("two");
      yield* minute;
      yield* minute;
      const why = how === "lost" ? "lost" : "image";
      const { list, stop } = OWN(name);
      expect(f.box.cli.commands.slice(0, 3)).toEqual(
        down ? [list, list, list] : [list, stop, list],
      );
      expect(f.box.running(name)).toBe(down);
      expect(f.box.cli.up).toBe(!down);
      expect(f.answers(post)).toEqual([]);
      /** What the person of the second mention was sent. */
      const theirs = () => f.door.told.filter(({ reference }) => reference === f.turnOf(post));
      // Seen stopped is the proof that the cut turn is over, and the mention behind it is asked for. Without it the turn
      // stays open, and nothing is asked for behind it.
      expect(f.answers(first)).toEqual(down ? [] : CUT);
      expect(theirs().map(({ why }) => why)).toEqual(down ? [] : [Mac.words[why]]);
      if (down) {
        f.errors.length = 0;
        yield* minute;
        yield* minute;
        expect(noes(f.errors)[0], "said again while it goes on").toMatchObject({
          _tag: "NotStopped",
          first: { _tag: "ContainerRefused", reason: why },
        });
        f.box.cli.up = true;
        yield* minute;
        yield* minute;
        expect(f.box.running(name)).toBe(false);
        expect(f.answers(first)).toEqual(CUT);
        expect(theirs().map(({ why }) => why)).toEqual([Mac.words[why]]);
      }
      expect(f.box.cli.commands.some(([first]) => first === "stop")).toBe(true);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 16 } },
);

// Plant: after a refused open, take a container that is not listed for a stopped one.
for (const how of ["absent", "lost"] as const)
  it.effect.prop(
    `P5 an open refused for a ${how === "lost" ? "lost volume" : "missing image"}: a container that is not listed never counts as stopped`,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* cut(draw);
        const { name } = f.job.home;
        if (how === "lost") f.box.clear(name);
        else {
          f.box.rebuild(newer);
          f.box.drop(name);
        }
        f.errors.length = 0;
        const now = yield* f.life();
        yield* look;
        yield* look;
        yield* now.moved;
        yield* minute;
        yield* minute;
        expect(f.outcomes(f.reference)).toEqual([]);
        expect(noes(f.errors)[0]).toMatchObject({
          _tag: "NotStopped",
          unlisted: true,
          first: { reason: how === "lost" ? "lost" : "image" },
        });
        for (const command of f.box.cli.commands) expect(command).toEqual(OWN(name).list);
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plant: end the cut turn at a refusal for any reason.
for (const reason of ["rules", "failed", "foreign", "service"] as const)
  it.effect.prop(
    `P5 an open refused as ${reason} does not end the cut turn, and no private stop is tried`,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* cut(draw);
        f.parts.at = (moment) =>
          moment === "before open"
            ? Effect.fail(new Refused({ reason, detail: "not this time" }))
            : Effect.void;
        const now = yield* f.life();
        yield* look;
        yield* look;
        yield* now.moved;
        yield* minute;
        yield* minute;
        expect(f.outcomes(f.reference)).toEqual([]);
        expect(f.box.cli.commands).toEqual([]);
        expect(f.box.running(f.job.home.name)).toBe(true);
        // Once an open passes, the turn is over.
        f.parts.at = () => Effect.void;
        yield* minute;
        yield* minute;
        expect(f.outcomes(f.reference)).toEqual(CUT);
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plant: let one stop result stand for every home.
it.effect.prop(
  "P3 two chats inside one minute: a stop that was seen for one never counts for the other",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      const other = f.jobs[1]!;
      const one = yield* f.send();
      yield* answered(f, one);
      const two = yield* f.send(other.work);
      yield* answered(f, two);
      select(f, newer);
      f.box.cli.fault = ([first, name]) =>
        first === "stop" && name === other.home.name ? { code: 1 } : undefined;
      const now = yield* f.life();
      yield* now.moved;
      f.errors.length = 0;
      expect((yield* Effect.exit(now.host.reopen(f.origin, one)))._tag).toBe("Failure");
      expect(told(f.errors)).toEqual(["NotForChat"]);
      f.errors.length = 0;
      const theirs = { ...f.origin, work: other.work };
      expect((yield* Effect.exit(now.host.reopen(theirs, two)))._tag).toBe("Failure");
      expect(told(f.errors)).toEqual(["NotStopped"]);
      expect([f.job.home.name, other.home.name].map(f.box.running)).toEqual([false, true]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: say of a container that is not listed what is said of one that would not stop; say that it may still run because
// the service does not run.
it.effect.prop(
  "P5 a look that lists no container of the home says so, and the wait ends by either way that the line names",
  {
    ...inputs,
    way: Schema.Literals(["the reviewed image again", "the container is listed again"]),
  },
  ({ way, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* cut(draw);
      const { name } = f.job.home;
      select(f, newer);
      // Another data folder lists nothing of ours. A container that was deleted is not listed either.
      if (way === "the reviewed image again") f.box.drop(name);
      else f.box.cli.fault = () => ({ code: 0, out: "[]" });
      f.errors.length = 0;
      let now = yield* f.life();
      yield* look;
      yield* look;
      expect(noes(f.errors)[0]).toMatchObject({ _tag: "NotStopped", unlisted: true });
      expect(f.outcomes(f.reference)).toEqual([]);
      if (way === "the reviewed image again") {
        f.settings.image = REVIEW;
        f.box.rebuild(REVIEW);
        now = yield* f.life();
      } else f.box.cli.fault = undefined;
      yield* minute;
      yield* now.moved;
      yield* minute;
      yield* minute;
      expect(f.outcomes(f.reference)).toEqual(CUT);
      expect(f.box.running(name)).toBe(false);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: end a job without the stop; stop only where the image is another one; leave the unseen stop of it unsaid.
it.effect.prop(
  "P5 an end of the job that keeps a chat's home for its image or its files stops the older program, and says where nobody sees that",
  { ...inputs, how: Schema.Literals(["another", "absent", "lost"]), down: Schema.Boolean },
  ({ how, down, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      yield* answered(f, yield* f.send());
      const { name } = f.job.home;
      if (how === "another") select(f, newer);
      if (how === "absent") f.box.rebuild(newer);
      if (how === "lost") f.box.lose(name);
      f.box.cli.up = !down;
      const now = yield* f.life();
      yield* now.moved;
      f.errors.length = 0;
      const why = how === "another" ? "unread" : how === "lost" ? "lost" : "image";
      expect(yield* now.host.finish(f.origin)).toEqual({ _tag: "kept", why });
      const { list, stop } = OWN(name);
      expect(f.box.cli.commands).toEqual(down ? [list] : [list, stop, list]);
      expect(f.box.running(name)).toBe(down);
      expect(f.box.cli.up).toBe(!down);
      expect(told(f.errors)).toEqual(down ? ["NotStopped"] : []);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 16 } },
);

/** The saved row that says a home held a chat. */
const MARK = "agents/homes/chat";
/** The private book, whose mark is not kept, or is kept and its answer is lost. */
const unkept = (book: World["local"], lost: boolean): World["local"] => ({
  ...book,
  append: (name, ...row) => {
    const no = Effect.fail(new StorageFailed({ cause: Redacted.make("the disk") }));
    if (name !== MARK) return book.append(name, ...row);
    return lost ? Effect.andThen(book.append(name, ...row), no) : no;
  },
});
/** The private book as a version before the mark wrote it. That row goes where nobody looks. */
const unmarked = (book: World["local"]): World["local"] => ({
  ...book,
  append: (name, ...row) => book.append(name === MARK ? "nowhere" : name, ...row),
});
/** All that reached the container of a home since, but for a stop. */
const touched = (f: World, before: number) =>
  f.box.calls.slice(before).filter(({ what }) => what !== "stop");

// Plants: save the mark after the home is made; open though the save failed.
it.effect.prop(
  "P6 a chat makes and opens nothing before its home is marked, and a save that is not confirmed opens nothing",
  { ...inputs, lost: Schema.Boolean },
  ({ lost, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      /** Whether the home was marked as each container was about to be made. */
      const marked: boolean[] = [];
      f.parts.at = (moment) =>
        moment === "before make"
          ? Effect.map(
              Effect.orDie(Stream.runCollect(f.local.read(MARK, Revision.make(0)))),
              (rows) => void marked.push(rows.length > 0),
            )
          : Effect.void;
      const bad = yield* f.life(undefined, {}, unkept(f.local, lost));
      yield* bad.moved;
      const reference = yield* f.send();
      yield* reach("a failure in the private log", () => f.errors.length > 0);
      yield* look;
      // A save that was kept, with its answer lost, is read back by the next try, and that one may open.
      if (!lost) {
        expect(f.box.calls).toEqual([]);
        expect([f.fills, f.started, f.outcomes(reference)]).toEqual([[], [], []]);
      }
      expect(marked).not.toContain(false);
      // With a book that keeps it, the same request goes on.
      const good = yield* f.life();
      yield* good.moved;
      yield* answered(f, reference);
      expect(marked).toEqual([true]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: save the mark after the home is made; take the mark from the row of today.
it.effect.prop(
  "P6 a process that dies between the mark and the first open leaves a chat's home: no script starts there",
  { ...inputs, another: Schema.Boolean },
  ({ another, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      const first = yield* f.life("after chat");
      yield* first.moved;
      yield* f.send();
      yield* reach("the end of the process", first.gone);
      expect(f.box.calls).toEqual([]);
      f.settings.script = true;
      if (another) select(f, newer);
      f.errors.length = 0;
      const now = yield* f.life();
      yield* now.moved;
      yield* reach("a refusal", () => f.refusals.length > 0);
      yield* minute;
      expect(f.refusals).toEqual([Mac.words.taken]);
      expect([f.box.calls, f.entered, f.fills]).toEqual([[], [], []]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: read the row of today in place of the mark; refuse the script only where the image is another one; let the mark end with
// a restart; take a name that is no row for a script though the home is marked.
for (const row of ["a script", "a script of another name", "claude of another name"] as const)
  for (const another of [false, true])
    it.effect.prop(
      `P6 a home that a chat opened stays one under ${row}, over ${another ? "another" : "the reviewed"} image: no other program starts there, and no other image opens it`,
      { ...inputs, cut: Schema.Boolean },
      ({ cut: open, ...draw }) =>
        Effect.gen(function* () {
          const f = yield* cut(draw, open ? "open" : "answered");
          f.settings.script = row !== "claude of another name";
          if (row !== "a script") f.settings.row = "second";
          if (another) select(f, newer);
          // Two restarts: the mark is not a thing of one process.
          (yield* f.life()).end();
          const before = f.box.calls.length;
          const now = yield* f.life();
          yield* look;
          yield* look;
          yield* now.moved;
          yield* minute;
          if (open) expect(f.outcomes(f.reference)).toEqual(CUT);
          if (another) expect(touched(f, before)).toEqual([]);
          const home = yield* now.host.home(f.origin);
          expect((yield* Effect.exit(said(home, "names")))._tag).toBe(
            another ? "Failure" : "Success",
          );
          // Long after the turn, so that an end of the job does not wait for a late cost.
          yield* minute;
          yield* minute;
          f.refusals.length = 0;
          expect((yield* Effect.exit(now.host.reopen(f.origin, f.reference)))._tag).toBe("Failure");
          // A name that is no row now is refused as before, for who may.
          expect(f.refusals).toEqual([row === "a script" ? Mac.words.taken : "access"]);
          expect(f.entered).toEqual([]);
          expect(yield* now.host.finish(f.origin)).toEqual(
            another ? { _tag: "kept", why: "unread" } : { _tag: "removed" },
          );
          if (another) expect(touched(f, before)).toEqual([]);
        }).pipe(Effect.provide(services)),
      runs,
    );

// Plants: keep the rule for a name that is no row; mark a script's home.
it.effect.prop(
  "P4 a renamed scripted row stays a script's: the cut turn ends, the job ends, and nothing is said of Claude",
  { ...inputs, trouble: Schema.Literals(["none", "the container was deleted", "no service"]) },
  ({ trouble, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw, { script: true });
      f.answers.prompt = () => {};
      const reference = yield* f.send();
      yield* reach("the prompt on the wire", () => f.job.wires.length > 0);
      f.settings.row = "second";
      select(f, newer);
      const { name } = f.job.home;
      if (trouble === "the container was deleted") f.box.drop(name);
      f.box.cli.up = trouble !== "no service";
      f.errors.length = 0;
      const now = yield* f.life();
      yield* look;
      yield* look;
      yield* now.moved;
      yield* minute;
      expect(f.outcomes(reference)).toEqual(CUT);
      const home = yield* now.host.home(f.origin);
      expect(yield* said(home, "names")).toContain("first");
      expect(yield* now.host.finish(f.origin)).toEqual({ _tag: "removed" });
      expect([f.box.cli.commands, told(f.errors)]).toEqual([[], []]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: mark a home that no chat was let into; take a chat row without the mark for a script; do not mark at a chat's start.
it.effect.prop(
  "P6 a script's home whose row becomes Claude's: closed in another image, and a chat's from its first chat start on",
  { ...inputs, another: Schema.Boolean },
  ({ another, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw, { script: true });
      const reference = yield* f.send();
      yield* answered(f, reference);
      f.settings.script = false;
      if (another) select(f, newer);
      const turned = yield* f.life();
      yield* turned.moved;
      const before = f.box.calls.length;
      const again = yield* Effect.exit(turned.host.reopen(f.origin, reference));
      expect(again._tag).toBe(another ? "Failure" : "Success");
      if (another) expect(touched(f, before)).toEqual([]);
      f.settings.script = true;
      f.refusals.length = 0;
      const entered = f.entered.length;
      const back = yield* f.life();
      yield* back.moved;
      expect((yield* Effect.exit(back.host.reopen(f.origin, reference)))._tag).toBe(
        another ? "Success" : "Failure",
      );
      expect(f.refusals).toEqual(another ? [] : [Mac.words.taken]);
      expect(f.entered).toHaveLength(entered + (another ? 1 : 0));
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: take a chat row without the mark for a script's; do not mark at a chat's start; mark at a look, a read or an end.
for (const by of ["a reopening", "a look", "a read", "an end of the job"] as const)
  it.effect.prop(
    `P6 a chat's home from before the mark is closed in another image, and ${by} in the reviewed one marks ${by === "a reopening" ? "it" : "nothing"}`,
    { ...inputs, renamed: Schema.Boolean },
    ({ renamed, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* chat(draw);
        const old = yield* f.life(undefined, {}, unmarked(f.local));
        yield* old.moved;
        if (by === "a look") f.answers.prompt = () => {};
        const reference = yield* f.send();
        if (by === "a look") yield* reach("the prompt on the wire", () => f.job.wires.length > 0);
        else yield* answered(f, reference);
        const open = Effect.fnUntraced(function* (life: Effect.Success<ReturnType<World["life"]>>) {
          if (by === "a look") return yield* Effect.andThen(look, look);
          if (by === "a reopening")
            return void (yield* Effect.exit(life.host.reopen(f.origin, reference)));
          if (by === "a read")
            return void (yield* Effect.exit(said(yield* life.host.home(f.origin), "names")));
          f.parts.unpublished = () => Effect.succeed("changes");
          yield* life.host.finish(f.origin);
        });
        select(f, newer);
        // A look whose stop nobody sees leaves the turn open, so there is a look again in the reviewed image.
        f.box.cli.up = by !== "a look";
        const shut = yield* f.life();
        yield* shut.moved;
        let before = f.box.calls.length;
        yield* open(shut);
        expect(touched(f, before), "closed, though no mark says so").toEqual([]);
        // The reviewed image opens it. Only a chat that starts in it marks it.
        f.box.cli.up = true;
        select(f, REVIEW);
        const reviewed = yield* f.life();
        yield* reviewed.moved;
        yield* minute;
        yield* open(reviewed);
        yield* reviewed.moved;
        // The row becomes a script's, under the same name or another one, over another image.
        f.settings.script = true;
        if (renamed) f.settings.row = "second";
        select(f, newer);
        const later = yield* f.life();
        yield* later.moved;
        before = f.box.calls.length;
        const marked = by === "a reopening";
        expect((yield* Effect.exit(said(yield* later.host.home(f.origin), "names")))._tag).toBe(
          marked ? "Failure" : "Success",
        );
        if (marked) expect(touched(f, before)).toEqual([]);
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plants: mark at a look, at a read, at an end of the job.
for (const by of ["a look", "a read", "an end of the job"] as const)
  it.effect.prop(
    `P6 a script's row has Claude's command for one start, with only ${by}: the script works in its home as before`,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* chat(draw, { script: true });
        if (by === "a look") f.answers.prompt = () => {};
        const reference = yield* f.send();
        if (by === "a look") yield* reach("the prompt on the wire", () => f.job.wires.length > 0);
        else yield* answered(f, reference);
        f.settings.script = false;
        const claude = yield* f.life();
        yield* claude.moved;
        if (by === "a look") yield* Effect.andThen(look, look);
        if (by === "a read") yield* said(yield* claude.host.home(f.origin), "names");
        if (by === "an end of the job") {
          f.parts.unpublished = () => Effect.succeed("changes");
          expect(yield* claude.host.finish(f.origin)).toEqual({ _tag: "kept", why: "changes" });
        }
        yield* claude.moved;
        yield* minute;
        f.settings.script = true;
        f.answers.prompt = (wire) => speak(wire, "I heard you");
        const back = yield* f.life();
        yield* back.moved;
        f.errors.length = 0;
        const entered = f.entered.length;
        expect((yield* Effect.exit(back.host.reopen(f.origin, reference)))._tag).toBe("Success");
        expect(f.entered).toHaveLength(entered + 1);
        expect([f.refusals, told(f.errors)]).toEqual([[], []]);
      }).pipe(Effect.provide(services)),
    runs,
  );

// Plants: take a mark that cannot be read for none.
it.effect.prop(
  "P6 a mark that cannot be read opens nothing, whatever the row says",
  { ...inputs, script: Schema.Boolean },
  ({ script, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      const old = yield* f.life(undefined, {}, unmarked(f.local));
      yield* old.moved;
      const reference = yield* f.send();
      yield* answered(f, reference);
      const digest = f.job.home.folder.split("/").at(-1)!;
      yield* f.local.append(MARK, EntryId.make(digest), { type: "something else", body: {} });
      f.settings.script = script;
      f.errors.length = 0;
      const before = f.box.calls.length;
      const now = yield* f.life();
      yield* now.moved;
      expect((yield* Effect.exit(now.host.reopen(f.origin, reference)))._tag).toBe("Failure");
      const home = yield* now.host.home(f.origin);
      expect((yield* Effect.exit(said(home, "names")))._tag).toBe("Failure");
      expect((yield* Effect.exit(now.host.finish(f.origin)))._tag).toBe("Failure");
      expect([touched(f, before), f.entered]).toEqual([[], []]);
      expect(inspect(f.errors, { depth: null })).toContain("BadRow");
      expect(f.box.files(f.job.home.name)?.size).toBeGreaterThan(0);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plant: let one stop result stand for every home.
it.effect.prop(
  "P6 two marked homes whose row became a script's: each is stopped by itself before the no",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* chat(draw);
      const other = f.jobs[1]!;
      const one = yield* f.send();
      yield* answered(f, one);
      const two = yield* f.send(other.work);
      yield* answered(f, two);
      f.settings.script = true;
      f.box.cli.fault = ([first, name]) =>
        first === "stop" && name === other.home.name ? { code: 1 } : undefined;
      const now = yield* f.life();
      yield* now.moved;
      f.errors.length = 0;
      expect((yield* Effect.exit(now.host.reopen(f.origin, one)))._tag).toBe("Failure");
      expect(told(f.errors)).toEqual(["NotForChat"]);
      f.errors.length = 0;
      const theirs = { ...f.origin, work: other.work };
      expect((yield* Effect.exit(now.host.reopen(theirs, two)))._tag).toBe("Failure");
      expect(told(f.errors)).toEqual(["NotStopped"]);
      expect([f.job.home.name, other.home.name].map(f.box.running)).toEqual([false, true]);
      expect(f.entered).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plant: keep every home closed where the image is not the reviewed one.
it.effect.prop(
  "P4 a scripted harness's home is opened by a look, a read and an end of the job as before",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw, undefined, 2);
      f.answers.prompt = () => {};
      const reference = yield* f.send();
      yield* reach("the prompt on the wire", () => f.job.wires.length > 0);
      const opens = f.box.count("open");
      const now = yield* f.life();
      yield* look;
      yield* look;
      expect(f.box.count("open")).toBe(opens + 1);
      yield* now.moved;
      yield* minute;
      expect(f.replies.filter((r) => r.reference === reference)).toHaveLength(1);
      const home = yield* now.host.home(f.origin);
      expect(yield* said(home, "names")).toContain("first");
      expect(yield* now.host.finish(f.origin)).toEqual({ _tag: "removed" });
      expect(f.box.cli.commands).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

// Plants: stop before a scripted harness starts; stop at its no by the image too.
it.effect.prop(
  "P4 a scripted harness asks the container command nothing, at a reopening and where its image is not there",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw, undefined, 2);
      const reference = yield* f.send();
      yield* reach("the answer of the turn", () =>
        f.replies.some((reply) => reply.reference === reference),
      );
      const now = yield* f.life();
      yield* now.moved;
      yield* now.host.reopen(f.origin, reference);
      expect(f.box.cli.commands).toEqual([]);
      f.box.rebuild(newer);
      const next = yield* f.life();
      yield* next.moved;
      expect((yield* Effect.exit(next.host.reopen(f.origin, reference)))._tag).toBe("Failure");
      expect(f.box.cli.commands).toEqual([]);
      // As before this check: what ran goes on.
      expect(f.box.running(f.job.home.name)).toBe(true);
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
