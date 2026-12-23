import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Schema } from "effect";

import { clear, enter, escape, key, open, pane, strip, type } from "./terminal.test-support.ts";
import type { Look, Submit } from "./terminal.ts";

type Reply = Effect.Success<ReturnType<Submit>>;
type Question = NonNullable<Extract<Reply, { _tag: "confirmationRequired" }>["question"]>;
const tab = key("tab");
const back = { ...tab, key: { ...tab.key, shift: true } };

/** A name that stands here more often is drawn more often. */
const Move = Schema.Struct({
  name: Schema.Literals([
    ...(["enter", "enter", "enter", "enter", "burst", "tab", "tab", "back"] as const),
    ...(["paste", "paste", "type", "erase", "escape", "quick"] as const),
    ...(["won", "cost", "payer", "held", "second", "opens", "opens", "down"] as const),
    ...(["raced", "raced", "raced"] as const),
    ...(["stop", "stop", "grows", "over", "stuck", "stuck", "unstuck"] as const),
    ...(["narrow", "short", "wide", "wide", "squeeze", "wake", "close"] as const),
    ...(["holdRead", "holdSend", "holdReply", "holdWrite", "drop"] as const),
    ...(["release", "release", "release", "one", "one"] as const),
  ]),
  n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 39 })),
});
type Move = typeof Move.Type;
const moves = Arbitrary.schema(
  Schema.Array(Move).check(Schema.isMinLength(5), Schema.isMaxLength(40)),
);
const list = (...names: readonly (Move["name"] | readonly [Move["name"], number])[]) =>
  names.map((name): Move =>
    typeof name === "string" ? { name, n: 0 } : { name: name[0], n: name[1] },
  );

/** A script's question. Its id says which one, then which facts. */
interface Asked {
  readonly n: number;
  readonly line: string;
  version: number;
  payer: boolean;
  held: number;
}
const no = (explanation: string, code = "question"): Extract<Reply, { _tag: "refused" }> => ({
  _tag: "refused",
  fault: { code, explanation, range: { start: 0, end: 0 }, related: [] },
});
const idOf = (q: Asked) => `q${q.n}.${q.version}-${q.payer}-${q.held}`;
const shape = (q: Asked): Question => ({
  id: idOf(q),
  line: q.line,
  details: [
    `Answer ${q.line} · c${q.n}q · started by ada`,
    "You or noor may answer.",
    q.payer ? `payer${q.n} pays · $${q.version}v` : `The payer of ${q.n}q is not available yet.`,
    ...(q.held ? [`Then builder also gets ${q.held} held message: checks failed.`] : []),
  ],
});
interface Ending {
  readonly n: number;
  readonly action: "stop" | "kill";
  version: number;
}
const ending = ({ n, action, version }: Ending): Question => ({
  id: `s${n}-${version}`,
  line: `${action} @t7 --yes`,
  details: [`${action}${n}x ends ${version} steps`],
});

const ends = [
  ...(["script", "stop", "kill", "restart"] as const),
  ...(["late", "changed", "blocked", "small", "again", "moved"] as const),
];
const reached = new Map<(typeof ends)[number], number>();
const tally = (name: (typeof ends)[number]) => reached.set(name, (reached.get(name) ?? 0) + 1);
const quiet = Effect.repeat(Effect.yieldNow, { times: 60 });
const wide = { columns: 100, rows: 16 };

/** Play these moves into a real prompt, over a project that knows nothing about the prompt, and check every message that leaves. */
const play = Effect.fnUntraced(function* (moves: readonly Move[]) {
  let serial = 0;
  let asked: Asked[] = [];
  let stops: Ending[] = [];
  let stuck: number | undefined;
  let up = true;
  let drop = false;
  const settled = new Map<number, string>();
  /** The words of every question that anybody could read, by its id. */
  const facts = new Map<string, readonly string[]>();
  const sent: { source: string; question: string | undefined; kind: string | undefined }[] = [];
  let returned: { words: string; at: number }[] = [];
  const gates = new Map<string, Deferred.Deferred<void>>();
  const wait = (at: string) =>
    Effect.suspend(() => {
      const gate = gates.get(at);
      return gate ? Deferred.await(gate) : Effect.void;
    });
  // What stood on the screen at each Enter that can still lead to a message.
  let pressed: string[] = [];
  let size = wide;
  let screen = pane(size);
  let drawn = 0;
  let s: Effect.Success<ReturnType<typeof open>>;
  const seen = () => {
    for (const bytes of s.output.slice(drawn)) screen.write(bytes);
    drawn = s.output.length;
    return screen
      .rows()
      .map((row) => row.trim())
      .join(" ")
      .replaceAll(/\s+/gu, " ");
  };
  const lineOf = (source: string) => /^@\w+ \w+/u.exec(source)?.[0];
  const restart = () =>
    stuck === undefined
      ? []
      : [
          {
            id: "r:" + stuck,
            kind: "restart" as const,
            line: "@t9 restart",
            details: [`@t9 stopped`] as const,
            tail: "any member may · " + stuck + "s",
          },
        ];
  const know = () => {
    for (const q of [...asked.map(shape), ...stops.map(ending)])
      facts.set(q.id, [...q.details, q.line]);
    for (const { id, line } of restart()) facts.set(id, [line]);
  };
  /** The one law: this message has an Enter of its own, whose frame showed its question in full. */
  const leaves = (source: string, question: string | undefined, kind: string | undefined) => {
    sent.push({ source, question, kind });
    const words = question === undefined ? undefined : facts.get(question);
    const line = lineOf(source);
    const at = pressed.findIndex((frame) =>
      question === undefined
        ? !line || !new RegExp(`\\? Tab ${line}(?!\\w)`, "u").test(frame)
        : words?.every((word) => frame.includes(word)),
    );
    expect(at, JSON.stringify([source, question, pressed])).toBeGreaterThanOrEqual(0);
    pressed = pressed.slice(at + 1);
  };
  const decide = (source: string, question: string | undefined, kind: string | undefined) => {
    if (question?.startsWith("r:")) {
      expect(kind).toBe("restart");
      if (question !== "r:" + stuck) return no("@t9 is running.", "invalid");
      stuck = undefined;
      tally("restart");
      return { _tag: "local" } as const;
    }
    if (question?.startsWith("s")) {
      expect(kind).toBe("job");
      const stop = stops.find((q) => question.startsWith(`s${q.n}-`));
      if (!stop) return no("No such job in this room.", "NoProcess");
      if (ending(stop).id !== question) {
        tally("again");
        return { _tag: "confirmationRequired", question: ending(stop) } as const;
      }
      stops = stops.filter((q) => q !== stop);
      tally(stop.action);
      return { _tag: "local" } as const;
    }
    if (question !== undefined) expect(kind).toBe("script");
    const line = lineOf(source);
    if (!line) return no("unknown", "unknown");
    if (source.split('"').length % 2 === 0) return no("Close the quote.", "quote");
    if (!up) return no(`${line} is restarting. Nothing was sent.`);
    const found = asked.filter((q) => q.line === line);
    if (question === undefined) {
      const [first, ...others] = found.map(shape);
      if (!first) return { _tag: "local" } as const;
      return others.length
        ? {
            ...no(`${found.length} questions take ${line}. Press Tab to choose one.`),
            questions: [first, ...others] as const,
          }
        : ({ _tag: "confirmationRequired", question: first } as const);
    }
    const n = Number(/^q(\d+)/u.exec(question)?.[1]);
    const now = asked.find((q) => q.n === n);
    if (!now) {
      tally("late");
      return no(settled.get(n)! + " Your notes weren't sent.");
    }
    if (idOf(now) !== question || !now.payer) {
      tally(now.payer ? "changed" : "blocked");
      return { _tag: "confirmationRequired", question: shape(now) } as const;
    }
    asked = asked.filter((q) => q !== now);
    settled.set(n, "ada answered.");
    tally("script");
    return { _tag: "accepted", stream: "in", entry: "e" + n, revision: 1, position: n } as const;
  };
  const submit: Submit = (source, _id, question, kind) =>
    Effect.gen(function* () {
      // The host refuses a line with an open quote before it leaves this computer.
      if (question !== undefined || source.split('"').length % 2) leaves(source, question, kind);
      else sent.push({ source, question, kind });
      yield* wait("send");
      const lost = drop;
      drop = false;
      know();
      const reply: Reply = lost ? { _tag: "pending" } : decide(source, question, kind);
      yield* wait("reply");
      const words = /"(mine\d+)"/u.exec(source)?.[1];
      const open = "question" in reply || "questions" in reply || (lost && question !== undefined);
      if (words && open) returned.push({ words, at: s.output.length });
      return reply;
    });
  // As a real host does, this one sends any line that is not a stop or a kill.
  const refresh: Submit = (source) =>
    Effect.gen(function* () {
      yield* wait("read");
      expect(source).toMatch(/^(?:stop|kill)/u);
      return no("No such job in this room.", "NoProcess");
    });
  const look: Look = ({ source, question }) =>
    Effect.gen(function* () {
      yield* wait("read");
      know();
      const line = lineOf(source)!;
      if (!up) return { _tag: "away", why: `${line} is restarting. Nothing was sent.` };
      const n = question && Number(/^q(\d+)/u.exec(question)?.[1]);
      const [first, ...others] = asked.filter((q) => (n ? q.n === n : q.line === line)).map(shape);
      if (!first)
        return {
          _tag: "over",
          why: n
            ? settled.get(n)! + " Your notes weren't sent."
            : `${line} is not waiting for an answer now.`,
        };
      const why = `${others.length + 1} questions take ${line}. Press Tab to choose one.`;
      return others.length
        ? { _tag: "choose", why, questions: [first, ...others] }
        : { _tag: "open", question: first };
    });
  const start = Effect.suspend(() =>
    open(
      submit,
      { size, write: wait("write") },
      refresh,
      Effect.gen(function* () {
        yield* wait("read");
        know();
        return [...stops.map((q) => ({ ...ending(q), kind: "job" as const })), ...restart()];
      }),
      { readNotices: Effect.succeed([]), look },
    ),
  );
  s = yield* start;
  const resize = (next: typeof size) => {
    seen();
    size = next;
    screen.resize(size);
    return s.resize(size);
  };
  const press = (...before: Parameters<typeof s.send>) => {
    const frame = seen();
    if (frame.includes("Enlarge")) tally("small");
    pressed.push(frame);
    return s.send(...before, enter);
  };
  const release = Effect.suspend(() => {
    const held = [...gates.values()];
    gates.clear();
    return Effect.forEach(held, (gate) => Deferred.succeed(gate, undefined));
  });
  const hold = (at: string) =>
    gates.has(at)
      ? Effect.void
      : Effect.map(Deferred.make<void>(), (gate) => void gates.set(at, gate));
  let words = 0;
  const opens = (line: string) => {
    asked.push({ n: ++serial, line, version: 1, payer: true, held: 0 });
  };
  const wins = (q: Asked) => {
    settled.set(q.n, "noor answered.");
    asked = asked.filter((other) => other !== q);
  };
  const paste = (line = "@t7 fix") => s.send(clear, type(`${line} --notes "mine${++words}"`));
  opens("@t7 fix");
  yield* paste();
  yield* press();
  yield* quiet;
  for (const { name, n } of [...moves, ...list("release", "wide", "enter")]) {
    know();
    const q = asked[n % Math.max(1, asked.length)];
    if (name === "stop" || (name === "raced" && !stops.length && n % 3 === 0)) {
      stops.push({ n: ++serial, action: n % 2 ? "stop" : "kill", version: 1 });
      yield* s.show({ invalidate: true });
      yield* quiet;
      yield* s.send(clear, tab);
    }
    const stop = stops[n % Math.max(1, stops.length)];
    if (name === "enter") yield* press();
    else if (name === "burst")
      for (let i = 0; i < 7; i++) {
        yield* press();
        yield* quiet;
      }
    else if (name === "tab") yield* s.send(tab);
    else if (name === "back") yield* s.send(back);
    // Both keys at once, so the Enter is pressed on the frame before the Tab.
    else if (name === "quick") yield* press(tab);
    else if (name === "paste") yield* paste(q?.line);
    else if (name === "type") yield* s.send(type(" "));
    else if (name === "erase") yield* s.send(key("backspace"));
    else if (name === "escape") yield* s.send(escape);
    else if (name === "won" && q) wins(q);
    else if (name === "cost" && q) q.version++;
    else if (name === "payer" && q) q.payer = !q.payer;
    else if (name === "held" && q) q.held++;
    else if (name === "second" && q) opens(q.line);
    else if (name === "opens") opens(n % 2 ? "@t7 fix" : "@t8 raise");
    else if (name === "raced") {
      // The facts change, or somebody else wins, after the last look and before the project reads the answer.
      if (stop) yield* s.send(clear, tab);
      yield* quiet;
      yield* hold("send");
      yield* press();
      yield* quiet;
      if (stop) stop.version++;
      if (q && n % 2) q.version++;
      else if (q) wins(q);
      yield* release;
    } else if (name === "down") up = !up;
    else if (name === "grows" && stop) {
      stop.version++;
      if (n % 3) yield* s.show({ invalidate: true });
    } else if (name === "over") stops = stops.slice(1);
    else if (name === "stuck") {
      stuck = ++serial;
      yield* s.show({ invalidate: true });
      yield* quiet;
      yield* s.send(clear, n % 2 ? tab : type("@t9 restart"));
    } else if (name === "unstuck") stuck = undefined;
    else if (name === "narrow") yield* resize({ columns: 20 + (n % 20), rows: n % 3 ? 16 : 7 });
    else if (name === "short") yield* resize({ columns: 100, rows: 2 + (n % 4) });
    else if (name === "wide") yield* resize(wide);
    else if (name === "squeeze") {
      // The pane changes and Enter is pressed before anything is drawn again.
      yield* resize({ columns: 20 + n, rows: 16 });
      yield* press();
    } else if (name === "holdRead") yield* hold("read");
    else if (name === "holdSend") yield* hold("send");
    else if (name === "holdReply") yield* hold("reply");
    else if (name === "holdWrite") yield* hold("write");
    else if (name === "drop") drop = true;
    else if (name === "wake") yield* s.show({ invalidate: true });
    else if (name === "release") yield* release;
    else if (name === "one") {
      // Only the read or only the frame goes on. The other still waits.
      const at = n % 2 ? "write" : "read";
      const gate = gates.get(at);
      gates.delete(at);
      if (gate) yield* Deferred.succeed(gate, undefined);
    } else if (name === "close" && !gates.size) {
      yield* Fiber.interrupt(s.fiber);
      screen = pane(size);
      drawn = 0;
      returned = [];
      s = yield* start;
    }
    yield* quiet;
    // A broken law fails inside the prompt and ends it, so look for that here.
    const over = s.fiber.pollUnsafe();
    if (over) yield* over;
    seen();
    if (gates.size) continue;
    yield* quiet;
    // Every key is handled by now, so no later message can be for one of these.
    pressed = [];
    // A line that came back is in the prompt, or in the log above it.
    for (const { words, at } of returned) {
      if (size.columns < 100 || size.rows < 16) continue;
      expect(strip(s.output.slice(at).join("")), words).toContain(words);
      tally("moved");
    }
    returned = [];
  }
  const text = strip(s.output.join(""));
  const last = seen();
  yield* Fiber.interrupt(s.fiber);
  return { sent: sent.slice(1), text, last };
}, Effect.scoped);

it.effect.prop(
  "CF1 a message leaves only when the frame on the screen at its Enter showed that same question in full: a script's, its cost, stop, kill and restart",
  { moves },
  ({ moves }) => play(moves),
  { arbitrary: { runs: runsFor({ fast: 60, full: 600 }) }, timeout: 60_000 },
);

it("CF1 the drawn moves reached every way an Enter can end", () => {
  for (const name of ends) expect(reached.get(name) ?? 0, name).toBeGreaterThan(0);
});

/** Moves, and the kinds of answer that leave after the first line, which only asked. */
const cases: readonly (readonly [string, readonly Move[], readonly (string | undefined)[]])[] = [
  ["one Enter answers what it showed", list("enter"), ["script"]],
  // What the replay `[0,"770077",11524,6,[0,15],"PropertyError"]` of the law before this one draws, then its short form.
  [
    "seed 770077",
    list("enter", ["stop", 1], "holdRead", ["narrow", 2], "enter", "enter"),
    ["script"],
  ],
  ["seed 770077, short", list(["stop", 1], "holdRead", ["narrow", 2], "enter", "enter"), []],
  ["seven Enters while the cost changes", list("holdRead", "burst", "cost", "release"), []],
  // More keys than the streams between the keyboard and the prompt hold back on their own.
  [
    "a hundred Enters while the cost changes",
    list("holdRead", ...Array.from({ length: 15 }, () => "burst" as const), "cost", "release"),
    [],
  ],
  ["facts that change in a slow read after both keys", list("holdRead", "quick", "cost"), []],
  ["a stop that grows in a slow read", list(["stop", 1], "holdRead", "burst", "grows"), []],
  ["a kill that grows in a slow read", list(["stop", 0], "holdRead", "burst", "grows"), []],
  ["an Enter while the pane changes", list(["stop", 1], ["squeeze", 5]), []],
  ["an Enter in a pane too small for the wrapped rows", list(["narrow", 0], "enter"), []],
  ["an Enter before the frame is written", list("holdWrite", ["stop", 1], "enter"), []],
  ["an Enter before the new cost is written", list("cost", "holdWrite", "enter", "enter"), []],
  ["an Enter on a frame that lost the question", list("holdRead", "wake", "enter"), []],
  [
    "an Enter after the pane changed under a slow frame",
    list(
      "holdRead",
      "enter",
      "cost",
      "holdWrite",
      ["one", 0],
      "holdRead",
      "enter",
      ["narrow", 2],
      ["one", 1],
      "enter",
    ),
    [],
  ],
  // The first Enter in the new prompt only asks, and hears of both.
  [
    "two questions and none chosen",
    list("close", "second", "paste", "enter", "burst"),
    [undefined],
  ],
  ["a question that somebody else answered", list("won", "burst", "wake", "burst"), []],
  ["another question after it", list("won", ["opens", 1], "wake", "burst"), []],
];
for (const [name, moves, kinds] of cases)
  it.effect(`CF2 ${name}`, () =>
    Effect.gen(function* () {
      // The law's last Enter comes when all is quiet. It is for the reader of the last frame, not for this case.
      const { sent } = yield* play([...moves, ...list("release", "escape", "escape")]);
      expect(sent.map(({ kind }) => kind)).toEqual(kinds);
    }),
  );

it.effect("CF3 notes stay in the log when their person typed on while the answer was out", () =>
  Effect.gen(function* () {
    const { sent, text } = yield* play(
      list("holdSend", "enter", "paste", ["cost", 0], "release", "escape", "escape"),
    );
    // The second draft was typed under the same question, and its Enter was pressed on the new cost.
    expect(sent.map(({ source }) => /mine\d/u.exec(source)?.[0])).toEqual(["mine1", "mine2"]);
    const line = '@t7 fix --notes "mine1"';
    const says = "@t7 fix waits for an answer. Press Tab to answer it. Nothing was sent.";
    expect(text.indexOf(says)).toBeGreaterThan(text.lastIndexOf(line));
    expect(text.lastIndexOf(line)).toBeGreaterThan(text.lastIndexOf('"mine2"', text.indexOf(says)));
  }),
);

it.effect("CF3 a stop that comes back says that nothing was sent, and which keys to press", () =>
  Effect.gen(function* () {
    const says =
      "Something new arrived, so nothing was sent. Check the line, then press Tab and Enter again.";
    const asked = list(["stop", 1], "holdSend", "enter", ["grows", 1], "release");
    const { last } = yield* play([...asked, ...list("escape")]);
    expect(last).toContain("stop2x ends 2 steps");
    expect(last).toContain(says);
    const { sent } = yield* play([...asked, ...list("tab", "enter")]);
    expect(sent.map(({ question }) => question)).toEqual(["s2-1", "s2-2"]);
  }),
);
