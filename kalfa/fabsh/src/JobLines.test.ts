import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Arbitrary, Result, Schema } from "effect";

import {
  allWork,
  checkPaths,
  inspectScript,
  linesWith,
  rolesNeeded,
  type ScriptFile,
} from "./index.ts";
import { checks, from, integer, refusal, success } from "./Line.test-support.ts";

type Choice = ScriptFile["programs"] extends ReadonlyMap<string, infer C> ? C : never;
type Paths = NonNullable<Choice["paths"]>;
const Update = Schema.Struct({ update: Schema.Int });
const input = (schema: Program.Declaration["inputs"][string]) => schema.annotate({ actions: [] });
const program = (
  name: string,
  inputs: Program.Declaration["inputs"],
  events: Program.Declaration["events"],
) =>
  Program.make(name, {
    args: {},
    inputs,
    events,
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
const pick = (declaration: Program.Declaration, paths?: Paths): Choice => ({
  declaration,
  version: "v1",
  registration: "/sample/" + declaration.name,
  room: "sample",
  ...(paths ? { paths } : {}),
});
const log = pick(program("log", { confirm: input(Update) }, {}));
const relay = pick(program("relay", { pass: input(Update) }, { passed: Update }));
/** Programs for one role. They say the same word with other fields, take the same word with others, or lack one. */
const providers = {
  plain: program("board", { apply: input(Update) }, { synced: Update, failed: Update }),
  more: program(
    "board",
    { apply: input(Update) },
    { synced: Schema.Struct({ update: Schema.Int, by: Schema.String }), failed: Update },
  ),
  text: program(
    "board",
    { apply: input(Update) },
    { synced: Schema.Struct({ update: Schema.String }), failed: Update },
  ),
  wants: program(
    "board",
    { apply: input(Schema.Struct({ update: Schema.Int, by: Schema.String })) },
    { synced: Update, failed: Update },
  ),
  mute: program("board", { apply: input(Update) }, { failed: Update }),
  deaf: program("board", {}, { synced: Update, failed: Update }),
};
type Kind = keyof typeof providers;
const kinds = Object.keys(providers) as [Kind, ...Kind[]];
const kind = from(...kinds);
const other = kinds.filter((one) => one !== "plain") as [Kind, ...Kind[]];

const file = (
  name: string,
  source: string,
  choices: readonly Choice[],
  roles: Readonly<Record<string, Choice>>,
): ScriptFile => ({
  name,
  source,
  handle: { path: "/sample/" + name, revision: "v1" },
  programs: new Map(choices.map((one) => [one.declaration.name, one])),
  actors: new Map(Object.entries(roles)),
});
const given = (roles: Readonly<Record<string, Kind>>) =>
  Object.fromEntries(Object.entries(roles).map(([role, one]) => [role, pick(providers[one])]));
const asMap = (roles: Readonly<Record<string, Kind>>) => new Map(Object.entries(given(roles)));
const load = (source: ScriptFile) => {
  const { declaration, paths, uses } = success(inspectScript(source));
  return { ...pick(declaration, paths), uses };
};
/** What a check says of these lines, or why it refuses them. */
const told = (result: Result.Result<Pick<Paths, "routes" | "inputs" | "questions">, unknown>) =>
  Result.map(result, ({ routes, inputs, questions }) => ({
    routes,
    inputs: [...inputs],
    questions,
  }));

const own = `from . use log, relay
use @x
use @y
log as log
relay as r
@r: passed -> heard
`;
/** Every place where a line can name a role. */
const lines = [
  "@x: synced -> @log.confirm",
  "@x: synced -> @log.confirm { update: update }",
  "@x: synced -> @r.pass",
  "@r: passed -> @x.apply",
  "@x: synced -> @y.apply",
  "@x: ended -> alone",
  "@x: synced -> @log.confirm max 2 then -> @y.apply",
  "@r: passed -> @log.confirm max 2 per @x: synced then -> @x.apply",
  "@x: synced -> @x.apply max 2 then -> @log.confirm",
] as const;
const line = Arbitrary.map(integer(0, lines.length - 1), (at) => lines[at]!);

// Plants: keep the program the script was loaded with; or read one role with the program of the other.
it.prop(
  "a job's lines are what the file's own check makes of them with that job's programs, or are refused in its words at its place",
  { line, x: kind, y: kind },
  ({ line, x, y }) => {
    const text = own + line;
    const loaded = success(
      inspectScript(file("one", text, [log, relay], given({ x: "plain", y: "plain" }))),
    );
    const direct = inspectScript(file("one", text, [log, relay], given({ x, y })));
    const job = linesWith(loaded.paths, asMap({ x, y }));
    expect(told(job)).toEqual(told(direct));
    if (Result.isSuccess(job) && Result.isSuccess(direct))
      expect(success(checkPaths(job.success)).worstCase).toEqual(direct.success.worstCase);
  },
  checks,
);

const middle = `from . use inner
use @y
inner with { x: @y } as step
@step: heard -> heard
@step: alone -> alone`;
/** Three scripts deep. The line on the borrowed process is in the innermost one, under another name in each. */
const deep = (line: string) => {
  const inner = load(
    file(
      "inner",
      `from . use log, relay
use @x
log as log
relay as r
@r: passed -> heard
@x: ended -> alone
${line}`,
      [log, relay],
      given({ x: "plain" }),
    ),
  );
  const mid = load(file("middle", middle, [inner], given({ y: "plain" })));
  return { inner, mid };
};
// Plant: read a called script's lines with the program it was loaded with.
it.prop(
  "a line deep in a called script is read with the program the outermost start gave, and refused at that line of that script",
  { kind, line: from("@x: synced -> @log.confirm", "@r: passed -> @x.apply") },
  ({ kind, line }) => {
    const { inner, mid } = deep(line);
    const outer = success(
      inspectScript(
        file(
          "outer",
          "from . use middle\nuse @z\nmiddle with { y: @z } as m\n@m: heard -> heard\n@m: alone -> alone",
          [mid],
          given({ z: "plain" }),
        ),
      ),
    );
    const alone = linesWith(inner.paths!, asMap({ x: kind }));
    const job = linesWith(outer.paths, asMap({ z: kind }));
    expect(Result.isSuccess(job)).toBe(Result.isSuccess(alone));
    if (Result.isFailure(job)) {
      expect(job.failure).toEqual(refusal(alone));
      expect(job.failure.range.source?.path).toBe("/sample/inner");
      return;
    }
    const found = job.success.slots[0]!.paths!.slots[0]!.paths!;
    expect(told(Result.succeed(found))).toEqual(told(alone));
  },
  checks,
);

// Plant: look only at what the outermost start gave.
it.prop(
  "a role that the caller fills with its own step is read with that step's program",
  { mine: from("fits", "not"), line: from("@x: passed -> @log.confirm", "@r: passed -> @x.pass") },
  ({ mine, line }) => {
    const strange = pick(
      program(
        "strange",
        { pass: input(Schema.Struct({ update: Schema.String })) },
        { passed: Schema.Struct({ update: Schema.String }) },
      ),
    );
    // Alike, but not the one the called script was loaded with.
    const twin = pick(program("twin", { pass: input(Update) }, { passed: Update }));
    const step = mine === "fits" ? twin : strange;
    const called = load(
      file(
        "called",
        `from . use log, relay\nuse @x\nlog as log\nrelay as r\n@r: passed -> heard\n${line}`,
        [log, relay],
        { x: relay },
      ),
    );
    const name = step.declaration.name;
    const outer = inspectScript(
      file(
        "outer",
        `from . use called, ${name}\n${name} as own\ncalled with { x: @own } as c\n@own: passed -> said\n@c: heard -> heard`,
        [called, step],
        {},
      ),
    );
    // A file's check refuses it already, as long as the called script was loaded with a program.
    if (mine === "not") {
      expect(refusal(outer).code).toBe("contract");
      return;
    }
    const { paths } = success(outer);
    expect([...rolesNeeded(paths)]).toEqual([]);
    const job = success(linesWith(paths, new Map()));
    expect(job.slots[1]!.paths!.roles[0]!.declaration).toBe(step.declaration);
  },
  checks,
);

// Plant: fall back to the program the script was loaded with.
it.prop(
  "a start that does not say who a role is, is refused at the first line that needs it, however deep, and never read with a guess",
  { line, deepLine: from("@x: synced -> @log.confirm", "@r: passed -> @x.apply") },
  ({ line, deepLine }) => {
    const plan = success(
      inspectScript(file("one", own + line, [log, relay], given({ x: "plain", y: "plain" }))),
    );
    const fault = refusal(linesWith(plan.paths, asMap({ y: "plain" })));
    expect(fault).toMatchObject({ code: "binding" });
    expect(fault.explanation).toContain('"@x"');
    expect((own + line).slice(fault.range.start, fault.range.end)).toBe(line);
    const { mid } = deep(deepLine);
    const below = refusal(linesWith(mid.paths!, new Map()));
    expect(below).toMatchObject({ code: "binding" });
    expect(below.explanation).toContain('"@y"');
    expect(below.range.source?.path).toBe("/sample/inner");
  },
  checks,
);

// Plant: write a job's lines over the script's own.
it.prop(
  "one script serves jobs with different programs, in any order, and stays the script it was",
  { kinds: Arbitrary.array(kind, { minLength: 2, maxLength: 5 }), line },
  ({ kinds, line }) => {
    const text = own + line;
    const choice = load(file("one", text, [log, relay], given({ x: "plain", y: "plain" })));
    const before = told(Result.succeed(choice.paths!));
    for (const one of [...kinds, ...kinds.toReversed()]) {
      const roles = { x: one, y: "plain" } as const;
      const direct = inspectScript(file("one", text, [log, relay], given(roles)));
      const job = linesWith(choice.paths!, asMap(roles));
      expect(told(job)).toEqual(told(direct));
      expect(told(Result.succeed(choice.paths!))).toEqual(before);
      if (Result.isFailure(job)) continue;
      // A room's lines name the running script, with the lines of that job.
      const room = file("room", "use @p0\n@p0: heard -> heard", [], {
        p0: { ...choice, paths: job.success },
      });
      success(inspectScript(room));
      const wrong = { ...log, paths: job.success };
      expect(refusal(inspectScript({ ...room, actors: new Map([["p0", wrong]]) })).code).toBe(
        "contract",
      );
    }
  },
  checks,
);

it.prop(
  "a script without a line on a role is the same for every job",
  { one: from(...other) },
  ({ one }) => {
    const plan = success(
      inspectScript(file("one", own.trim(), [log, relay], given({ x: "plain", y: "plain" }))),
    );
    expect([...rolesNeeded(plan.paths)]).toEqual([]);
    expect(success(linesWith(plan.paths, asMap({ x: one })))).toBe(plan.paths);
  },
  checks,
);

// Plants: read them again all the same; or take one program, one version or the lines of a running script for another.
it.prop(
  "lines that were loaded with the very programs of a job are not read again, here and in a script it calls, and those of any other are",
  {
    where: from("here", "below"),
    kind,
    first: from("plain", "more", "mute"),
    second: from("plain", "more", "mute"),
  },
  ({ where, kind, first, second }) => {
    const below = where === "below";
    const holds = file(
      "holds",
      "from . use relay\nuse @h\nrelay as r\n@r: passed -> synced\n@h: failed -> failed",
      [relay],
      given({ h: "plain" }),
    );
    const { declaration, paths } = load(holds);
    /** One script, as the job reads it that was given this program. */
    const running = (one: Kind) => pick(declaration, success(linesWith(paths!, asMap({ h: one }))));
    const plain = pick(providers.plain);
    const again = (loaded: Choice, now: Choice) => {
      const text = "from . use log, relay\nuse @x\nlog as log\nrelay as r\n@r: passed -> heard\n";
      const inner = file("inner", text + "@x: synced -> @log.confirm", [log, relay], { x: loaded });
      const outer = "from . use inner\nuse @x\ninner with { x: @x } as i\n@i: heard -> heard";
      const script = below ? file("outer", outer, [load(inner)], { x: loaded }) : inner;
      const { paths } = success(inspectScript(script));
      const work = allWork();
      const { left } = work;
      const lines = linesWith(paths, new Map([["x", now]]), work);
      const own = Result.map(lines, (all) => (below ? all.slots[0]!.paths! : all).roles[0]!);
      return {
        lines,
        own,
        same: Result.isSuccess(lines) && lines.success === paths,
        took: left - work.left,
      };
    };
    const same = again(plain, { ...plain });
    expect(same.same).toBe(true);
    // One step for each line on a role or program it looks at, and none for a line it reads.
    expect(same.took).toBeLessThanOrEqual(4);
    const other = again(plain, pick(providers[kind]));
    expect(other.same).toBe(kind === "plain");
    const moved = again(plain, { ...plain, version: "v2" });
    expect(success(moved.own).version).toBe("v2");
    const [loaded, now] = [running(first), running(second)];
    const script = again(loaded, now);
    expect(success(script.own).paths).toBe(now.paths);
    expect(script.same).toBe(first === "plain" && second === "plain");
  },
  checks,
);
