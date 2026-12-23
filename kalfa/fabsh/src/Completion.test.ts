import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Schema, type Terminal } from "effect";

import { ProgramSelection, read, Step } from "./index.ts";
import {
  declare,
  from,
  gap,
  identifier,
  integer,
  note,
  quote,
  success,
} from "./Line.test-support.ts";
import {
  back,
  cells,
  clear,
  enter,
  escape,
  key,
  large,
  notice,
  open,
  person,
  room,
  small,
  strip,
  type,
} from "./terminal.test-support.ts";
import type { Submit } from "./terminal.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) } };
const tab = key("tab", false, "\t");
const right = key("right");
const left = key("left");
const other = { ...person, id: "second", starter: "second" };
const agent = { id: "agent", name: "Scout", starter: person.id };
const line = (id: string, text: string, at = 1) =>
  ({ ...notice(id, text), at, _tag: "line", senders: [person, agent] }) as const;
const described = success(
  Program.inspect(
    Program.make("job", {
      args: {},
      inputs: { fix: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) },
      events: { failed: Schema.Struct({}) },
      outputs: {},
      startup: { actions: [] },
      needs: [],
    }),
  ),
);
const visible = (actors: string[] = [], field = "ticket") => ({
  actors: new Map(actors.map((name) => [name, described])),
  taken: new Set(actors),
  programs: new Map([
    [
      "land",
      success(
        Program.inspect(
          declare("land", { [field]: Schema.Int, by: Program.ActorName, note: Schema.String }),
        ),
      ),
    ],
    [
      "schedule",
      success(Program.inspect(declare("schedule", { step: Step, job: ProgramSelection }))),
    ],
  ]),
  imports: new Map([["/work", ["land", "later", "land"]]]),
});
const session = Effect.fnUntraced(function* (
  data: ReturnType<typeof visible>,
  settings: Parameters<typeof open>[2] = {},
  size = { columns: 200, rows: 6 },
  canColor = false,
  submit: Submit = () => Effect.succeed({ _tag: "local" }),
  canPrompt = true,
) {
  const sent: string[] = [];
  const s = yield* open(
    (source, id) => {
      sent.push(source);
      return submit(source, id);
    },
    { size, canColor, canPrompt },
    settings,
  );
  const latest = Effect.gen(function* () {
    yield* Effect.repeat(Effect.yieldNow, { times: 100 });
    return strip(s.output.at(-1) ?? "");
  });
  const press = Effect.fnUntraced(function* (...keys: Terminal.UserInput[]) {
    yield* s.send(...keys);
    yield* Effect.repeat(Effect.yieldNow, { times: 40 * keys.length });
    return yield* latest;
  });
  yield* s.show({ refresh: Effect.succeed(data) });
  yield* latest;
  return { ...s, latest, press, sent };
});

it.effect.prop(
  "C1 Tab extends only the certain spelling at the grapheme cursor",
  {
    stem: identifier,
    gap,
    note,
    order: from("r", "t"),
    n: integer(0, 5),
  },
  ({ stem, gap, note, order, n }) =>
    Effect.gen(function* () {
      const base = stem + "ou";
      const a = base + "r",
        b = base + "t";
      const names = [a, b, "solo", "solos", "Mix", "mixed", "unique"];
      const s = yield* session(visible(names));
      const newest = base + order;
      yield* s.show({ ...line("recent", "ps"), senders: [{ ...other, name: newest }] });
      yield* s.latest;
      const start = "stop @" + stem.toUpperCase();
      const first = yield* s.press(type(start), tab);
      expect(first).toContain("stop @" + base);
      expect(first).not.toContain("(2)");
      expect(yield* s.press(tab)).toContain(
        "@" + newest + "  @" + (newest === a ? b : a) + "  (2)",
      );
      expect(yield* s.press(type(order))).not.toContain("@" + (newest === a ? b : a));
      yield* s.press(escape, enter);
      const typed = [
        "stop @solo",
        "stop @mi",
        "stop @absent",
        "stop @Un",
        "stop @",
        "from /work use la",
      ];
      for (const word of typed) yield* s.press(type(word), tab, enter);
      const lead = "land" + gap + "--note " + quote("👩‍💻界é" + note) + " --by @";
      const suffix = " as " + stem;
      yield* s.press(
        type(lead + "unique".slice(0, n + 1) + "xx" + suffix),
        ...Array.from({ length: suffix.length + 2 }, () => left),
        tab,
        enter,
      );
      expect(s.sent).toEqual([
        start,
        typed[0],
        typed[1],
        typed[2],
        "stop @unique",
        typed[4],
        typed[5],
        lead + "unique" + suffix,
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C2 the current declaration owns words and private diagnostics",
  { name: identifier, gap },
  ({ name, gap }) =>
    Effect.gen(function* () {
      const s = yield* session(visible([name]));
      const examples = [
        ["la", "land"],
        ["summon la", "summon land"],
        ["st", "stop"],
        ["@n", "@" + name],
        ["stop @", "stop @" + name],
        ["land --t", "land --ticket"],
        ["land --by" + gap + "@", "land --by" + gap + "@" + name],
        ["schedule --job la", "schedule --job land"],
        ["schedule --step (land --t", "schedule --step (land --ticket"],
        ["schedule --step (land --j", "schedule --step (land --j"],
        ["@" + name + " f", "@" + name + " fix"],
        ["@" + name + " fix --", "@" + name + " fix --notes"],
        ["@" + name + ": f", "@" + name + ": failed"],
        ["@" + name + ": failed -> @n", "@" + name + ": failed -> @" + name + ".fix"],
        ["from /work use lat", "from /work use later"],
        ["disc", "disconnect"],
        ["disconnect @n", "disconnect @" + name],
        ["disconnect @" + name + ": f", "disconnect @" + name + ": failed"],
        [
          "disconnect @" + name + ": failed -> @n",
          "disconnect @" + name + ": failed -> @" + name + ".fix",
        ],
      ] as const;
      for (const [word] of examples) yield* s.press(type(word), tab, enter);
      const unchanged = [
        "# stop @",
        "// stop @",
        "land --note @",
        'land --note "@',
        'land --note "@"',
        "land --ticket 7 --t",
        "from /other use lat",
      ];
      for (const word of unchanged) yield* s.press(type(word), tab, enter);
      yield* s.latest;
      expect(s.sent).toEqual([...examples.map(([, result]) => result), ...unchanged]);
      for (const word of ["land as", "land as ", "land as n"]) {
        const frame = yield* s.press(clear, type(word), tab);
        expect(frame).toContain("a new name");
        expect(frame).not.toContain("@" + name);
        expect(frame).not.toContain("(1)");
      }
      for (const word of ["land --unknown", "stop @missing", "land |", "use other"]) {
        const frame = yield* s.press(clear, type(word), tab);
        expect(frame.split(word).at(-1)?.trim()).toBeTruthy();
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C2 --yes completes like any argument and leaves the next one open",
  { gap, order: Schema.Boolean },
  ({ gap, order }) =>
    Effect.gen(function* () {
      const programs = new Map(
        [
          declare("approve", {
            commit: Schema.String,
            yes: Schema.optionalKey(Schema.Literal(true)),
          }),
          declare("land", { ticket: Schema.Int }),
          declare("schedule", { step: Step }),
        ].map((program) => [program.name, success(Program.inspect(program))] as const),
      );
      const s = yield* session({ ...visible(), programs });
      const before = order ? "schedule --step (approve" : "approve";
      const examples = [
        [`${before} --y`, `${before} --yes`],
        [`${before} --yes${gap}--c`, `${before} --yes${gap}--commit`],
        [`${before} --commit abc${gap}--y`, `${before} --commit abc${gap}--yes`],
        [`${before} --yes${gap}--y`, `${before} --yes${gap}--y`],
        ["land --y", "land --y"],
      ] as const;
      for (const [word] of examples) yield* s.press(type(word), tab, enter);
      yield* s.latest;
      expect(s.sent).toEqual(examples.map(([, result]) => result));
      const frame = yield* s.press(clear, type("land --yes"), tab);
      expect(frame.split("land --yes").at(-1)?.trim()).toBeTruthy();
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C3 current permitted lines prefer the whole sender chain and forget removals",
  { name: identifier, stamp: integer(1, 90) },
  ({ name, stamp }) =>
    Effect.gen(function* () {
      for (const guess of ["room", "own", "off"] as const) {
        const s = yield* session(visible(), { guess });
        const mine = { ...line("mine", name + "mine", stamp), senders: [person] } as const;
        const recent = line("agent", name + "agent", stamp + 5);
        yield* s.show(
          { ...mine, id: "early", text: name + "early", at: 0 },
          mine,
          { ...line("same", name + "same", stamp + 2), senders: [other] },
          recent,
          { ...recent, project: "wrong", id: "project", text: name + "wrong", at: stamp + 8 },
          { ...recent, room: "wrong", id: "room", text: name + "wrong", at: stamp + 8 },
          { ...recent, id: "notice", _tag: "notice", text: name + "notice", at: stamp + 9 },
          { ...recent, id: "post", _tag: "talk", text: name + "post", at: stamp + 9 },
          { ...recent, text: name + "replay", at: stamp + 9 },
        );
        yield* s.latest;
        const first = yield* s.press(type(name));
        if (guess !== "off") expect(first).toContain("mine");
        yield* s.press(right, enter);
        expect(s.sent).toEqual([guess === "off" ? name : name + "mine"]);
        const t = yield* session(visible(), { guess });
        yield* t.show(recent, { ...line("same", name + "same", stamp + 2), senders: [other] });
        yield* t.latest;
        const frame = yield* t.press(type(name));
        if (guess === "room") expect(frame).toContain("Ada + Scout");
        else expect(frame).not.toContain("agent");
        yield* t.show({ ...room, _tag: "removed", id: "agent" }, recent);
        yield* t.latest;
        yield* t.press(right, enter);
        expect(t.sent).toEqual([guess === "room" ? name + "same" : name]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C4 Right takes a displayed suffix once, stopping at an occupied alias",
  { name: identifier, gap, note },
  ({ name, gap, note }) =>
    Effect.gen(function* () {
      for (const prefix of ["", "summon "]) {
        const command =
          prefix + "schedule --step (land --note " + quote("as " + name + " " + note) + ") as";
        const source = command + gap + name;
        const s = yield* session(visible([name]));
        yield* s.show(line("job", source));
        yield* s.latest;
        const typed = prefix + "sch";
        yield* s.press(type(typed), left, right, enter);
        expect(s.sent).toEqual([typed]);
        yield* s.press(type(typed), right, right);
        expect(s.sent).toEqual([typed]);
        yield* s.press(enter);
        expect(s.sent.at(-1)).toBe(command);
        const t = yield* session(visible());
        yield* t.show(line("job", source));
        yield* t.latest;
        yield* t.press(type(typed), right, enter, type(typed.toUpperCase()), right, enter);
        expect(t.sent).toEqual([source, typed.toUpperCase()]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C5 replacement, loss and close invalidate even a late return to the same import",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const a = visible(["a"], "a" + name),
        b = visible(["b"], "b" + name);
      const importing = yield* Deferred.make<void>();
      const held = yield* session(a, { open: "word" }, large, false, () =>
        Deferred.await(importing).pipe(Effect.as({ _tag: "local" as const })),
      );
      expect(yield* held.press(type("land --"))).toContain("--a" + name);
      expect(
        yield* held.press(clear, type("from /b use land"), enter, type("land --")),
      ).not.toContain("--a" + name);
      yield* held.show({ refresh: Effect.succeed(b) });
      expect(yield* held.latest).not.toContain("--b" + name);
      yield* Deferred.succeed(importing, undefined);
      expect(yield* held.latest).toContain("--b" + name);
      const s = yield* session(a, { open: "word" });
      expect(yield* s.press(type("land --"))).toContain("--a" + name);
      yield* s.show({ refresh: Deferred.await(gate).pipe(Effect.as(b)) });
      expect(yield* s.latest).not.toContain("--a" + name);
      yield* s.press(
        clear,
        type("from /b use land"),
        enter,
        type("from /a use land"),
        enter,
        type("land --"),
        left,
        right,
        type("a"),
        key("backspace"),
        back,
      );
      yield* s.show({ refresh: Effect.succeed(a) });
      yield* s.latest;
      expect(yield* s.press(escape)).toContain("--a" + name);
      yield* Deferred.succeed(gate, undefined);
      expect(yield* s.latest).not.toContain("--b" + name);
      yield* s.press(type("a"), tab, enter);
      expect(s.sent.at(-1)).toBe("land --a" + name);
      yield* s.show(line("past", "land --a" + name + " 7"));
      yield* s.latest;
      expect(yield* s.press(type("la"))).toContain("nd --a");
      yield* s.show({ invalidate: true });
      expect(yield* s.latest).not.toContain("nd --a");
      yield* s.press(right, enter);
      expect(s.sent.at(-1)).toBe("la");
      yield* s.show({ refresh: Effect.never });
      yield* s.end;
      yield* Fiber.join(s.fiber);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C6 Enter alone submits the exact edit and only accepted commands become guesses",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const accepted = "land --note " + name;
      const s = yield* session(visible(["scout"]), {}, large, false, (source) =>
        Effect.succeed(
          source === accepted
            ? { _tag: "accepted", stream: "log", entry: "item", position: 1, revision: 1 }
            : {
                _tag: "refused",
                fault: {
                  explanation: "refused",
                  code: "unknown-actor",
                  range: { start: 0, end: source.length },
                  related: [],
                },
              },
        ),
      );
      yield* s.press(type(accepted), enter, type("land --bad"), enter);
      expect(yield* s.press(type("la"))).toContain("nd --note " + name);
      yield* s.press(enter, type("stop @Sc"), tab);
      expect(s.sent).toEqual([accepted, "land --bad", "la"]);
      yield* s.press(escape, enter, type("x"), key("paste-start"), tab, key("paste-end"), enter);
      expect(s.sent).toEqual([accepted, "land --bad", "la", "stop @Sc", "x\t"]);
      expect(yield* s.press(type("stop @Scout"), enter)).toContain("@scout");
      expect(s.sent.at(-1)).toBe("stop @Scout");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C7 list placement and guesses preserve cells, focus and private output",
  { name: identifier, width: integer(14, 23) },
  ({ name, width }) =>
    Effect.gen(function* () {
      for (const place of ["below", "over", "above", "inline"] as const) {
        const s = yield* session(visible(["scout", "scour"]), {
          place,
          open: place === "inline" ? "word" : "at",
        });
        const frame = yield* s.press(type("stop @s"));
        expect(frame).toContain("@scour  @scout  (2)");
        expect(frame.indexOf("(2)") < frame.indexOf("stop")).toBe(
          place === "over" || place === "above",
        );
        if (place === "inline") expect(frame).not.toContain("\n");
        yield* s.press(enter, type("stop @S"), tab, tab, escape, type("x"), enter);
        expect(s.sent).toEqual(["stop @s", "stop @Sx"]);
        expect(yield* s.press(back)).not.toContain("(2)");
        yield* Fiber.interrupt(s.fiber);
      }
      for (const color of [true, false]) {
        const s = yield* session(visible(), {}, large, color);
        const suffix = "界".repeat(width) + "é" + name;
        yield* s.show(line("wide", "go --text " + suffix));
        yield* s.latest;
        const frame = yield* s.press(type("go"));
        expect(frame).toContain(suffix + "  Ada + Scout");
        expect(frame).not.toContain("go --text");
        expect(cells(s.output.at(-1)!, 100).cursor).toBe(10);
        expect(s.output.at(-1)).toContain(color ? "\x1b[2m" : "Scout");
        yield* s.resize(small);
        expect(yield* s.latest).not.toContain("Scout");
        yield* s.press(right, enter);
        expect(s.sent).toEqual(["go"]);
      }
      const redirected = yield* session(
        visible(["scout"]),
        { open: "word" },
        large,
        true,
        undefined,
        false,
      );
      yield* redirected.press(type("stop @s"), tab);
      expect(redirected.output).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C1 insert missing words before a close or flag and skip later fields of this call",
  { name: identifier, gap },
  ({ name, gap }) =>
    Effect.gen(function* () {
      const s = yield* session(visible([name]));
      const examples = [
        ["schedule --step (land --by" + gap, ")", "@" + name],
        ["land --by" + gap, "--note hello", "@" + name + " "],
        ["schedule --job" + gap, "--note hello", ""],
        ["land --t", gap + "--ticket 7", ""],
        ["land --", gap + "--ticket 7 --by @" + name, "note"],
        ["schedule --step (land --t", gap + "--ticket 7)", ""],
        ["schedule --step (land --t", ") --ticket 7", "icket"],
      ] as const;
      for (const [before, after] of examples)
        yield* s.press(type(before + after), ...Array.from(after, () => left), tab, enter);
      expect(s.sent).toEqual(
        examples.map(([before, after, inserted]) => before + inserted + after),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C2 event punctuation, literal commands and typed values give precise advice",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const s = yield* session(visible([name]));
      const actor = "@" + name;
      const frames = [];
      for (const word of [
        actor + ":",
        "ps",
        "stop " + actor + " --yes",
        "land --note raw",
        "land --by @bad",
        "schedule --job missing",
      ])
        frames.push((yield* s.press(clear, type(word), tab)).trim());
      expect(frames).toEqual([
        "land-7> " + actor + ":failed",
        "land-7> ps",
        "land-7> stop " + actor + " --yes",
        "land-7> land --note raw",
        "land-7> land --by @bad\r\nNo matching actor.",
        "land-7> schedule --job missing\r\nNo matching program.",
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C1 a recent talk ranks a speaker without offering the talk as a command",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const s = yield* session(visible([name + "out", name + "our"]));
      yield* s.show({
        ...line("talk", "land --ticket 7"),
        _tag: "talk",
        senders: [{ ...other, name: name + "out" }],
      });
      yield* s.latest;
      expect(yield* s.press(type("stop @" + name), tab, tab)).toContain(
        "@" + name + "out  @" + name + "our  (2)",
      );
      yield* s.press(clear, type("la"), right, enter);
      expect(s.sent).toEqual(["la"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C7 Escape dismisses automatic lists and only over defers a waiting question",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const place of ["above", "over"] as const) {
        const s = yield* session(visible(["scout", "scour"]), {
          place,
          open: place === "over" ? "at" : "word",
        });
        expect(yield* s.press(type("st"), type("op @s"), type("co"))).toContain("(2)");
        yield* s.show({ ...line("ask", "waiting " + name), _tag: "question" });
        const opened = yield* s.latest;
        expect(opened.includes("waiting " + name)).toBe(place === "above");
        const closed = yield* s.press(escape);
        expect(closed.includes("waiting " + name)).toBe(place === "over");
        expect(closed).not.toContain("(2)");
        expect(closed.trim().endsWith("stop @s")).toBe(true);
        yield* s.press(enter);
        expect(s.sent).toEqual(["stop @s"]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C1 wait for a gap after a closed Step but complete beside a colon or arrow",
  { name: identifier, gap, ticket: integer(1, 99) },
  ({ name, gap, ticket }) =>
    Effect.gen(function* () {
      const s = yield* session(visible([name]));
      const step = "schedule --step (land --ticket " + ticket + ")";
      const expected: string[] = [];
      for (const nested of [false, true]) {
        const start = nested ? "schedule --step (" + step : step;
        const end = nested ? ")" : "";
        const move = nested ? [left] : [];
        yield* s.press(type(start + end), ...move, tab, enter);
        expected.push(start + end);
        yield* s.press(type(start + gap + end), ...move, tab, type(" land"), enter);
        expected.push(start + gap + "--job land" + end);
      }
      for (const arrow of [" ->", " -> ? ->"]) {
        yield* s.press(type("@" + name + ":"), tab, type(arrow), tab, enter);
        expected.push("@" + name + ":failed" + arrow + "@" + name + ".fix");
      }
      expect(s.sent).toHaveLength(expected.length);
      for (const [i, source] of expected.entries()) expect(s.sent[i]).toBe(source);
      for (const source of s.sent) expect(read(source, "prompt").faults).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Node readline reports a lone ESC as meta + escape with no input string.
// NodeTerminal keeps the modifiers and drops the raw sequence.
const metaKey = (name: string, input?: string): Terminal.UserInput => ({
  ...key(name, false, input),
  key: { name, ctrl: false, meta: true, shift: false },
});
const nodeEscape = metaKey("escape");

it.effect.prop(
  "T4 Node Escape leaves history and restores the draft",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const size of [small, large]) {
        const s = yield* session(visible(), {}, size);
        const draft = "stop @" + name;
        yield* s.press(type(draft), back);
        expect(s.output.at(-1)).toContain("\x1b[?1049h");
        expect(yield* s.press(nodeEscape)).toContain("land-7> " + draft);
        expect(s.output.at(-1)).toContain("\x1b[?1049l");
        expect(s.sent).toEqual([]);
        yield* s.press(enter);
        expect(s.sent).toEqual([draft]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C7 Node Escape cancels Tab while Meta chords and paste leave completion alone",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      for (const size of [small, large]) {
        const s = yield* session(visible(["scout", "scour"]), {}, size);
        const draft = "stop @Sc";
        expect(yield* s.press(type(draft), tab, tab)).toContain("(2)");
        yield* s.press(
          metaKey("x"),
          metaKey("x", "x"),
          key("paste-start"),
          nodeEscape,
          key("paste-end"),
          enter,
        );
        expect(s.sent).toEqual(["stop @scou"]);
        yield* s.press(type(draft), tab, tab, nodeEscape, enter);
        expect(s.sent).toEqual(["stop @scou", draft]);
        yield* s.press(
          type(name),
          key("paste-start"),
          metaKey("escape", "\x1b"),
          key("paste-end"),
          enter,
        );
        expect(s.sent.at(-1)).toBe(name + "\x1b");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C6 F15 Tab completes an edit beside a question and Enter requires its visible details",
  { name: identifier, action: from("stop", "kill"), place: from("below", "above", "over") },
  ({ name, action, place }) =>
    Effect.gen(function* () {
      const command = action + " @" + name;
      const line = command + "job --yes";
      const offer = { id: name, line, details: ["cannot resume"] } as const;
      const sent: [string, string | undefined][] = [];
      const s = yield* open(
        (source, _id, question) =>
          Effect.sync(() => {
            sent.push([source, question]);
            return { _tag: "local" } as const;
          }),
        { size: { columns: 100, rows: 3 } },
        { open: "at", place },
        Effect.succeed([offer]),
      );
      const press = Effect.fnUntraced(function* (...keys: Terminal.UserInput[]) {
        yield* s.send(...keys);
        yield* Effect.repeat(Effect.yieldNow, { times: 100 + 40 * keys.length });
        return strip(s.output.at(-1) ?? "");
      });
      yield* s.show({ refresh: Effect.succeed(visible([name + "job"])) });
      yield* press();
      expect(yield* press(tab)).toContain("> " + line);
      const erase = Array.from("job --yes", () => key("backspace"));
      expect(yield* press(...erase, tab)).toContain("> " + command + "job");
      yield* press(type(" --yes"));
      const hidden = yield* press(...Array.from(" --yes", () => left));
      expect(hidden).toContain("(1)");
      expect(hidden).not.toContain("cannot resume");
      expect(yield* press(enter)).toContain("cannot resume");
      expect(sent).toEqual([]);
      yield* s.send(enter);
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(sent).toEqual([[line, name]]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C7 F15 undo keeps the original question across an erased or rewritten answer",
  { name: identifier, action: from("stop", "kill"), draft: from("", "z") },
  ({ name, action, draft }) =>
    Effect.gen(function* () {
      for (const recovered of [true, false]) {
        for (const removed of [true, false]) {
          const command = action + " @" + name;
          const line = command + " --yes";
          let changed = false;
          const offer = () => ({
            id: "original",
            line,
            details: [changed ? "new cost" : "old cost"] as const,
          });
          const question = () =>
            ({
              _tag: "confirmationRequired",
              ...(changed && removed ? {} : { question: offer() }),
            }) as const;
          const sent: [string, string | undefined][] = [];
          const s = yield* open(
            (source, _id, id) =>
              Effect.sync(() => {
                if (source === command) return question();
                sent.push([source, id]);
                return { _tag: "local" } as const;
              }),
            { size: large },
            () => Effect.sync(question),
            recovered ? Effect.sync(() => (changed && removed ? [] : [offer()])) : undefined,
          );
          yield* s.show({ refresh: Effect.succeed(visible([name])) });
          yield* Effect.repeat(Effect.yieldNow, { times: 100 });
          if (!recovered) {
            yield* s.send(type(command), enter);
            yield* s.until("old cost");
          }
          yield* s.send(tab, type(" "), tab);
          yield* s.until("> " + line + " ");
          yield* s.send(
            ...Array.from(line + " ", () => key("backspace")),
            ...(draft ? [type(draft)] : []),
          );
          // Wait for the erasure itself, including the blank draft.
          let frame: string;
          do {
            frame = strip(yield* s.next);
          } while (!frame.split("\r\n").some((line) => line.endsWith("> " + draft)));
          expect(strip(s.output.at(-1) ?? "")).toContain("> " + draft);
          changed = true;
          yield* s.send(escape, enter);
          if (!removed) {
            yield* s.until("new cost");
            yield* s.send(enter);
          }
          yield* s.end;
          yield* Fiber.join(s.fiber);
          expect(sent.filter(([source]) => source.startsWith(command))).toEqual(
            removed ? [] : [[line + " ", "original"]],
          );
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C5 F15 a held question read hides details and lets a draft change before reconnect",
  { name: identifier, action: from("stop", "kill") },
  ({ name, action }) =>
    Effect.gen(function* () {
      const command = action + " @" + name;
      const line = command + " --yes";
      const sent: (string | undefined)[] = [];
      const gate = yield* Deferred.make<void>();
      const ready = yield* Deferred.make<void>();
      let status: "online" | "waiting" | "changed" = "online";
      const offer = () =>
        ({
          _tag: "confirmationRequired",
          question: { id: name, line, details: [status === "changed" ? "new cost" : "old cost"] },
        }) as const;
      const s = yield* open(
        (source, _id, question) =>
          Effect.sync(() => {
            if (source === command) return offer();
            sent.push(question);
            return { _tag: "local" } as const;
          }),
        { size: large },
        () =>
          Effect.gen(function* () {
            if (status !== "waiting") return offer();
            yield* Deferred.succeed(ready, undefined);
            yield* Deferred.await(gate);
            return { _tag: "pending" } as const;
          }),
      );
      yield* s.send(type(command), enter);
      yield* s.until("old cost");
      yield* s.send(tab);
      yield* s.until("> " + line);
      status = "waiting";
      yield* s.show({ invalidate: true });
      yield* Deferred.await(ready);
      yield* s.send(type("  "), enter);
      yield* Effect.repeat(Effect.yieldNow, { times: 300 });
      const frame = strip(s.output.at(-1) ?? "");
      expect(frame).toContain("> " + line + "  ");
      expect(frame).not.toContain("old cost");
      expect(sent).toEqual([]);
      yield* Deferred.succeed(gate, undefined);
      yield* Effect.repeat(Effect.yieldNow, { times: 300 });
      expect(sent).toEqual([]);
      status = "changed";
      yield* s.show({ invalidate: true });
      expect(strip(yield* s.until("new cost"))).toContain("> " + line + "  ");
      yield* s.send(enter);
      yield* s.end;
      yield* Fiber.join(s.fiber);
      expect(sent).toEqual([name]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C7 F15 an edit from one job cannot answer a successor through undo",
  {
    name: identifier,
    action: from("stop", "kill"),
    source: from("direct", "recovered"),
    moves: Arbitrary.array(from("history", "resize", "retry", "undo"), {
      minLength: 1,
      maxLength: 3,
    }),
  },
  ({ name, action, source, moves }) =>
    Effect.gen(function* () {
      for (const partial of [true, false]) {
        const command = action + " @" + name;
        const line = command + " --yes";
        const first = { id: "first", line, details: ["original cost"] } as const;
        const second = { id: "second", line, details: ["successor cost"] } as const;
        let stage: "first" | "withdrawn" | "offline" | "second" = "first";
        const read = Effect.sync(() =>
          stage === "offline"
            ? undefined
            : stage === "second"
              ? [second]
              : stage === "first" && source === "recovered"
                ? [first]
                : [],
        );
        const direct = Effect.sync(() =>
          stage === "offline"
            ? ({ _tag: "pending" } as const)
            : ({
                _tag: "confirmationRequired",
                ...(stage === "first" ? { question: first } : {}),
              } as const),
        );
        const sent: [string, string | undefined][] = [];
        const s = yield* open(
          (text, _id, question) =>
            text === command
              ? direct
              : Effect.sync(() => {
                  sent.push([text, question]);
                  return { _tag: "local" } as const;
                }),
          { size: large },
          () => direct,
          read,
        );
        const wake = Effect.gen(function* () {
          yield* s.show({ invalidate: true }, { refresh: Effect.succeed(visible([name])) });
          yield* Effect.repeat(Effect.yieldNow, { times: 120 });
        });
        const latest = () => strip(s.output.at(-1) ?? "");
        yield* wake;
        if (source === "direct") {
          yield* s.send(type(command), enter);
          yield* s.until("original cost");
        }
        yield* s.send(tab);
        yield* s.until("> " + line);
        if (partial) {
          yield* s.send(key("backspace"));
          yield* s.until("> " + line.slice(0, -1));
          stage = "withdrawn";
          yield* wake;
          expect(latest()).not.toContain("original cost");
          yield* s.send(type("s"));
        } else yield* s.send(type(" "));
        const erase = Array.from(partial ? line : line + " ", () => key("backspace"));
        yield* s.send(tab, ...erase, type("z"));
        yield* s.until("> z");
        stage = "withdrawn";
        yield* wake;
        expect(latest()).not.toContain("original cost");
        yield* s.send(escape);
        yield* Effect.repeat(Effect.yieldNow, { times: 60 });
        for (const move of moves) {
          if (move === "history") yield* s.send(back, enter, escape);
          if (move === "resize") yield* s.resize(small);
          if (move === "retry") {
            stage = "offline";
            yield* wake;
            yield* s.send(enter);
            stage = "withdrawn";
            yield* wake;
          }
          if (move === "undo" && latest().includes("> " + line)) {
            yield* s.send(tab, ...erase, type("z"), escape);
          }
        }
        stage = "second";
        yield* wake;
        yield* s.send(enter, clear, type("help"), enter);
        yield* s.end;
        yield* Fiber.join(s.fiber);
        expect(sent.filter(([text]) => text.includes("--yes"))).toEqual([]);
        expect(sent.at(-1)).toEqual(["help", undefined]);
      }
    }).pipe(Effect.scoped),
  depth,
);

for (const via of ["reuse", "guess"])
  it.effect.prop(
    "C6 F15 a line without a question cannot supply a final answer through " + via,
    { name: identifier, action: from("stop", "kill"), gap },
    ({ name, action, gap }) =>
      Effect.gen(function* () {
        const source = action + " @" + name;
        const yes = source + gap + "--yes";
        const s = yield* session(visible([name]));
        yield* s.show(line("earlier", yes));
        yield* s.until(name);
        if (via === "reuse") yield* s.press(back, type("r"), enter);
        else yield* s.press(type(source), right, enter);
        yield* s.end;
        yield* Fiber.join(s.fiber);
        expect(s.sent).toEqual(via === "reuse" ? [] : [source]);
      }).pipe(Effect.scoped),
    depth,
  );
