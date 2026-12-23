import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Arbitrary, Result, Schema } from "effect";

import { checkPaths, checkScript, inspectScript, linesWith, type ScriptFile } from "./index.ts";
import { checks, from, identifier, integer, refusal, success } from "./Line.test-support.ts";

const blank = {
  args: {},
  inputs: { edit: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) },
  events: { edited: Schema.Struct({ commit: Schema.String }) },
  outputs: {},
  startup: { actions: [] },
  needs: [],
};
const worker = Program.make("worker", blank);
const sink = Program.make("sink", { ...blank, events: {} });
const pick = (declaration: Program.Declaration) => ({
  declaration,
  version: "v1",
  registration: "/sample/" + declaration.name,
  room: "sample",
});
type Inspected = Result.Result.Success<ReturnType<typeof inspectScript>>;
type Choice = ScriptFile["programs"] extends ReadonlyMap<string, infer C> ? C : never;
const script = (
  name: string,
  source: string,
  choices: readonly Choice[],
  roles: readonly string[] = [],
): ScriptFile => ({
  name,
  source,
  handle: { path: "/sample/" + name, revision: "v1" },
  programs: new Map(choices.map((c) => [c.declaration.name, c])),
  actors: new Map(roles.map((role) => [role, pick(worker)])),
});
const nestedAs = ({ declaration, paths, uses }: Inspected) => ({
  ...pick(declaration),
  paths,
  uses,
});
const nested = (file: ScriptFile) => nestedAs(success(inspectScript(file)));
const inner = nested(
  script("inner", "use @a\nuse @b\n@a: edited -> @b.edit { notes: commit }", [], ["a", "b"]),
);
const outer = (end: string) =>
  script(
    "outer",
    `from . use inner
use @x
use @y
inner with { a: @x, b: @${end} } as step`,
    [inner],
    ["x", "y"],
  );
it("joint a called script's two aliases cannot feed the same process without a limit", () => {
  const healthy = success(inspectScript(outer("y")));
  expect(healthy.uses.filter((u) => u.path.length).map((u) => u.role)).toEqual(["x", "y"]);
  const id = Process.Id.make("00000000-0000-4000-8000-000000000001");
  const bindings = new Map([
    ["x", id],
    ["y", id],
  ]);
  expect(refusal(checkPaths(healthy.paths, { bindings })).code).toBe("cycle");
});
it("joint a caller can tie both ends of a child route to a single role", () => {
  expect(refusal(inspectScript(outer("x"))).code).toBe("cycle");
});
const text = (file: ScriptFile, range: { readonly start: number; readonly end: number }) =>
  file.source.slice(range.start, range.end);
/** Lines that name `@x`, or a role that is not `@x`. Each is written from a step `w` or to it. */
const lines = {
  to: "@w: edited -> @x.edit { notes: commit }",
  from: "@x: edited -> @s.edit { notes: commit }",
  through: "@x: edited -> @x.edit { notes: commit } max 2 then -> @s.edit { notes: commit }",
  ended: "@x: ended -> alone",
  refill: "@w: edited -> seen max 1 per @x: edited then -> late",
  otherwise: "@w: edited -> seen max 1 then -> @x.edit { notes: commit }",
  asked: "@x: edited -> ? -> @s.edit",
  own: "@w: edited -> @s.edit { notes: commit }",
  said: "@w: edited -> seen",
};
type Kind = keyof typeof lines;
const kinds = Object.keys(lines) as [Kind, ...Kind[]];
const isOpen = (kind: Kind) => kind !== "own" && kind !== "said";
// Plants: forget the open line, count its place among open lines alone, and do not count its event as connected.
it.prop(
  "joint a line to a role with no program is kept open at its place in the file, and its event counts as connected",
  { drawn: Arbitrary.array(from(...kinds), { minLength: 1, maxLength: 6 }), role: identifier },
  ({ drawn, role }) => {
    const chosen = [...new Set(drawn)].map((kind) => ({
      kind,
      line: lines[kind].replaceAll("@x", "@" + role),
    }));
    const heard = chosen.some(({ line }) => line.startsWith("@w: edited"));
    const source = `from . use worker, sink\nuse @${role}\ninputs answer s.edit\nworker as w\nsink as s\n${chosen.map(({ line }) => line).join("\n")}`;
    const file = script("reader", source, [pick(worker), pick(sink)]);
    if (!heard) {
      // A step's own event still needs a line, however many open lines stand beside it.
      expect(refusal(inspectScript(file)).code).toBe("contract");
      return;
    }
    const inspected = success(inspectScript(file));
    const expected = chosen.flatMap(({ kind, line }) => (isOpen(kind) ? [line] : []));
    expect(inspected.open.map((range) => text(file, range))).toEqual(expected);
    expect(inspected.paths.open).toEqual(inspected.open);
    // No route stands for an open line, and every other line has its own.
    expect([...new Set(inspected.routes.map(({ line }) => line))]).toEqual(
      chosen.flatMap(({ kind }, at) => (isOpen(kind) ? [] : [at])),
    );
  },
  checks,
);
it("joint scenario: what an open line says of this script's own steps is still checked at load", () => {
  const send = "@x.edit { notes: commit }";
  for (const [source, wrong, code = "contract"] of [
    ["@x: edited -> @s.absent { notes: commit }", "absent"],
    ["@x: edited -> @nobody.edit { notes: commit }", "nobody"],
    ["@x: edited -> @x.edit { notes: commit } max 1 then -> @s.absent", "absent"],
    ["@x: edited -> @x.edit { notes: commit } max 1 per @nobody: edited then -> @s.edit", "nobody"],
    ["@x: edited -> @x.edit { notes: commit } max 1 per @w: absent then -> @s.edit", "absent"],
    ["@x: ended -> alone { why: absent }", "alone { why: absent }"],
    ["@x: ended -> ? -> @x.edit", "@x.edit"],
    ["@nobody: edited -> " + send, "nobody"],
    ["@w: absent -> " + send, "absent"],
    ["@w: edited -> @x.edit { notes: absent }", "@x.edit { notes: absent }"],
    ["@w: edited -> @x.edit { notes: commit, notes: commit }", "notes", "duplicate"],
    [`@w: edited -> ${send} max 1 then -> stuck { why: absent }`, "stuck { why: absent }"],
    [`@w: edited -> ${send} max 1 then -> @s.absent`, "absent"],
    [`@w: edited -> ${send} max 1 then -> @nobody.edit`, "nobody"],
    [`@w: edited -> ${send} max 1 then -> stuck!`, "stuck"],
    [`@w: edited -> ${send} max 1 then -> done`, "done"],
    [`@w: edited -> ${send} max 1 then -> ended`, "ended"],
    [`@w: edited -> done!\n@w: edited -> ${send} max 1 then -> done!`, "done!"],
    [`@w: edited -> ${send} max 1 per @nobody: edited then -> done!`, "nobody"],
    [`@w: edited -> ${send} max 1 per @w: absent then -> done!`, "absent"],
    [`@w: edited -> ${send} max 1 per @x: ended then -> done!`, "ended"],
    [`@w: edited -> ${send} max 0 then -> done!`, "0", "count"],
    ["@w: edited -> @s.absent max 1 per @x: edited then -> done!", "absent"],
    ["@x: edited -> @s.edit { nope: commit }", "nope"],
    ["@x: edited -> @s.edit { notes: commit, nope: commit }", "nope"],
    ["@x: edited -> @s.edit { notes: commit, notes: commit }", "notes", "duplicate"],
    ["@x: edited -> @t.two { n: commit }", "n: commit"],
    ["@x: edited -> ? -> @s.edit { notes: commit }", "{ notes: commit }"],
    ["@x: edited -> ? -> @s.edit", "? -> @s.edit", "question"],
    ["@x: edited -> @s.edit max 1 then -> ? -> @t.edit", "? -> @t.edit", "question"],
    ["@x: edited -> @s.edit max 1 then -> @t.two { n: commit }", "n: commit"],
    ["@x: edited -> @x.edit { notes: commit, notes: commit }", "notes", "duplicate"],
  ] as const) {
    const file = script(
      "reader",
      `from . use worker, sink, taker\nuse @x\noutputs done { commit }\nworker as w\nsink as s\ntaker as t\n@w: edited -> heard\n@w: edited -> done! max 1 then -> heard\n${source}`,
      [pick(worker), pick(sink), pick(taker)],
    );
    const fault = refusal(inspectScript(file));
    expect(fault.code, source).toBe(code);
    expect(text(file, fault.range), source).toContain(wrong);
  }
});
const names = ["notes", "n", "commit", "nope"] as const;
const texts = (fields: readonly string[]) =>
  Schema.Struct(Object.fromEntries(fields.map((field) => [field, Schema.String])));
const noActions = { actions: [] };
/** The script's own step, with an input for each way to ask for fields. */
const taker = Program.make("taker", {
  ...blank,
  inputs: {
    edit: texts(["notes"]).annotate(noActions),
    two: texts(["notes", "n"]).annotate(noActions),
    maybe: Schema.Struct({ notes: Schema.optionalKey(Schema.String) }).annotate(noActions),
    ping: texts([]).annotate(noActions),
    whole: Schema.String.annotate(noActions),
    checked: texts(["notes"])
      .check(Schema.makeFilter(() => true))
      .annotate(noActions),
  },
  events: {},
});
/** The best program a role can get: it says every field that a line reads, and takes every field that a line names. */
const ready = Program.make("ready", {
  ...blank,
  inputs: {
    any: Schema.Struct(
      Object.fromEntries(names.map((name) => [name, Schema.optionalKey(Schema.String)])),
    ).annotate(noActions),
  },
  events: { edited: texts(names), more: texts(names) },
});
const End = Schema.Struct({
  to: Schema.Literals([
    "@s.edit",
    "@s.two",
    "@s.maybe",
    "@s.ping",
    "@s.whole",
    "@s.checked",
    "@y.any",
  ]),
  /** What `{ ... }` says. An empty one is not written. */
  map: Schema.Array(
    Schema.Struct({ field: Schema.Literals(names), value: Schema.Literals(names) }),
  ).check(Schema.isMaxLength(3)),
  asks: Schema.Literals(["", "", "? -> "]),
});
const lineTo = ({ to, map, asks }: typeof End.Type) => {
  const pairs = map.map(({ field, value }) => `${field}: ${value}`).join(", ");
  return asks + to + (pairs && ` { ${pairs} }`);
};
// Plants: read no map of a line from a role; read it only before `then`; leave out the required fields, the unknown ones, the same field
// twice, or a map on a question; let a question ask for an input that nobody outside the script can reach; refuse a line with no map; refuse one that only fills optional fields.
it.prop(
  "joint what every program of a role would make wrong is refused while the role has none, with the same fault, and what some program makes right loads",
  {
    // Many lines for each draw, each in a script of its own.
    drawn: Arbitrary.array(
      Arbitrary.schema(
        Schema.Struct({
          source: Schema.Literals(["@x: edited", "@x: ended", "@w: edited"]),
          to: End,
          after: End,
          cap: Schema.Literals([
            "",
            " max 2",
            " max 2 per @x: more",
            " max 2 per @y: more",
            " max 2 per @w: edited",
          ]),
        }),
      ),
      { minLength: 1, maxLength: 40 },
    ),
  },
  ({ drawn }) => {
    for (const { source, to, after, cap } of drawn) {
      const line = `${source} -> ${lineTo(to)}${cap && `${cap} then -> ${lineTo(after)}`}`;
      const file = script(
        "reader",
        `from . use worker, taker\nuse @x\nuse @y\ninputs answer s.edit\n       other s.ping\nworker as w\ntaker as s\n@w: edited -> heard\n${line}`,
        [pick(worker), pick(taker)],
      );
      const known = inspectScript({
        ...file,
        actors: new Map(["x", "y"].map((role) => [role, pick(ready)])),
      });
      const open = inspectScript(file);
      if (Result.isSuccess(known))
        expect(success(open).open, line).toHaveLength(/@[xy]/u.test(line) ? 1 : 0);
      else {
        expect(refusal(open).code, line).toBe(known.failure.code);
        expect(refusal(open).range, line).toEqual(known.failure.range);
      }
    }
  },
  checks,
);
// Plants: judge the questions of a script by its lines without a role alone.
it("joint scenario: a caller answers a question on an open line, and ends nothing beside a question of the script it calls, as with a known program", () => {
  const asks = (line: string) =>
    script(
      "child",
      `from . use worker, sink\nuse @a\ninputs reply s.edit\nworker as w\nsink as s\n@w: edited -> told\n${line}`,
      [pick(worker), pick(sink)],
    );
  const [byRole, byStep] = [asks("@a: edited -> ? -> @s.edit"), asks("@w: edited -> ? -> @s.edit")];
  for (const [child, inputs, line, code] of [
    [byRole, "", "@c: told -> heard", "question"],
    [byRole, "inputs reply c.reply\n", "@c: told -> heard", undefined],
    [
      byStep,
      "outputs done { commit }\ninputs reply c.reply\n",
      "@c: told -> @a.edit { notes: commit } max 1 then -> done!",
      "contract",
    ],
  ] as const)
    for (const actors of [new Map(), new Map([["a", pick(worker)]])]) {
      const inner = nested({ ...child, actors });
      const host = script("host", `from . use child\nuse @a\n${inputs}child as c\n${line}`, [
        inner,
      ]);
      const result = inspectScript({ ...host, actors });
      if (code) expect(refusal(result).code, line).toBe(code);
      else success(result);
    }
});
const talker = Program.make("worker", {
  ...blank,
  inputs: { ...blank.inputs, ping: Schema.Struct({}).annotate({ actions: [] }) },
  events: {
    edited: Schema.Struct({ commit: Schema.String }),
    asked: Schema.Struct({ commit: Schema.String, why: Schema.Int }),
  },
});
/** Every word a script says: its forms, each with its fields and what they hold, and whether it is an ending. */
const wordsOf = ({ declaration }: { readonly declaration: Program.Declaration }) =>
  Object.entries(declaration.events)
    .map(([name, event]) => {
      const forms = "members" in event ? (event.members as readonly unknown[]) : [event];
      return {
        name,
        final: Schema.resolveAnnotations(event)?.final === true,
        forms: forms
          .map((form) =>
            Object.entries((form as { fields: Record<string, Schema.Top> }).fields)
              .map(([field, { ast }]) => field + ": " + ast._tag)
              .sort()
              .join(", "),
          )
          .sort(),
      };
    })
    .sort((a, b) => (a.name < b.name ? -1 : 1));
/** The same script while its roles have no program, and once each has one. */
const both = (source: string) => {
  const file = script("one", source, [pick(talker)]);
  const actors = new Map(["x", "y"].map((role) => [role, pick(talker)]));
  return [inspectScript(file), inspectScript({ ...file, actors })] as const;
};
const unknown = { _tag: "unknown" };
// Plants: set the whole open line aside; forget that it is open.
it.prop(
  "joint a script says the same words in the same forms, and has the same faults of its own, while its roles have no program and once they have one",
  {
    drawn: Arbitrary.array(
      Arbitrary.schema(
        Schema.Struct({
          from: Schema.Literals([
            "@s: edited",
            "@s: asked",
            "@t: edited",
            "@x: ended",
            "@y: ended",
            "@x: edited",
          ]),
          to: Schema.Literals(["@x", "@t", "word"]),
          cap: Schema.Literals([
            "",
            " max 1",
            " max 2",
            " max 2 per @x: edited",
            " max 2 per @y: edited",
            " max 1 per @t: edited",
          ]),
          otherwise: Schema.Literals(["@y", "@t", "word"]),
          word: Schema.Literals(["seen", "seen { why: commit }", "seen { why: absent }", "done!"]),
        }),
      ),
      { minLength: 1, maxLength: 4 },
    ),
  },
  ({ drawn }) => {
    const lines = drawn.map(({ from, to, cap, otherwise, word }) => {
      const ended = from.endsWith("ended");
      // A word of a role's own is another law's. Only its ending says the same for every program.
      const said = ended ? word.replace("commit", "reason").replace("done!", "seen") : word;
      const end = (at: string) =>
        at === "word" && from !== "@x: edited"
          ? said
          : at.replace("word", "@t") + (ended ? ".ping" : ".edit { notes: commit }");
      return `${from} -> ${end(to)}${cap && `${cap} then -> ${end(otherwise)}`}`;
    });
    const source = `from . use worker
use @x
use @y
outputs done { commit }
worker as s
worker as t
${lines.join("\n")}
@s: edited -> heard
@s: asked -> heard
@t: edited -> heard
@t: asked -> heard
@t: asked -> done!`;
    const [open, known] = both(source);
    if (Result.isFailure(known) && known.failure.code === "contract") {
      expect(refusal(open).code, source).toBe("contract");
      expect(refusal(open).range, source).toEqual(known.failure.range);
      return;
    }
    const loaded = success(open);
    if (loaded.open.length) expect(loaded.worstCase, source).toEqual(unknown);
    if (Result.isSuccess(known)) expect(wordsOf(loaded), source).toEqual(wordsOf(known.success));
  },
  checks,
);
const steps = (roles: string, outputs: string, body: string) =>
  `from . use worker
use @x
${outputs && `outputs ${outputs}\n`}${roles}
${body}`;
const send = "edit { notes: commit }";
const one = "worker as s";
const two = "worker as s\nworker as t";
const rest = "@t: asked -> asked";
/** What the same lines do once @x has a program, beside the script itself. */
const rows = {
  "a word said after `then` and by another step has both forms": [
    steps(
      one,
      "",
      `@s: edited -> @x.${send} max 3 then -> stuck { why: commit }\n@s: asked -> stuck`,
    ),
    3,
  ],
  "an ending said only after `then`": [
    steps(
      one,
      "stuck { commit }",
      `@s: edited -> @x.${send} max 3 then -> stuck!\n@s: asked -> asked`,
    ),
    3,
  ],
  "an ending said after a limit that a role fills again": [
    steps(
      two,
      "stuck { commit }",
      `@s: edited -> @t.${send} max 3 per @x: edited then -> stuck!\n@s: asked -> asked\n@t: edited -> edited\n${rest}`,
    ),
    undefined,
  ],
  "a fix that reaches its result only through a role": [
    steps(
      "inputs fix s.edit\n" + two,
      "done { commit }",
      `@s: edited -> @x.${send}\n@s: asked -> asked\n@x: edited -> @t.${send}\n@t: edited -> done!\n${rest}`,
    ),
    0,
  ],
  "a loop that an open line's ending stops": [
    steps(
      two,
      "stuck { commit }",
      `@s: edited -> @x.${send} max 3 then -> stuck!\n@s: edited -> @t.${send}\n@t: edited -> @s.${send}\n@s: asked -> asked\n${rest}`,
    ),
    3,
  ],
  "a loop through a role, with a limit": [
    steps(
      one,
      "",
      `@s: edited -> @x.${send} max 3 then -> asked\n@s: asked -> asked\n@x: edited -> @s.${send}`,
    ),
    3,
  ],
  "an ending of a role": [
    steps(one, "", `@s: edited -> seen\n@s: asked -> seen\n@x: ended -> alone`),
    0,
  ],
} as const;
for (const [what, [source, rounds]] of Object.entries(rows))
  it(
    "joint scenario: a script loads with its whole declaration while its role has no program: " +
      what,
    () => {
      const [open, known] = both(source).map(success);
      expect(known!.worstCase).toEqual(rounds === undefined ? unknown : { _tag: "known", rounds });
      expect(wordsOf(open!)).toEqual(wordsOf(known!));
      expect(open!.worstCase).toEqual(unknown);
    },
  );
// Plants: let a refill by a role count as none; give every role with no program one number.
it("joint scenario: two endings of one event clash, or do not, whether or not the programs of the roles are known", () => {
  const head = "use @y\nuse @x\noutputs done { commit }\n        gone { reason }\n";
  const steps = "from . use worker\n" + head + "worker as s\n@s: asked -> heard\n";
  // Each role fills its own limit again, so both lines can end the script on one event.
  const clash = both(`${steps}@s: edited -> done! max 2 per @x: edited then -> heard
@s: edited -> heard max 2 per @y: edited then -> done!
@x: ended -> gone!`);
  for (const result of clash) expect(refusal(result).code).toBe("contract");
  expect(refusal(clash[0]).range).toEqual(refusal(clash[1]).range);
  // Two roles each end once, and one ending is not the other's.
  const apart = both(`${steps}@s: edited -> done!\n@x: ended -> gone!\n@y: ended -> gone!`);
  for (const result of apart) success(result);
});
// Plants: judge a script by its own lines alone, and look one call down and no further.
it.prop(
  "joint no script with a line that nobody filled, in it or in a script it calls at any depth, is judged by its loops, its fix or its rounds, and the same one without is",
  { depth: integer(0, 3), shape: from("loop", "fix", "neither"), open: from("yes", "no") },
  ({ depth, shape, open }) => {
    /** The top script has the shape, and the deepest one has the open line. Each calls the one below it. */
    const inspected = (level: number): ReturnType<typeof inspectScript> => {
      const below = level < depth ? [nestedAs(success(inspected(level + 1)))] : [];
      const mine = level ? "neither" : shape;
      const ends = open === "yes" && level === depth;
      const source = [
        `from . use worker${below.length ? ", callee" + (level + 1) : ""}`,
        ...(ends ? ["use @x"] : []),
        `inputs ${mine === "fix" ? "fix" : "go"} s.edit`,
        ...(mine === "fix" ? ["outputs done { commit }"] : []),
        "worker as s",
        "worker as t",
        ...(below.length ? [`callee${level + 1} as c`, "@c: told -> told"] : []),
        `@s: edited -> ${mine === "loop" ? "@t.edit { notes: commit }" : "told"}`,
        `@t: edited -> ${mine === "loop" ? "@s.edit { notes: commit }" : mine === "fix" ? "done!" : "told"}`,
        ...(ends ? ["@x: edited -> @s.edit { notes: commit }"] : []),
      ];
      return inspectScript(
        script(level ? "callee" + level : "top", source.join("\n"), [pick(worker), ...below]),
      );
    };
    const top = inspected(0);
    if (open === "yes") expect(success(top).worstCase).toEqual(unknown);
    else if (shape === "neither")
      expect(success(top).worstCase).toEqual({ _tag: "known", rounds: 0 });
    else expect(refusal(top).code).toBe(shape === "loop" ? "cycle" : "fix");
  },
  checks,
);
// Plants: let the word through, and look for the word only when no step says it.
it.prop(
  "joint a role's word cannot be the script's own word while its program is unknown, also when a step says the same word",
  {
    event: identifier,
    own: identifier,
    form: from("event", "ending", "after a limit", "with fields"),
    beside: from("nothing", "above", "below"),
    role: identifier,
  },
  ({ event, own, form, beside, role }) => {
    const ends = form === "ending";
    const written = {
      event: `@${role}: ${event} -> ${own}`,
      ending: `@${role}: ${event} -> ${own}!`,
      "after a limit": `@${role}: ${event} -> @s.edit { notes: commit } max 1 then -> ${own}`,
      "with fields": `@${role}: ${event} -> ${own} { commit: hash }`,
    }[form];
    const step = `@w: edited -> ${own}${ends ? "!" : ""}`;
    const body = { nothing: [written], above: [step, written], below: [written, step] }[beside];
    const file = script(
      "reader",
      `from . use worker, sink
use @${role}
${ends ? `outputs ${own} { commit }\n` : ""}${beside === "nothing" ? "" : "worker as w\n"}sink as s
${body.join("\n")}`,
      [pick(worker), pick(sink)],
    );
    const fault = refusal(inspectScript(file));
    expect(fault.code).toBe("contract");
    expect(fault.range.start).toBeGreaterThanOrEqual(file.source.indexOf(written));
    expect(fault.range.end).toBeLessThanOrEqual(file.source.indexOf(written) + written.length);
    expect(fault.explanation).toBe(
      `"${own}" cannot be a word of this script, because what @${role} says with it is known only when a job starts. Send it to a step, and let the step say it.`,
    );
  },
  checks,
);
it("joint scenario: the way out of that refusal loads, and `ended` needs no way out", () => {
  const file = script(
    "reader",
    `from . use worker
use @x
worker as w
@x: synced -> @w.edit { notes: commit }
@w: edited -> synced
@x: ended -> alone`,
    [pick(worker)],
  );
  const { declaration, open } = success(inspectScript(file));
  expect(Object.keys(declaration.events).sort()).toEqual(["alone", "synced"]);
  expect(open.map((range) => text(file, range))).toEqual(
    file.source.split("\n").filter((line) => line.startsWith("@x")),
  );
});
it("joint scenario: a script that calls one with an open line loads, and nobody has filled that line until a step does", () => {
  const reader = nested(
    script(
      "reader",
      "from . use sink\nuse @a\nsink as s\n@a: edited -> @s.edit { notes: commit }",
      [pick(sink)],
    ),
  );
  for (const [call, left] of [
    ["reader as r", 1],
    ["use @x\nreader with { a: @x } as r", 1],
    ["worker as p\nreader with { a: @p } as r\n@p: edited -> heard", 0],
  ] as const) {
    const { open, paths, worstCase } = success(
      inspectScript(script("host", "from . use reader, worker\n" + call, [reader, pick(worker)])),
    );
    // The line stays the called script's own.
    expect(open, call).toEqual([]);
    expect(paths.slots.flatMap(({ paths }) => paths?.open ?? [])).toHaveLength(left);
    expect(worstCase, call).toEqual(left ? unknown : { _tag: "known", rounds: 0 });
  }
});
const link = "@a: edited -> @b.edit { notes: commit }";
// Plants: look for an open line and not for one that nobody filled; look only one call down; judge the called script's lines with another step.
for (const [fills, code] of [
  ["one step for both roles", "cycle"],
  ["a step for each role", undefined],
] as const)
  for (const left of ["no role", "a role of the caller", "a role of the called script"] as const)
    it.prop(
      `joint a script whose own steps fill what its lines name is judged when it loads, however far down the line is, and one that leaves a role open is \`unknown\` until a start fills that too: ${fills}, ${left} left open`,
      { depth: integer(0, 3), twice: from("no", "yes") },
      ({ depth, twice }) => {
        const named = left === "a role of the called script" ? ["a", "b", "c"] : ["a", "b"];
        const uses = named.map((role) => `use @${role}\n`).join("");
        const own = named.length > 2 ? "\nsink as s\n@c: edited -> @s.edit { notes: commit }" : "";
        let below = nested(script("leaf", `from . use sink\n${uses}${link}${own}`, [pick(sink)]));
        // Each of these only hands its roles on.
        for (let level = 0; level < depth; level++) {
          const { name } = below.declaration;
          const hands = named.map((role) => `${role}: @${role}`).join(", ");
          const source = `from . use ${name}\n${uses}${name} with { ${hands} } as i`;
          below = nested(script("hands" + level, source, [below]));
        }
        const { name } = below.declaration;
        const b = code ? "p" : "q";
        const call = (as: string) =>
          `${name} with { a: @p, b: @${b}${named.length > 2 ? ", c: @x" : ""} } as ${as}\n`;
        const top = script(
          "top",
          `from . use ${name}, worker, sink
${left === "no role" ? "" : "use @x\n"}worker as p
worker as q
sink as t
${call("i")}${twice === "yes" ? call("j") : ""}@p: edited -> seen
@q: edited -> seen
${left === "a role of the caller" ? "@x: edited -> @t.edit { notes: commit }" : ""}`,
          [below, pick(worker), pick(sink)],
        );
        const loaded = inspectScript(top);
        if (left === "no role") {
          if (code) expect(refusal(loaded).code).toBe(code);
          else expect(success(loaded).worstCase).toEqual({ _tag: "known", rounds: 0 });
          return;
        }
        const { worstCase, paths } = success(loaded);
        expect(worstCase).toEqual(unknown);
        // A start says which process `@x` is, and then the whole job can be judged.
        const lines = success(linesWith(paths, new Map([["x", pick(worker)]])));
        const judged = checkPaths(lines, { bindings: new Map([["x", "outside"]]) });
        if (code) expect(refusal(judged).code).toBe(code);
        else expect(success(judged).worstCase).toEqual({ _tag: "known", rounds: 0 });
      },
      checks,
    );
it("joint a shadowed actor role leaves an owned fix reachable and a disconnected fix refused", () => {
  const child = nested(
    script(
      "child",
      `from . use worker, sink
use @a
inputs fix w.edit
       store s.edit
worker as w
sink as s
@w: edited -> pushed`,
      [pick(worker), pick(sink)],
      ["a"],
    ),
  );
  const call = (input: string) =>
    script(
      "start",
      `from . use child
use @x
inputs fix c.${input}
child with { a: @x } as c
@c: pushed -> pushed`,
      [child],
      ["x"],
    );
  expect(success(checkScript(call("fix"), {})).uses.at(-1)?.role).toBe("x");
  expect(refusal(inspectScript(call("store"))).code).toBe("fix");
});
it("joint a notice and an ending from the same selected turn spend both limits under an alias", () => {
  const child = nested(
    script(
      "child",
      `from . use worker
use @a
inputs go w.edit
outputs closed { commit }
worker as w
@w: edited -> notice
@w: edited -> closed!`,
      [pick(worker)],
      ["a"],
    ),
  );
  const call = script(
    "start",
    `from . use child, sink
use @x
inputs go c.go
child with { a: @x } as c
sink as s
@c: notice -> @s.edit { notes: commit } max 1 then -> seen
@c: closed -> @s.edit { notes: commit } max 1 then -> seen`,
    [child, pick(sink)],
    ["x"],
  );
  const plan = success(checkScript(call, {}));
  expect(plan.worstCase).toEqual({ _tag: "known", rounds: 2 });
  for (const remaining of [0, 1])
    expect(
      success(checkPaths(plan.paths, { counts: [{ path: [], line: 0, remaining }] })).worstCase,
    ).toEqual({ _tag: "known", rounds: 1 + remaining });
});
const same = Process.Id.make("00000000-0000-4000-8000-000000000001");
const other = Process.Id.make("00000000-0000-4000-8000-000000000002");
const supplied = (a: Choice) => (names: string[]) => new Map(names.map((name) => [name, a]));
const pair = (equal: boolean) =>
  new Map([
    ["x", same],
    ["y", equal ? same : other],
  ]);
it("joint a terminal reply in a called script leaves no live fix through the same role", () => {
  const target = nested(
    script(
      "target",
      `from . use worker
inputs start left.edit
       finish right.edit
outputs finished { commit }
worker as left
worker as right
@left: edited -> finished!
@right: edited -> reported`,
      [pick(worker)],
    ),
  );
  const roles = supplied(target);
  const child = nested({
    ...script(
      "callee",
      `from . use worker
use @a
use @b
inputs fix first.edit
outputs done { commit }
worker as first
worker as relay
@first: edited -> @a.start { notes: commit }
@a: finished -> @relay.edit { notes: commit }
@relay: edited -> @b.finish { notes: commit }
@b: reported -> done!`,
      [pick(worker)],
    ),
    actors: roles(["a", "b"]),
  });
  const plan = success(
    inspectScript({
      ...script(
        "top",
        `from . use callee
use @x
use @y
inputs fix t.fix
outputs done { commit }
callee with { a: @x, b: @y } as t
@t: done -> done!`,
        [child],
      ),
      actors: roles(["x", "y"]),
    }),
  );
  success(checkPaths(plan.paths, { bindings: pair(false) }));
  expect(refusal(checkPaths(plan.paths, { bindings: pair(true) })).code).toBe("fix");
});
it("joint an answer to one called script's question leaves the question on the same line of another open", () => {
  const child = nested(
    script(
      "child",
      `from . use worker
inputs go w.edit
       reply v.edit
worker as w
worker as v
@w: edited -> ? -> @v.edit
@v: edited -> told`,
      [pick(worker)],
    ),
  );
  const { paths } = success(
    inspectScript(
      script(
        "host",
        `from . use child
inputs one a.go
       two b.go
       reply a.reply
       again b.reply
child as a
child as b
@a: told -> @a.go { notes: commit }
@b: told -> seen`,
        [child],
      ),
    ),
  );
  const answered = (...at: readonly number[]) =>
    checkPaths(paths, { canAnswer: (q) => at.includes(q.path[0]!) });
  success(answered());
  // Only the first step is asked again after its answer.
  expect(refusal(answered(0)).code).toBe("cycle");
  success(answered(1));
});
it("joint saved allowances follow the caller's role, not the name in each callee", () => {
  const target = nested(
    script(
      "target",
      `from . use worker, sink
worker as first
sink as archive
@first: edited -> @archive.edit { notes: commit } max 1 then -> done`,
      [pick(worker), pick(sink)],
    ),
  );
  const roles = supplied(target);
  const listener = nested({
    ...script("listener", "use @a\n@a: done -> seen", []),
    actors: roles(["a"]),
  });
  const plan = success(
    inspectScript({
      ...script(
        "top",
        `from . use listener
use @x
use @y
listener with { a: @x } as left
listener with { a: @y } as right
@left: seen -> seen
@right: seen -> seen`,
        [listener],
      ),
      actors: roles(["x", "y"]),
    }),
  );
  const counts = [{ path: [0, 0], line: 0, remaining: 0 }];
  for (const equal of [true, false]) {
    const result = success(checkPaths(plan.paths, { bindings: pair(equal), counts }));
    expect(result.worstCase).toEqual({ _tag: "known", rounds: equal ? 0 : 1 });
  }
});
it("joint rebinding both sides of a child route to the same owned step also needs a limit", () => {
  const file = script(
    "host",
    `from . use worker, inner
worker as owned
inner with { a: @owned, b: @owned } as step
@owned: edited -> seen`,
    [pick(worker), inner],
  );
  expect(refusal(inspectScript(file)).code).toBe("cycle");
});
it("joint provider selected by the caller must declare the event read by the child", () => {
  const reader = nested(script("reader", "use @a\n@a: edited -> seen", [], ["a"]));
  const call = (provider: Program.Declaration) => ({
    ...script(
      "host",
      `from . use reader
use @x
reader with { a: @x } as r
@r: seen -> seen`,
      [reader],
    ),
    actors: new Map([["x", pick(provider)]]),
  });
  success(checkScript(call(worker), {}));
  expect(refusal(checkScript(call(sink), {})).code).toBe("contract");
});
it("joint a compatible alternate provider works but missing input, finality and refill mismatches do not", () => {
  const empty = Program.make("empty", { ...blank, inputs: {} });
  const late = Program.make("late", {
    ...blank,
    events: { edited: blank.events.edited.annotate({ final: true }) },
  });
  const alternate = Program.make("alternate", blank);
  const call = (source: string, provider: Program.Declaration) => {
    const reader = nested(
      script("reader", "from . use worker\nuse @a\nworker as w\n" + source, [pick(worker)], ["a"]),
    );
    return checkScript(
      {
        ...script(
          "host",
          `from . use reader
use @x
reader with { a: @x } as r
@r: seen -> seen`,
          [reader],
        ),
        actors: new Map([["x", pick(provider)]]),
      },
      {},
    );
  };
  for (const [source, bad] of [
    ["@w: edited -> @a.edit { notes: commit } max 1 then -> seen", empty],
    ["@w: edited -> seen\n@a: edited -> seen", late],
    ["@w: edited -> seen max 1 per @a: edited then -> seen", sink],
    // This program says its event once, so it cannot fill the cap again as the project's does.
    ["@w: edited -> seen max 1 per @a: edited then -> seen", late],
  ] as const) {
    success(call(source, alternate));
    expect(refusal(call(source, bad)).code).toBe("contract");
  }
});

it("joint a loop that only a rebinding makes needs a limit", () => {
  const sends = nested(
    script(
      "sends",
      `from . use worker
use @a
inputs go own.edit
worker as own
@own: edited -> @a.edit { notes: commit }`,
      [pick(worker)],
      ["a"],
    ),
  );
  const call = (binding: string) =>
    script(
      "host",
      `from . use worker, sends
worker as mine
sends${binding} as job
@mine: edited -> @job.go { notes: commit }`,
      [pick(worker), sends],
      ["a"],
    );
  success(inspectScript(call("")));
  expect(refusal(inspectScript(call(" with { a: @mine }"))).code).toBe("cycle");
});

// A role can be given a script. That script has roles of its own, which whoever started it filled.
const relay = nested(script("relay", "use @changes\n@changes: edited -> seen", [], ["changes"]));
const quiet = nested(
  script(
    "quiet",
    "from . use worker\nuse @changes\nworker as w\n@w: edited -> seen",
    [pick(worker)],
    ["changes"],
  ),
);
const calls = (helper: Choice) => ({
  ...script("top", "use @helper\nuse @changes\n@helper: seen -> @changes.edit { notes: why }", []),
  actors: new Map([
    ["helper", helper],
    ["changes", pick(worker)],
  ]),
});
const spoken = (choice: Choice) => {
  const file = calls(choice);
  return { ...file, source: file.source.replace(" { notes: why }", " { notes: commit }") };
};
it("joint a given script's own role is not the caller's role of the same name", () => {
  // One name for both would close a loop: `@changes` answers `relay`, whose word goes back to `@changes`.
  success(inspectScript(spoken(relay)));
});
it("joint a launch refuses an edge on a role it cannot name, and only such an edge", () => {
  const bindings = new Map([
    ["helper", same],
    ["changes", other],
  ]);
  const { paths } = success(inspectScript(spoken(relay)));
  const unknown = refusal(checkPaths(paths, { bindings }));
  expect(unknown.code).toBe("binding");
  expect(unknown.explanation).toContain("@changes");
  // `quiet` declares the same role, and no edge touches it.
  success(checkPaths(success(inspectScript(spoken(quiet))).paths, { bindings }));
  // The launch's own roles must be given too.
  const missing = refusal(
    checkPaths(success(inspectScript(spoken(quiet))).paths, {
      bindings: new Map([["helper", same]]),
    }),
  );
  expect(missing.code).toBe("binding");
});
it("joint a script lent from an earlier step keeps the roles that step was given", () => {
  const listener = nested({
    ...script("listener", "use @a\nuse @b\n@a: seen -> @b.edit { notes: commit }", []),
    actors: new Map([
      ["a", relay],
      ["b", pick(worker)],
    ]),
  });
  const host = (b: string) => ({
    ...script(
      "host",
      `from . use relay, listener
use @x
use @y
relay with { changes: @x } as r
listener with { a: @r, b: @${b} } as l
@r: seen -> seen`,
      [relay, listener],
      ["x", "y"],
    ),
  });
  const { paths } = success(inspectScript(host("y")));
  success(checkPaths(paths, { bindings: pair(false) }));
  expect(refusal(checkPaths(paths, { bindings: pair(true) })).code).toBe("cycle");
  expect(refusal(inspectScript(host("x"))).code).toBe("cycle");
  // A saved count two roles away belongs to the process the earlier step was given.
  const capped = nested(
    script(
      "capped",
      `from . use worker, sink
worker as w
sink as s
@w: edited -> edited
@w: edited -> @s.edit { notes: commit } max 3 then -> seen`,
      [pick(worker), pick(sink)],
    ),
  );
  const limited = {
    ...host("y"),
    actors: new Map([
      ["x", capped],
      ["y", pick(worker)],
    ]),
  };
  const counts = [{ path: [1, 0, 0], line: 1, remaining: 1 }];
  const { worstCase } = success(checkPaths(success(inspectScript(limited)).paths, { counts }));
  expect(worstCase).toEqual({ _tag: "known", rounds: 1 });
});
it("joint the total counts the process `with` chose, not the project's", () => {
  const caller = (name: string, count: number) =>
    nested(
      script(
        name,
        `from . use worker, sink
inputs edit w.edit
worker as w
sink as s
@w: edited -> edited
@w: edited -> @s.edit { notes: commit } max ${count} then -> seen`,
        [pick(worker), pick(sink)],
      ),
    );
  const [project, chosen] = [caller("project", 2), caller("chosen", 5)];
  const reader = nested({
    ...script("reader", "use @a\n@a: edited -> heard", []),
    actors: new Map([["a", project]]),
  });
  const host = (line: string, uses = "") => ({
    ...script(
      "host",
      `from . use reader, chosen\n${uses}${line}\n@c: seen -> seen\n@c: edited -> edited\n@r: heard -> heard`,
      [reader, chosen],
    ),
    actors: new Map([
      ["a", project],
      ["x", chosen],
    ]),
  });
  const total = (file: ScriptFile) => success(checkScript(file, {})).worstCase;
  const known = (rounds: number) => ({ _tag: "known", rounds });
  expect(total(host("reader as r\nchosen as c"))).toEqual(known(7));
  expect(total(host("chosen as c\nreader with { a: @c } as r"))).toEqual(known(5));
  expect(total(host("chosen as c\nreader with { a: @x } as r", "use @x\n"))).toEqual(known(10));
});
it("joint a fix is followed through the process `with` chose, and shown only if that one can answer in time", () => {
  const both = Program.make("both", {
    ...blank,
    events: {
      ...blank.events,
      closed: Schema.Struct({ commit: Schema.String }).annotate({ final: true }),
    },
  });
  const actors = (...names: string[]) => new Map(names.map((name) => [name, pick(both)]));
  // The reply passes this script's own step, then waits at whichever process `b` is.
  const child = nested({
    ...script(
      "child",
      `from . use worker
use @a
use @b
inputs go w.edit
outputs done { commit }
worker as w
@w: edited -> @b.edit { notes: commit }
@a: edited -> x
@b: edited -> told
@b: closed -> told
@b: closed -> done!`,
      [pick(worker)],
    ),
    actors: actors("a", "b"),
  });
  // `told` gets through once the cap is spent, and `x` fills it again. One process that is both `a` and `b` says `x` first
  // whenever it is edited, so only its close gets through, and that ends the child the fix came by.
  const call = (steps: string, a: string, b: string) => `from . use child, both, sink
${steps}
child with { a: @${a}, b: @${b} } as c
sink as s
@c: done -> seen
@c: x -> @s.edit { notes: commit }
@c: told -> @s.edit { notes: commit } max 1 per @c: x then -> pushed
${["x", "y"].map((step) => `@${step}: edited -> seen\n@${step}: closed -> seen`).join("\n")}`;
  const choices = [child, pick(both), pick(sink)];
  const notShown = "The check could not show that this fix reaches its promised result.";
  const owned = (b: string) =>
    inspectScript(script("start", call("inputs fix c.go\nboth as x\nboth as y", "x", b), choices));
  success(owned("y"));
  expect(refusal(owned("x"))).toMatchObject({ code: "fix", explanation: notShown });
  // The same two processes, named only when it starts.
  const open = success(
    inspectScript({
      ...script("start", call("use @x\nuse @y\ninputs fix c.go", "x", "y"), choices),
      actors: actors("x", "y"),
    }),
  );
  success(checkPaths(open.paths, { bindings: pair(false) }));
  expect(refusal(checkPaths(open.paths, { bindings: pair(true) }))).toMatchObject({
    code: "fix",
    explanation: notShown,
  });
});
