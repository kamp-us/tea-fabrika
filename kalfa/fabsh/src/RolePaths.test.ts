import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Schema } from "effect";

import { checkPaths, checkScript, inspectScript, type ScriptFile } from "./index.ts";
import { refusal, success } from "./Line.test-support.ts";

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
const nested = (file: ScriptFile) => {
  const { declaration, paths, uses } = success(inspectScript(file));
  return { ...pick(declaration), paths, uses };
};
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
it("joint an open role with no selected declaration cannot be used as a source", () => {
  expect(refusal(inspectScript(script("absent", "use @a\n@a: edited -> x", []))).code).toBe(
    "contract",
  );
});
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
