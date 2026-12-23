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
    ...(["other", "other", "paste", "paste", "type", "erase", "escape", "quick"] as const),
    ...(["won", "cost", "payer", "held", "second", "opens", "opens", "down"] as const),
    ...(["raced", "raced", "raced"] as const),
    ...(["stop", "stop", "grows", "over", "stuck", "stuck", "unstuck"] as const),
    ...(["narrow", "short", "wide", "wide", "squeeze", "wake", "close"] as const),
    ...(["holdRead", "holdSend", "holdReply", "holdWrite", "holdWritten", "drop"] as const),
    ...(["release", "release", "release", "one", "one"] as const),
  ]),
  n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 39 })),
});
type Move = typeof Move.Type;
const moves = Arbitrary.schema(
  Schema.Array(Move).check(Schema.isMinLength(5), Schema.isMaxLength(40)),
);
/** What stands still for a whole play: every frame, before or after its bytes, and every read and send. Each move lets a few go on. */
const Pace = Schema.Struct({
  frame: Schema.Literals(["", "write", "written"]),
  read: Schema.Boolean,
  send: Schema.Boolean,
  /** Whether the host can check a notice again. A prompt draws its questions later there. */
  notices: Schema.Boolean,
});
const paces = Arbitrary.schema(Pace);
const list = (...names: readonly (Move["name"] | readonly [Move["name"], number])[]) =>
  names.map((name): Move =>
    typeof name === "string" ? { name, n: 0 } : { name: name[0], n: name[1] },
  );

/** Ways to type it. The last one says more, so it is another line. */
const restarts = ["@t9 restart", "@t9 restart ", "@t9  restart", '@t9 restart --notes "x"'];

/** A script's question. Its id says which one, then which facts. */
interface Asked {
  readonly n: number;
  readonly line: string;
  version: number;
  /** What its words call it. Two questions can say the same. */
  readonly face: number;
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
    `Answer ${q.line} · c${q.face}q · started by ada`,
    "You or noor may answer.",
    q.payer
      ? `payer${q.face} pays · $${q.version}v`
      : `The payer of ${q.face}q is not available yet.`,
    ...(q.held ? [`Then builder also gets ${q.held} held message: checks failed.`] : []),
  ],
});
interface Ending {
  readonly n: number;
  readonly face: number;
  readonly action: "stop" | "kill";
  version: number;
}
const ending = ({ n, face, action, version }: Ending): Question => ({
  id: `s${n}-${version}`,
  line: `${action} @t7 --yes`,
  details: [`${action}${face}x ends ${version} steps`],
});

const ends = [
  ...(["script", "stop", "kill", "restart"] as const),
  ...(["late", "changed", "blocked", "small", "again", "moved"] as const),
  // Plays in which a key came while a frame was held, one frame or several, also behind a slow read and a slow send.
  ...(["key in a frame", "keys in frames", "key in a frame and a read"] as const),
  ...(["key in a frame and a send", "key in a frame that can be seen"] as const),
  // A line for a row that is not the marked one, on the screen while its question is over.
  "another row that went away" as const,
];
const reached = new Map<(typeof ends)[number], number>();
const tally = (name: (typeof ends)[number]) => reached.set(name, (reached.get(name) ?? 0) + 1);
const quiet = Effect.repeat(Effect.yieldNow, { times: 60 });
const wide = { columns: 100, rows: 16 };

/** Play these moves into a real prompt, over a project that knows nothing about the prompt, and check every message that leaves. */
const play = Effect.fnUntraced(function* (
  moves: readonly Move[],
  { more = true, pace }: { more?: boolean; pace?: typeof Pace.Type } = {},
) {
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
  let log = "";
  const gates = new Map<string, Deferred.Deferred<void>>();
  /** What stands still right now, each with its own number. */
  const still = new Map<string, number>();
  let waits = 0;
  const wait = (at: string) =>
    Effect.suspend(() => {
      const gate = gates.get(at);
      if (!gate) return Effect.void;
      still.set(at, ++waits);
      return Effect.ensuring(
        Deferred.await(gate),
        Effect.sync(() => still.delete(at)),
      );
    });
  const slow = new Set<(typeof ends)[number]>();
  const keyed = new Set<number>();
  const send = (...keys: Parameters<typeof s.send>) => {
    const frame = still.get("write") ?? still.get("written");
    if (frame !== undefined) {
      keyed.add(frame);
      slow.add(keyed.size > 1 ? "keys in frames" : "key in a frame");
      if (still.has("written")) slow.add("key in a frame that can be seen");
      if (still.has("read")) slow.add("key in a frame and a read");
      if (still.has("send")) slow.add("key in a frame and a send");
    }
    return s.send(...keys);
  };
  // What stood on the screen at each Enter that can still lead to a message.
  let pressed: { frame: string; rows: readonly string[]; known: ReadonlySet<string> }[] = [];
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
  /** Every question that the list names, also those whose words are not on the screen. */
  const listed = () =>
    screen.rows().flatMap((row) => {
      const [, mark, line] =
        /^\? +(Tab |<tab>)? *(.+?)(?: {3}.*| \+\d+ more)?$/u.exec(row.trim()) ?? [];
      return line ? [{ line, marked: !!mark }] : [];
    });
  /** Whether a line answers this row. A script's line takes words behind it, and no other does. */
  const takes = (row: string, source: string) => {
    const line = source.trim().replaceAll(/ +/gu, " ");
    return line === row || (/^@t[78] /u.test(row) && lineOf(line) === row);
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
  /** The one law: this message has an Enter of its own, whose frame showed its question in full. A question that nobody could read yet was not shown, whatever its words are. */
  const leaves = (source: string, question: string | undefined, kind: string | undefined) => {
    sent.push({ source, question, kind });
    const words = question === undefined ? undefined : facts.get(question);
    const at = pressed.findIndex(({ frame, rows, known }) =>
      question === undefined
        ? !rows.some((row) => takes(row, source))
        : known.has(question) && words?.every((word) => frame.includes(word)),
    );
    expect(
      at,
      JSON.stringify([source, question, pressed.map(({ frame, rows }) => [frame, rows])]),
    ).toBeGreaterThanOrEqual(0);
    pressed = pressed.slice(at + 1);
  };
  const decide = (source: string, question: string | undefined, kind: string | undefined) => {
    if (question?.startsWith("r:")) {
      expect(kind).toBe("restart");
      // The host reads its line. Spaces change nothing there, and another word does.
      expect(source).toMatch(/^@t9 +restart *$/u);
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
      { size, write: wait("write"), written: wait("written") },
      refresh,
      Effect.gen(function* () {
        yield* wait("read");
        know();
        return [...stops.map((q) => ({ ...ending(q), kind: "job" as const })), ...restart()];
      }),
      { ...(pace?.notices === false ? {} : { readNotices: Effect.succeed([]) }), look },
    ),
  );
  s = yield* start;
  const resize = (next: typeof size) => {
    seen();
    size = next;
    screen.resize(size);
    return s.resize(size);
  };
  const press = (...before: Parameters<typeof send>) => {
    const frame = seen();
    if (frame.includes("Enlarge")) tally("small");
    const rows = listed().map(({ line }) => line);
    pressed.push({ frame, rows, known: new Set(facts.keys()) });
    return send(...before, enter);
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
  const opens = (line: string, n: number) => {
    asked.push({ n: ++serial, face: n < 30 ? serial : 0, line, version: 1, payer: true, held: 0 });
  };
  const wins = (q: Asked) => {
    settled.set(q.n, "noor answered.");
    asked = asked.filter((other) => other !== q);
  };
  const paste = (line = "@t7 fix") => send(clear, type(`${line} --notes "mine${++words}"`));
  opens("@t7 fix", 0);
  yield* paste();
  yield* press();
  yield* quiet;
  /** Let one go on, and hold the next. */
  const step = Effect.fnUntraced(function* (at: string) {
    const gate = gates.get(at);
    gates.delete(at);
    yield* hold(at);
    if (gate) yield* Deferred.succeed(gate, undefined);
    yield* quiet;
  });
  const held = [
    ...(pace?.frame ? [pace.frame] : []),
    ...(pace?.read ? ["read"] : []),
    ...(pace?.send ? ["send"] : []),
  ];
  const all = [...moves, ...(more ? list("release", "wide", "enter") : [])];
  for (const [i, { name, n }] of all.entries()) {
    if (i < moves.length)
      for (const [j, at] of held.entries()) {
        yield* hold(at);
        for (let go = (n >> j) % 3; go > 0; go--) yield* step(at);
      }
    know();
    const q = asked[n % Math.max(1, asked.length)];
    if (name === "stop" || (name === "raced" && !stops.length && n % 3 === 0)) {
      stops.push({
        n: ++serial,
        face: n < 30 ? serial : 0,
        action: n % 2 ? "stop" : "kill",
        version: 1,
      });
      yield* s.show({ invalidate: true });
      yield* quiet;
      yield* send(clear, tab);
    }
    const stop = stops[n % Math.max(1, stops.length)];
    if (name === "enter") yield* press();
    else if (name === "burst")
      for (let i = 0; i < 7; i++) {
        yield* press();
        yield* quiet;
      }
    else if (name === "tab") yield* send(tab);
    else if (name === "back") yield* send(back);
    // Both keys at once, so the Enter is pressed on the frame before the Tab.
    else if (name === "quick") yield* press(tab);
    else if (name === "paste") yield* paste(q?.line);
    else if (name === "other") {
      // The question of a row that is not the marked one goes away under a slow frame. Then its line is typed.
      const others = listed().filter(({ marked }) => !marked);
      const line = others[n % Math.max(1, others.length)]?.line;
      yield* hold(n % 3 ? "write" : "written");
      for (const q of asked.filter((q) => q.line === line)) wins(q);
      stops = stops.filter((q) => ending(q).line !== line);
      if (line === "@t9 restart") stuck = undefined;
      yield* s.show({ invalidate: true });
      yield* quiet;
      seen();
      if (line && listed().some((row) => row.line === line)) slow.add("another row that went away");
      if (line?.startsWith("@t9") || line?.endsWith("--yes")) yield* send(clear, type(line));
      else yield* paste(line);
      yield* press();
    } else if (name === "type") yield* send(type(" "));
    else if (name === "erase") yield* send(key("backspace"));
    else if (name === "escape") yield* send(escape);
    else if (name === "won" && q) wins(q);
    else if (name === "cost" && q) q.version++;
    else if (name === "payer" && q) q.payer = !q.payer;
    else if (name === "held" && q) q.held++;
    else if (name === "second" && q) opens(q.line, n);
    else if (name === "opens") opens(n % 2 ? "@t7 fix" : "@t8 raise", n);
    else if (name === "raced") {
      // The facts change, or somebody else wins, after the last look and before the project reads the answer.
      if (stop) yield* send(clear, tab);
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
      yield* send(clear, n % 2 ? tab : type(restarts[(n / 2) % restarts.length]!));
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
    else if (name === "holdWritten") yield* hold("written");
    else if (name === "drop") drop = true;
    else if (name === "wake") yield* s.show({ invalidate: true });
    else if (name === "release") yield* release;
    else if (name === "one") {
      // Only the read or only the frame goes on. The other still waits.
      const at = n % 2 ? "write" : "read";
      const gate = gates.get(at);
      gates.delete(at);
      if (gate) yield* Deferred.succeed(gate, undefined);
    } else if (name === "close") yield* s.end;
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
    if (over || s.fiber.pollUnsafe()) {
      // Its person closed it. They open the next one.
      log += strip(s.output.join(""));
      screen = pane(size);
      drawn = 0;
      s = yield* start;
      yield* quiet;
    }
  }
  for (const name of slow) tally(name);
  const text = log + strip(s.output.join(""));
  const last = seen();
  yield* Fiber.interrupt(s.fiber);
  return { sent: sent.slice(1), text, last };
}, Effect.scoped);

it.effect.prop(
  "CF1 a message leaves only when the frame on the screen at its Enter showed that same question in full: a script's, its cost, stop, kill and restart",
  { moves, pace: paces },
  ({ moves, pace }) => play(moves, { pace }),
  { arbitrary: { runs: runsFor({ fast: 200, full: 1000 }) }, timeout: 60_000 },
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
  // What seeds 91001, 5150 and 424242 found: a line under a question that the next frame was about to take away.
  ["seed 91001", list("holdWrite", "burst", "paste", "wide", "enter"), ["script"]],
  ["seed 5150", list("holdWrite", "enter", "paste", "paste", ["squeeze", 0]), ["script"]],
  ["seed 424242", list("holdRead", "enter", "wide", "paste", "quick"), ["script"]],
  [
    "a second line before the answered question leaves the screen",
    list("holdWrite", "enter", "paste", "enter"),
    ["script"],
  ],
  [
    "a line before a question that somebody else answered leaves the screen",
    list("escape", "won", "holdWrite", "wake", "paste", "enter"),
    [],
  ],
  [
    "a pane with no room for the row that says why",
    list(["stop", 1], "holdSend", "enter", ["grows", 1], ["short", 1], "release", "tab", "enter"),
    ["job"],
  ],
  [
    "two questions, and the line typed again",
    list("close", "second", "paste", "enter", "paste", "enter"),
    [undefined],
  ],
  [
    "another stop with the same words",
    list(["stop", 31], "holdRead", "enter", "quick", "over", ["stop", 31]),
    [],
  ],
  ["a restart with a space behind it", list(["stuck", 2], "enter"), ["restart"]],
  ["a restart with two spaces in it", list(["stuck", 4], "enter"), ["restart"]],
  ["a restart with another word", list(["stuck", 6], "enter"), [undefined]],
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

// Each line here is typed for a row of the list that is not the marked one, and its question leaves under a slow frame.
const unmarked: typeof cases = [
  [
    "a line for another row, which somebody else answered",
    list(["opens", 0], ["paste", 1], "enter", ["other", 1]),
    [undefined],
  ],
  [
    "a kill typed for another row, which is over",
    list(["stop", 0], ["stop", 1], "tab", ["other", 4]),
    [],
  ],
  [
    "a restart typed for another row, which was taken out",
    list(["stuck", 0], "escape", ["other", 1]),
    [],
  ],
];
for (const [name, moves, kinds] of unmarked)
  for (const notices of [true, false])
    it.effect(`CF2 ${name}${notices ? "" : ", on a host that cannot check a notice"}`, () =>
      Effect.gen(function* () {
        const { sent } = yield* play([...moves, ...list("release", "escape", "escape")], {
          pace: { frame: "", read: false, send: false, notices },
        });
        expect(sent.map(({ kind }) => kind)).toEqual(kinds);
      }),
    );

it.effect("CF2 a line under a question that came with the frame being written", () =>
  Effect.gen(function* () {
    // It can be read already. The prompt has not heard that its frame is out, and somebody else answers it.
    const before = list("escape", "holdRead", "tab", ["short", 0], "holdWritten", "wide", "won");
    const { sent } = yield* play(
      [...before, ...list(["one", 0], "paste", "enter", "release", "escape", "escape")],
      { pace: { frame: "", read: false, send: false, notices: false } },
    );
    expect(sent).toEqual([]);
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

it.effect(
  "CF3 notes stay in the log when their person closed the prompt while the answer was out",
  () =>
    Effect.gen(function* () {
      const { text } = yield* play(list("holdSend", "enter", "cost", "close", "release"));
      const line = '@t7 fix --notes "mine1"';
      const says = "@t7 fix waits for an answer. Nothing was sent.";
      expect(text).toContain(says);
      expect(text.lastIndexOf(line, text.indexOf(says))).toBeGreaterThan(text.lastIndexOf("$2v"));
    }),
);

it.effect("CF3 Tab goes from one question to the other, and back", () =>
  Effect.gen(function* () {
    const known = list("close", "second", "paste", "enter");
    for (const [tabs, id] of [
      [["tab"], "q1"],
      [["tab", "tab"], "q2"],
      [["tab", "tab", "tab"], "q1"],
      [["back"], "q2"],
    ] as const) {
      const { sent } = yield* play([...known, ...list(...tabs, "enter", "escape", "escape")]);
      expect(sent.map(({ question }) => question?.split(".")[0])).toEqual([undefined, id]);
    }
  }),
);

const arrived =
  "Something new arrived, so nothing was sent. Check the line, then press Tab and Enter again.";
it.effect("CF3 a question that changed says which keys to press for the line that is there", () =>
  Effect.gen(function* () {
    const changed = "This changed. Check it and press Enter again.";
    for (const [moves, says, not] of [
      [list("cost", "enter"), changed, arrived],
      [list("holdSend", "enter", "cost", "release"), changed, arrived],
      [list("holdSend", "enter", "type", "erase", "cost", "release"), arrived, changed],
    ] as const) {
      const { last } = yield* play(moves, { more: false });
      expect(last).toContain("$2v");
      expect(last).toContain(says);
      expect(last).not.toContain(not);
    }
  }),
);

it.effect("CF3 an answer that was sent takes its old notice with it", () =>
  Effect.gen(function* () {
    // The answer gets no reply, and its line comes back to the same question.
    const { sent, last } = yield* play(list("cost", "enter", "drop", "enter", "enter"), {
      more: false,
    });
    expect(sent.map(({ question }) => question)).toEqual(["q1.2-true-0"]);
    expect(last).toContain("$2v");
    expect(last).not.toContain("This changed.");
  }),
);

it.effect("CF3 a second Enter on a stop that is on its way never says that nothing was sent", () =>
  Effect.gen(function* () {
    const { sent, text } = yield* play(
      list(
        ["stop", 1],
        ["stop", 1],
        "holdRead",
        "holdSend",
        "enter",
        "enter",
        ["one", 0],
        "release",
        "escape",
        "escape",
      ),
    );
    expect(sent.map(({ question }) => question)).toEqual(["s2-1"]);
    expect(text).not.toContain("nothing was sent");
  }),
);

it.effect("CF3 a stop that comes back says that nothing was sent, and which keys to press", () =>
  Effect.gen(function* () {
    const asked = list(["stop", 1], "holdSend", "enter", ["grows", 1], "release");
    const { last } = yield* play([...asked, ...list("escape")]);
    expect(last).toContain("stop2x ends 2 steps");
    expect(last).toContain(arrived);
    const { sent } = yield* play([...asked, ...list("tab", "enter")]);
    expect(sent.map(({ question }) => question)).toEqual(["s2-1", "s2-2"]);
  }),
);
