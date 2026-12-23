import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Duration, Result, Schema } from "effect";

import { check, checkStart, hint, ProgramSelection, read, Step } from "./index.ts";
import {
  checks,
  choices,
  declare,
  entries,
  from,
  gap,
  identifier,
  note,
  placed,
  quote,
  refusal,
  success,
  ticket,
  yesPlaces,
} from "./Line.test-support.ts";

it.prop(
  "L5 checks only the selected declaration and the addressed input",
  { ticket, actor: identifier },
  ({ ticket, actor }) => {
    const name = "land";
    const valid = declare(
      name,
      { ticket: Schema.Int },
      {
        fix: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }),
      },
    );
    const later = declare(name, { ticket: Schema.Int.check(Schema.isGreaterThan(ticket)) });
    const malformed = { ...valid };
    const line = `land --ticket ${ticket}`;
    expect(success(check(line, "prompt", choices([valid], [], "old")))).toMatchObject({
      _tag: "start",
      start: { program: { name, version: "old" }, args: { ticket } },
    });
    const origin = { start: 4, end: 8, source: { path: "/packs/work/land.fab", revision: "new" } };
    expect(
      refusal(
        check(line, "prompt", {
          ...choices([]),
          programs: new Map([[name, { declaration: later, version: "new", origin }]]),
        }),
      ).related,
    ).toContainEqual(origin);
    const badChoices = [
      choices([]),
      choices([later], [], "new"),
      choices([malformed]),
      {
        ...choices([]),
        programs: new Map([
          [name, { declaration: declare("other", { ticket: Schema.Int }), version: "1" }],
        ]),
      },
    ];
    for (const selected of badChoices)
      expect(refusal(check(line, "prompt", selected))).toBeDefined();
    const selected = choices([later], [[actor, valid]], "other");
    expect(success(check(`@${actor} fix --notes ready`, "exec", selected))).toMatchObject({
      _tag: "input",
      actor,
      program: { name, version: "other" },
      input: "fix",
      payload: { notes: "ready" },
    });
    for (const bad of [
      `@${actor} fix --ticket ${ticket}`,
      `@${actor} absent`,
      "@not_here/child fix",
    ]) {
      expect(refusal(check(bad, "prompt", selected))).toBeDefined();
    }
  },
  checks,
);

it.prop(
  "L6 keeps ordered arguments and refuses the offending occurrence",
  { ticket, note, gap },
  ({ ticket, note, gap }) => {
    const selected = choices(
      [
        declare(
          "land",
          {
            ticket: Schema.Int.check(Schema.isGreaterThan(0)),
            note: Schema.String,
            extra: Schema.optionalKey(Schema.Int),
          },
          {
            range: Schema.Struct({ start: Schema.Int, end: Schema.Int })
              .check(Schema.makeFilter(({ start, end }) => start <= end))
              .annotate({ actions: [] }),
          },
        ),
      ],
      [
        [
          "builder",
          declare(
            "worker",
            {},
            {
              range: Schema.Struct({ start: Schema.Int, end: Schema.Int })
                .check(Schema.makeFilter(({ start, end }) => start <= end))
                .annotate({ actions: [] }),
            },
          ),
        ],
      ],
    );
    const fields = [`--ticket ${ticket}`, `--note ${quote(note)}`];
    const normal = `land${gap}${fields.join(gap)}`;
    const reversed = `land${gap}${fields.toReversed().join(gap)}`;
    for (const line of [normal, reversed]) {
      const checked = success(check(line, "prompt", selected));
      expect(checked).toMatchObject({ _tag: "start", start: { args: { ticket, note } } });
      if (checked._tag !== "start") throw new Error("Expected a checked start");
      expect(Object.hasOwn(checked.start.args, "extra")).toBe(false);
      expect(Object.keys(checked.start.args)).toEqual(["ticket", "note"]);
    }
    expect(read(normal, "prompt").nodes).toMatchObject([
      { args: [{ name: { text: "ticket" } }, { name: { text: "note" } }] },
    ]);
    expect(read(reversed, "prompt").nodes).toMatchObject([
      { args: [{ name: { text: "note" } }, { name: { text: "ticket" } }] },
    ]);

    const duplicate = refusal(check(`${normal}${gap}--ticket ${ticket}`, "prompt", selected));
    expect(duplicate.range).toEqual({
      start: normal.length + gap.length,
      end: normal.length + gap.length + 8,
    });
    expect(duplicate.related).toContainEqual({ start: 4 + gap.length, end: 12 + gap.length });
    for (const key of ["unknown", "toString", "constructor", "__proto__"]) {
      const line = `${normal} --${key} 7`;
      const { range } = refusal(check(line, "prompt", selected));
      expect(line.slice(range.start, range.end)).toBe(`--${key}`);
    }
    const absent = "land --note ready";
    expect(refusal(check(absent, "prompt", selected))).toMatchObject({
      code: "required-argument",
      range: { start: absent.length, end: absent.length },
    });
    const missing = `${normal} --extra`;
    expect(refusal(check(missing, "prompt", selected)).range).toEqual({
      start: missing.length,
      end: missing.length,
    });
    const extra = `${normal} --extra invalid`;
    const extraFault = refusal(check(extra, "prompt", selected));
    expect(extra.slice(extraFault.range.start, extraFault.range.end)).toBe("invalid");
    expect(refusal(check("@builder range --start 2 --end 1", "prompt", selected))).toBeDefined();
    expect(success(check("@builder range --start 1 --end 2", "prompt", selected))).toMatchObject({
      _tag: "input",
      payload: { start: 1, end: 2 },
    });
  },
  checks,
);

it.prop(
  "L7 keeps spellings in text and validates the declared value types",
  {
    minutes: ticket,
    badUnit: from("mni", "s", "mins", "SEC", "ms"),
    actor: identifier,
    encoded: Schema.Boolean,
  },
  ({ minutes, badUnit, actor, encoded }) => {
    const age = encoded ? Schema.DurationFromMillis : Schema.Duration;
    const selected = choices([
      declare("inspect", {
        age,
        note: Schema.String,
        rate: Schema.Int.check(Schema.isGreaterThan(0)),
        actor: Program.ActorName,
        program: ProgramSelection,
      }),
      declare("land"),
      declare("text", { age: Schema.String.annotate({ identifier: "Duration" }) }),
    ]);
    const group = `--note ${minutes}min --rate ${minutes} --actor @${actor} --program land`;
    for (const duration of [`${minutes}min`, `${minutes * 60}sec`]) {
      const checked = success(check(`inspect --age ${duration} ${group}`, "prompt", selected));
      expect(checked).toMatchObject({
        _tag: "start",
        start: {
          args: {
            age: Duration.seconds(minutes * 60),
            note: `${minutes}min`,
            rate: minutes,
            actor: { name: actor },
            program: { name: "land", version: "1" },
          },
        },
      });
    }
    expect(success(check(`text --age ${minutes}min`, "prompt", selected))).toMatchObject({
      start: { args: { age: `${minutes}min` } },
    });
    for (const spelling of [
      `${minutes}${badUnit}`,
      quote(`${minutes}min`),
      "0.5min",
      `${"9".repeat(310)}min`,
    ]) {
      const line = `inspect --age ${spelling} ${group}`;
      const { range } = refusal(check(line, "prompt", selected));
      expect(line.slice(range.start, range.end)).toBe(spelling);
    }
    for (const part of ["--rate 0", "--program unknown", `--actor ${actor}`]) {
      const split = part.indexOf(" ");
      const key = part.slice(0, split);
      const invalid = group.replace(new RegExp(`${key} [^ ]+`), part);
      const line = `inspect --age ${minutes}min ${invalid}`;
      const { range } = refusal(check(line, "prompt", selected));
      expect(line.slice(range.start, range.end)).toBe(part.slice(split + 1));
    }
  },
  checks,
);

it.prop(
  "L8 checks one unnamed Step and keeps its local bindings",
  { ticket, childActor: identifier, parentActor: identifier, note },
  ({ ticket, childActor, parentActor, note }) => {
    const land = declare("land", { ticket: Schema.Int, note: Schema.String });
    const schedule = declare("schedule", { step: Step });
    const text = declare("text", { step: Schema.String });
    const selected = choices([land, schedule, text]);
    const child = `land --ticket ${ticket} --note ${quote(note)} with { changes: @${childActor} }`;
    const source = `schedule --step (${child}) with { changes: @${parentActor} } as nightly`;
    const expected = {
      _tag: "start",
      alias: "nightly",
      start: {
        program: { name: "schedule", version: "1" },
        bindings: [{ role: "changes", actor: parentActor }],
        args: {
          step: {
            program: { name: "land", version: "1" },
            args: { ticket, note },
            bindings: [{ role: "changes", actor: childActor }],
          },
        },
      },
    };
    expect(success(check(source, "prompt", selected))).toEqual(expected);
    expect(success(check(`summon ${source}`, "exec", selected))).toEqual({
      ...expected,
      _tag: "summon",
    });
    expect(Schema.decodeUnknownSync(Step)(expected.start.args.step)).toEqual(
      expected.start.args.step,
    );
    const decodeStep = Schema.decodeUnknownResult(Step);
    expect(Result.isFailure(decodeStep({ ...expected.start.args.step, alias: "nightly" }))).toBe(
      true,
    );
    expect(Result.isFailure(decodeStep({ ...expected.start.args.step, start: () => 0 }))).toBe(
      true,
    );

    const twice = `schedule --step (schedule --step (${child}))`;
    expect(success(check(twice, "prompt", selected))).toMatchObject({
      start: {
        args: { step: { program: { name: "schedule" }, args: { step: expected.start.args.step } } },
      },
    });
    for (const line of [
      `text --step (${child})`,
      `schedule --step ${quote(child)}`,
      `schedule --step (${child} as named)`,
      "schedule --step (pause @work)",
      "schedule --step (from . use land)",
      source + "\nland",
      `schedule --step (${child.replace(`--ticket ${ticket}`, "--ticket nope")})`,
    ]) {
      expect(refusal(check(line, "exec", selected))).toBeDefined();
    }
  },
  checks,
);

it.prop(
  "L9 gives cursor hints and refusals at the exact source range",
  { note, gap, actor: identifier },
  ({ note, gap, actor }) => {
    const selected = choices([
      declare("land", { ticket: Schema.Int, notes: Schema.String }),
      declare("schedule", { step: Step }),
    ]);
    const child = `schedule${gap}--step${gap}(land --notes ${quote(note + " nope 🌿")} --ticket `;
    const complete = `${child}7) as nightly`;
    const bad = `${child}nope) as nightly`;
    const range = { start: child.length, end: child.length + "nope".length };
    expect(refusal(check(bad, "prompt", selected)).range).toEqual(range);
    expect(hint(complete, "prompt", child.length)).toMatchObject({
      range: { start: child.length, end: child.length + 1 },
      expected: "value",
    });
    const partial = child + "7";
    const opening = "schedule".length + gap.length + "--step".length + gap.length;
    const missingClose = refusal(check(partial, "prompt", selected));
    expect(missingClose).toMatchObject({
      range: { start: partial.length, end: partial.length },
      related: [{ start: opening, end: opening + 1 }],
      expected: ")",
    });
    expect(hint(partial, "prompt", partial.length)).toMatchObject({
      range: missingClose.range,
      expected: missingClose.expected,
    });
    const edge = `@${actor}:`;
    for (const entry of entries) {
      const fault = read(edge, entry).faults[0];
      expect(fault?.range).toEqual({ start: edge.length, end: edge.length });
      expect(hint(edge, entry, edge.length)).toMatchObject({
        range: fault?.range,
        expected: "event",
      });
    }
    expect(hint("", "prompt", 0)).toMatchObject({ expected: "waiting question" });
    expect(hint("land  ", "prompt", 6)).toMatchObject({
      range: { start: 6, end: 6 },
      expected: "argument, with or as",
    });
    expect(hint("land --ticket  7", "prompt", 14)).toMatchObject({
      range: { start: 14, end: 14 },
      expected: "value",
    });
    expect(refusal(check(`${complete}\r\nfrom . use`, "script", selected))).toBeDefined();
    const file = `// file\r\n${bad}`;
    const handle = { path: "/public/start.fab", revision: "v2" };
    const node = read(file, "script", handle).nodes[0];
    if (node?._tag !== "start") throw new Error("Expected a file start");
    expect(refusal(checkStart(node, selected)).range).toEqual({
      start: range.start + "// file\r\n".length,
      end: range.end + "// file\r\n".length,
      source: handle,
    });
    expect(success(check(`${complete}\nschedule --step $later`, "script", selected))).toMatchObject(
      { _tag: "syntax" },
    );
  },
  checks,
);

it.prop(
  "L9 checks file starts against the whole original submission",
  { note, gap, break: from("\n", "\r\n"), damage: from("quote", "escape", "later row") },
  ({ note, gap, break: lineBreak, damage }) => {
    const selected = choices([declare("write", { notes: Schema.String })]);
    const handle = { path: "/public/notes.fab", revision: "latest" };
    const prefix = `// 🌿${lineBreak}write${gap}--notes${gap}`;
    const good = prefix + quote(note);
    const bad =
      damage === "quote"
        ? prefix + quote(note).slice(0, -1)
        : damage === "escape"
          ? prefix + '"\\q"'
          : good + lineBreak + "from . use";
    const failed = read(bad, "script", handle);
    const content = failed.nodes[0];
    if (content?._tag !== "start") throw new Error("Expected the file start in the reading");
    const firstFault = failed.faults[0];
    expect(firstFault?.range.source).toEqual(handle);
    expect(refusal(checkStart(content, selected))).toEqual(firstFault);

    const submitted = read(good, "script", handle).nodes[0];
    if (submitted?._tag !== "start") throw new Error("Expected the submitted start");
    const argument = submitted.args[0];
    if (argument === undefined) throw new Error("Expected the submitted argument");
    expect(refusal(checkStart({ ...submitted }, selected))).toBeDefined();
    Reflect.set(argument.value, "text", "changed after reading");
    expect(success(checkStart(submitted, selected)).args).toEqual({ notes: note });
  },
  checks,
);

it.prop(
  "L10 --yes reaches only a program that declares it, as the one value true",
  yesPlaces,
  ({ gap, first, second, place, tail, value }) => {
    const ints = { [first]: Schema.Int, [second]: Schema.Int };
    const yes = Schema.optionalKey(Schema.Literal(true));
    const others = [`--${first} ${value}`, `--${second} ${value}`];
    const start = `land${gap}${placed(others, place, gap, "--yes")}`;
    const end = tail === "" ? "" : gap + tail;
    const given = { [first]: value, [second]: value };
    const under = (declared: Parameters<typeof declare>[1]) => {
      const land = declare("land", { ...ints, ...declared });
      const go = Schema.Struct({ ...ints, ...declared }).annotate({ actions: [] });
      return choices(
        [land, declare("schedule", { step: Step })],
        [["builder", declare("worker", {}, { go })]],
      );
    };
    const input = `@builder go${gap}${placed(others, place, gap, "--yes")}`;
    const wrapped = `schedule --step (${start})${end}`;

    const declared = under({ yes });
    const args = { ...given, yes: true };
    for (const line of [start + end, `summon ${start}${end}`])
      expect(success(check(line, "prompt", declared))).toMatchObject({ start: { args } });
    expect(success(check(input, "exec", declared))).toMatchObject({ payload: args });
    expect(success(check(wrapped, "exec", declared))).toMatchObject({
      start: { args: { step: { args } } },
    });
    const node = read(`// first\n${start}${end}`, "script").nodes[0];
    if (node?._tag !== "start") throw new Error("Expected the start in the script");
    expect(success(checkStart(node, declared)).args).toEqual(args);

    const without = success(check(`land ${others.join(gap)}`, "prompt", declared));
    if (without._tag !== "start") throw new Error("Expected a checked start");
    expect(without.start.args).toEqual(given);
    expect(refusal(check(`${start} --yes`, "prompt", declared)).code).toBe("duplicate");

    const refused = (code: string, declaration: Parameters<typeof under>[0]) => {
      for (const line of [start + end, input, wrapped]) {
        const problem = refusal(check(line, "prompt", under(declaration)));
        expect(problem.code).toBe(code);
        expect(line.slice(problem.range.start, problem.range.end)).toBe("--yes");
      }
    };
    refused("unknown-argument", {});
    for (const other of [
      Schema.String,
      Schema.Literal("yes"),
      Schema.Literal("--yes"),
      Schema.Boolean,
      Schema.Literal(false),
      Schema.Int,
      Schema.Duration,
      Program.ActorName,
      ProgramSelection,
      Step,
    ])
      refused("value-type", { yes: Schema.optionalKey(other) });
    // Only the bare word gives it. No other spelling of an argument is ever read as yes.
    const typed = under({ sure: yes });
    for (const word of ["true", "yes", quote("true"), "@true"])
      expect(refusal(check(`land ${others.join(gap)} --sure ${word}`, "prompt", typed)).code).toBe(
        "value-type",
      );
  },
  checks,
);
