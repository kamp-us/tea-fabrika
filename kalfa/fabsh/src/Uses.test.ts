import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Arbitrary, Context, Result, Schema } from "effect";

import { inspectScript, rowOf, serves, type ScriptFile, type Use } from "./index.ts";
import { checks, refusal, success } from "./Line.test-support.ts";

const folder = "/packs/example";
const blank = {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
};
const watch = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Struct({ ticket: Schema.Int }),
  answer: Schema.String,
  events: { updated: Schema.Struct({ head: Schema.String }) },
} as const;
const apply = {
  role: "board",
  path: ["apply"],
  operation: "apply",
  version: "1",
  input: Schema.String,
  answer: Schema.Struct({}),
  events: {},
} as const;
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()("uses/watch") {}
class Board extends Context.Service<Board, Program.Provider<typeof apply>>()("uses/board") {}

const leaves = {
  push: Program.make("push", { ...blank, needs: [{ service: Watch, contract: watch }] as const }),
  sync: Program.make("sync", { ...blank, needs: [{ service: Board, contract: apply }] as const }),
  both: Program.make("both", {
    ...blank,
    needs: [
      { service: Watch, contract: watch },
      { service: Board, contract: apply },
    ] as const,
  }),
  listener: Program.make("listener", { ...blank, provides: [watch, apply] }),
  other: Program.make("other", { ...blank, provides: [watch, apply] }),
};
type Leaf = keyof typeof leaves;
type Selection = ScriptFile["programs"] extends ReadonlyMap<string, infer C> ? C : never;
const select = (name: string, declaration: Program.Declaration, version = "1"): Selection => ({
  declaration,
  version,
  room: "sample",
  registration: folder + "/" + name,
});
const leaf = (name: Leaf) => select(name, leaves[name]);
const host = (program: Leaf = "listener"): ScriptFile["actors"] =>
  new Map(["changes", "board", "alt", "spare"].map((role) => [role, leaf(program)]));

const file = (
  name: string,
  source: string,
  programs: ReadonlyMap<string, Selection>,
  actors = host(),
): ScriptFile => ({
  name,
  source,
  handle: { path: folder + "/" + name, revision: "v-" + name },
  programs,
  actors,
});
const nested = (script: ScriptFile) => {
  const inspected = success(inspectScript(script));
  return {
    ...select(script.name, inspected.declaration, "v-" + script.name),
    uses: inspected.uses,
    paths: inspected.paths,
  };
};
const rows = (script: ScriptFile) => success(inspectScript(script)).uses.map(rowOf);
const plain = Schema.decodeUnknownSync(Schema.Json);
const at = (source: string, range: { start: number; end: number }) =>
  source.slice(range.start, range.end).replace(/^@/u, "");

/** Draws turn into choices one at a time, so a shrunk draw is a smaller tree. */
const cursor = (draws: readonly number[]) => {
  let next = 0;
  return (count: number) => (draws[next++] ?? 0) % count;
};
const Draws = Arbitrary.schema(
  Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 11 }))).check(
    Schema.isMinLength(4),
    Schema.isMaxLength(60),
  ),
);

interface Built {
  readonly script: ScriptFile;
  /** The uses the binding rules give, worked out while the tree is drawn. */
  readonly expected: ReadonlyArray<Use>;
}
const segment = (slot: number, step: string, selected: Selection) => ({
  slot,
  step,
  program: selected.registration,
  version: selected.version,
});

/** A script of one to three levels where each outstanding role is bound to an earlier step, renamed or left. */
function build(pick: (count: number) => number, depth: number, name: string): Built {
  const programs = new Map<string, Selection>();
  const starts: string[] = [];
  const own = new Set<string>();
  const children: Use[] = [];
  const provider = pick(2) === 1;
  if (provider) {
    programs.set("listener", leaf("listener"));
    starts.push("listener as sandbox");
  }
  const count = 1 + pick(3);
  for (let k = 0; k < count; k++) {
    const slot = starts.length;
    const alias = "c" + k;
    let selected: Selection;
    let inner: ReadonlyArray<Use>;
    let program: string;
    if (depth < 3 && pick(2) === 0) {
      const child = build(pick, depth + 1, name + "_" + k);
      program = child.script.name;
      selected = nested(child.script);
      inner = child.expected;
    } else {
      program = (["push", "sync", "both"] as const)[pick(3)]!;
      selected = leaf(program as Leaf);
      inner = Result.getOrThrow(Program.inspect(selected.declaration)).needs.map((contract) => ({
        path: [],
        role: contract.role,
        requirement: { _tag: "operation", role: contract.role, contract: plain(contract) },
        choice: { _tag: "outstanding" },
      }));
    }
    programs.set(program, selected);
    const step = segment(slot, alias, selected);
    const prefixed = inner.map((use) => ({
      ...use,
      path: [step, ...use.path],
      choice:
        use.choice._tag === "step" ? { ...use.choice, at: [step, ...use.choice.at] } : use.choice,
    }));
    const roles = [
      ...new Set(prefixed.filter((u) => u.choice._tag === "outstanding").map((u) => u.role)),
    ];
    const bindings: string[] = [];
    const decided = new Map<string, Partial<Use>>();
    for (const role of roles) {
      const how = pick(3);
      if (how === 1 && provider) {
        bindings.push(role + ": @sandbox");
        decided.set(role, { choice: { _tag: "step", at: [], step: "sandbox" } });
      } else if (how === 2) {
        own.add("alt");
        bindings.push(role + ": @alt");
        decided.set(role, { role: "alt" });
      }
    }
    children.push(
      ...prefixed.map((use) =>
        use.choice._tag === "outstanding" ? { ...use, ...decided.get(use.role) } : use,
      ),
    );
    starts.push(
      program + (bindings.length ? " with { " + bindings.join(", ") + " }" : "") + " as " + alias,
    );
  }
  const owned: Use[] = [...own].map((role) => ({
    path: [],
    role,
    requirement: { _tag: "actor", role, program: folder + "/listener", version: "1" },
    choice: { _tag: "outstanding" },
  }));
  const source = [
    "from . use " + [...programs.keys()].join(", "),
    ...[...own].map((role) => "use @" + role),
    ...starts,
  ].join("\n");
  return { script: file(name, source, programs), expected: [...owned, ...children] };
}

it.prop(
  "W1 a caller's with reaches only the child's outstanding uses, and a chosen use keeps its choice",
  { draws: Draws },
  ({ draws }) => {
    const { script, expected } = build(cursor(draws), 1, "job");
    expect(rows(script)).toEqual(expected);
    // The child's own choices are unchanged at every level.
    for (const use of rows(script))
      if (use.choice._tag === "step")
        expect(use.path.slice(0, use.choice.at.length)).toEqual(use.choice.at);
  },
  checks,
);

it.prop(
  "W1 a caller's with leaves every use its child already chose untouched",
  { draws: Draws },
  ({ draws }) => {
    const { script } = build(cursor(draws), 2, "inner");
    const programs = new Map([
      ...script.programs,
      ["push", leaf("push")],
      ["listener", leaf("listener")],
    ]);
    const source = [
      "from . use " + [...programs.keys()].join(", "),
      ...script.source.split("\n").slice(1),
      "listener as lend",
      "push with { changes: @lend } as pinned",
      "push as loose",
    ].join("\n");
    const inner = nested(file("inner", source, programs));
    const roles = [
      ...new Set(inner.uses.filter((u) => u.choice._tag === "outstanding").map((u) => u.role)),
    ];
    const outer = file(
      "outer",
      "from . use inner, listener\nlistener as sandbox\ninner with { " +
        roles.map((role) => role + ": @sandbox").join(", ") +
        " } as job",
      new Map([
        ["inner", inner],
        ["listener", leaf("listener")],
      ]),
    );
    const step = segment(1, "job", inner);
    expect(rows(outer)).toEqual(
      inner.uses.map(rowOf).map((use) => ({
        ...use,
        path: [step, ...use.path],
        choice:
          use.choice._tag === "step"
            ? { ...use.choice, at: [step, ...use.choice.at] }
            : { _tag: "step", at: [], step: "sandbox" },
      })),
    );
  },
  checks,
);

const Siblings = Arbitrary.schema(
  Schema.Struct({
    calls: Schema.Array(Schema.Literals(["sandbox", "spare", "none"])).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(3),
    ),
  }),
);

it.prop(
  "W2 sibling calls of one program keep separate choices, one per path",
  { draw: Siblings },
  ({ draw }) => {
    const lines = draw.calls.map(
      (how, i) => "push" + (how === "none" ? "" : " with { changes: @" + how + " }") + " as p" + i,
    );
    const provider = "listener as sandbox";
    const source = ["from . use push, listener", "use @spare", provider, ...lines].join("\n");
    const script = file(
      "job",
      source,
      new Map([
        ["push", leaf("push")],
        ["listener", leaf("listener")],
      ]),
    );
    const uses = rows(script).filter((u) => u.requirement._tag === "operation");
    expect(uses).toHaveLength(draw.calls.length);
    for (const [i, how] of draw.calls.entries()) {
      const use = uses.find((u) => u.path[0]?.step === "p" + i)!;
      expect(use.path).toEqual([segment(i + 1, "p" + i, leaf("push"))]);
      expect(use.choice).toEqual(
        how === "sandbox" ? { _tag: "step", at: [], step: "sandbox" } : { _tag: "outstanding" },
      );
      expect(use.role).toBe(how === "spare" ? "spare" : "changes");
    }
  },
  checks,
);

const Broken = Arbitrary.schema(
  Schema.Struct({ off: Schema.Literals(["operation", "version", "input", "answer", "events"]) }),
);
type Off = "operation" | "version" | "input" | "answer" | "events";
/** A provider that matches watch in all but one aspect, so it reaches its own comparison. */
const offBy = (off: Off) =>
  Program.make("broken", {
    ...blank,
    provides: [
      {
        ...watch,
        ...(off === "operation" ? { operation: "watch_other" } : {}),
        ...(off === "version" ? { version: "2" } : {}),
        // A narrower input refuses some of what the need sends.
        ...(off === "input" ? { input: Schema.Struct({ ticket: Schema.Literal(1) }) } : {}),
        // A wider answer may give what the need cannot read.
        ...(off === "answer" ? { answer: Schema.Union([Schema.String, Schema.Int]) } : {}),
        ...(off === "events" ? { events: { updated: Schema.String } } : {}),
      },
    ],
  });

it.prop(
  "W3 a broken nearer binding refuses at its own range, even when an outer binding would serve",
  { draw: Broken },
  ({ draw }) => {
    const source = [
      "from . use push, listener, broken",
      "listener as good",
      "broken as bad",
      "push with { changes: @bad } as publisher",
    ].join("\n");
    const programs = new Map([
      ["push", leaf("push")],
      ["listener", leaf("listener")],
      ["broken", select("broken", offBy(draw.off))],
    ]);
    const inner = file("inner", source, programs);
    const fault = refusal(inspectScript(inner));
    expect(fault.code).toBe("binding");
    expect(fault.expected).toBe(draw.off);
    expect(at(source, fault.range)).toBe("bad");
  },
  checks,
);

const Offers = Arbitrary.schema(
  Schema.Struct({
    off: Schema.Literals([
      "operation",
      "version",
      "input",
      "answer",
      "events",
      "missing-event",
      "none",
      "script",
      "registration",
      "actor-version",
      "exact",
      "wider-input",
      "narrower-answer",
    ]),
  }),
);
const need = (selected: Selection) => {
  const [use] = success(
    inspectScript(file("probe", "from . use push\npush", new Map([["push", selected]]))),
  ).uses;
  return use!;
};

it.prop(
  "W4 serves refuses each one-aspect-off provider and names it, and accepts the exact match, a wider input or a narrower answer",
  { draw: Offers },
  ({ draw }) => {
    const use = need(leaf("push"));
    const actor = success(inspectScript(file("probe", "use @changes", new Map(), host("listener"))))
      .uses[0]!;
    const provider = (declaration: Program.Declaration, version = "1", name = "provider") => ({
      declaration,
      registration: folder + "/" + name,
      version,
    });
    const off = draw.off;
    switch (off) {
      case "operation":
      case "version":
      case "input":
      case "answer":
      case "events":
        expect(serves(use, provider(offBy(off)))).toEqual(Result.fail(off));
        break;
      case "missing-event":
        expect(
          serves(
            use,
            provider(Program.make("p", { ...blank, provides: [{ ...watch, events: {} }] })),
          ),
        ).toEqual(Result.fail("events"));
        break;
      case "none":
        expect(serves(use, provider(Program.make("p", blank)))).toEqual(Result.fail("operation"));
        break;
      case "script": {
        const script = file(
          "wrap",
          "from . use listener\nlistener",
          new Map([["listener", leaf("listener")]]),
        );
        const declaration = success(inspectScript(script)).declaration;
        expect(serves(use, provider(declaration))).toEqual(Result.fail("operation"));
        break;
      }
      case "registration":
        expect(serves(actor, provider(leaves.listener, "1", "other"))).toEqual(
          Result.fail("program"),
        );
        break;
      case "actor-version":
        expect(serves(actor, provider(leaves.listener, "2", "listener"))).toEqual(
          Result.fail("version"),
        );
        break;
      case "exact":
        expect(serves(use, provider(leaves.listener))).toEqual(Result.void);
        expect(serves(actor, provider(leaves.listener, "1", "listener"))).toEqual(Result.void);
        break;
      case "wider-input":
        expect(
          serves(
            use,
            provider(
              Program.make("p", {
                ...blank,
                provides: [{ ...watch, input: Schema.Struct({ ticket: Schema.Number }) }],
              }),
            ),
          ),
        ).toEqual(Result.void);
        break;
      case "narrower-answer":
        expect(
          serves(
            use,
            provider(
              Program.make("p", {
                ...blank,
                provides: [{ ...watch, answer: Schema.Literal("ok") }],
              }),
            ),
          ),
        ).toEqual(Result.void);
        break;
    }
  },
  checks,
);

const Invalid = Arbitrary.schema(
  Schema.Struct({
    kind: Schema.Literals(["unknown", "later", "same", "unused", "repeated"]),
    draws: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 11 }))).check(
      Schema.isMaxLength(30),
    ),
  }),
);

it.prop(
  "W5 an unknown actor, a later or same step, an unused role and a repeated role refuse at the binding",
  { draw: Invalid },
  ({ draw }) => {
    const { script } = build(cursor(draw.draws), 2, "job");
    const binding = {
      unknown: "changes: @nowhere",
      later: "changes: @after",
      same: "changes: @target",
      unused: "spare: @lend",
      repeated: "changes: @lend, changes: @lend",
    }[draw.kind];
    const programs = new Map([
      ...script.programs,
      ["push", leaf("push")],
      ["listener", leaf("listener")],
    ]);
    const lines = script.source.split("\n");
    const source = [
      "from . use " + [...programs.keys()].join(", "),
      ...lines.slice(1),
      "listener as lend",
      "push with { " + binding + " } as target",
      "listener as after",
    ].join("\n");
    const fault = refusal(inspectScript(file("job", source, programs)));
    const line = source.indexOf("push with { ");
    expect(fault.range.start).toBeGreaterThan(line);
    expect(fault.range.end).toBeLessThan(source.indexOf("listener as after"));
    expect(at(source, fault.range)).toBe(
      { unknown: "nowhere", later: "after", same: "target", unused: "spare", repeated: "changes" }[
        draw.kind
      ],
    );
    // A name that nothing here has yet can still be a project's: the refusal says which line to add.
    if (draw.kind === "unknown") expect(fault.explanation).toContain("use @nowhere");
  },
  checks,
);

it.prop(
  "W6 a caller exposes every child's outstanding use, and one role cannot name two programs",
  { draws: Draws, clash: Arbitrary.schema(Schema.Boolean) },
  ({ draws, clash }) => {
    const { script, expected } = build(cursor(draws), 1, "job");
    const inspected = success(inspectScript(script));
    const left = expected.filter((u) => u.choice._tag === "outstanding");
    expect(new Set(inspected.declaration.needs.map((n) => n.contract.role))).toEqual(
      new Set(
        left.flatMap((u) => (u.requirement._tag === "operation" ? [u.requirement.role] : [])),
      ),
    );
    expect(new Set(inspected.actors.keys())).toEqual(
      new Set(left.flatMap((u) => (u.requirement._tag === "actor" ? [u.role] : []))),
    );
    // A child script's own actor that names another program than this script's role of the same name.
    const child = (role: string) =>
      new Map([
        [
          "child",
          nested(file("child", "use @" + role, new Map(), host(clash ? "other" : "listener"))),
        ],
      ]);
    const open = inspectScript(
      file("caller", "from . use child\nuse @alt\nchild as job", child("alt")),
    );
    if (clash) refusal(open);
    else expect(success(open).actors.has("alt")).toBe(true);
    // An explicit binding decides: the role is this script's own, whatever program the child's project named.
    const bound = "from . use child\nuse @alt\nchild with { changes: @alt } as job";
    const chosen = success(inspectScript(file("caller", bound, child("changes"))));
    expect(chosen.actors.get("alt")!.registration).toBe(folder + "/listener");
  },
  checks,
);

it.prop(
  "W7 a with that renames to the script's own use shows the caller role and keeps the leaf role",
  { draw: Arbitrary.schema(Schema.Literals(["push", "sync", "both"])) },
  ({ draw }) => {
    const source = `from . use ${draw}\nuse @alt\n${draw} with { ${draw === "sync" ? "board" : "changes"}: @alt } as step`;
    const uses = rows(file("job", source, new Map([[draw, leaf(draw)]])));
    const renamed = uses.filter((u) => u.requirement._tag === "operation" && u.role === "alt");
    expect(renamed).toHaveLength(1);
    expect(renamed[0]!.requirement.role).toBe(draw === "sync" ? "board" : "changes");
    expect(renamed[0]!.choice).toEqual({ _tag: "outstanding" });
  },
  checks,
);

it.prop(
  "W8 a binding changes no derived argument, input, event or output",
  { draws: Draws },
  ({ draws }) => {
    const { script } = build(cursor(draws), 1, "job");
    const unbound = script.source.replace(/ with \{[^}]*\}/gu, "");
    const bound = success(inspectScript(script)).declaration;
    const plain = success(inspectScript({ ...script, source: unbound })).declaration;
    for (const key of ["args", "inputs", "events", "outputs"] as const)
      expect(Object.keys(bound[key])).toEqual(Object.keys(plain[key]));
  },
  checks,
);

// W9. Plant: accept a child's actor role without comparing the host's actor map, and this is red.
it.prop(
  "W9 a child's actor role refuses when the caller's host names no program, another program or another version for it",
  { version: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 99 }))) },
  ({ version }) => {
    const child = nested(
      file("child", "use @changes\nfrom . use push\npush as p", new Map([["push", leaf("push")]])),
    );
    const caller = (actors: ScriptFile["actors"]) =>
      inspectScript(
        file("caller", "from . use child\nchild as c", new Map([["child", child]]), actors),
      );
    expect([...success(caller(host())).actors.keys()]).toEqual(["changes"]);
    for (const actors of [
      new Map(),
      host("other"),
      new Map([["changes", select("listener", leaves.listener, String(version))]]),
    ])
      expect(Result.isFailure(caller(actors))).toBe(true);
  },
  checks,
);

/** A program that serves `changes` from a caller's own step, and one that serves nothing. */
const sandbox = select("local_listener", Program.make("local_listener", leaves.other), "9");
const request = { args: { request: Schema.Int } };
/** The decision's `watch_request`: a TypeScript program with the need, or a script that also says `use @changes`. */
const requests = {
  native: select(
    "watch_request",
    Program.make("watch_request", { ...blank, ...request, needs: leaves.push.needs }),
  ),
  script: nested(
    file(
      "watch_request",
      "use @changes\nfrom . use watch\nargs --request\nwatch --request $request as w",
      new Map([
        [
          "watch",
          select(
            "watch",
            Program.make("watch", { ...blank, ...request, needs: leaves.push.needs }),
          ),
        ],
      ]),
    ),
  ),
};
const Callee = Arbitrary.schema(Schema.Literals(["native", "script"]));
const chosenOf = (script: ScriptFile, step: string) =>
  rows(script).filter((u) => u.path[0]?.step === step);

// W10. Plant: compare the step with the program the project's `changes` names, and the script half is red.
it.prop(
  "W10 the decision's example: a step of another program supplies @changes to one call of a script or a TypeScript program, and the other call keeps the project's",
  { callee: Callee },
  ({ callee }) => {
    const source = `from . use local_listener, watch_request
local_listener as sandbox
watch_request --request 41 with { changes: @sandbox } as trial
watch_request --request 42 as normal`;
    const programs = new Map([
      ["local_listener", sandbox],
      ["watch_request", requests[callee]],
    ]);
    const script = file("caller", source, programs);
    const trial = chosenOf(script, "trial");
    expect(trial).toHaveLength(callee === "script" ? 2 : 1);
    for (const use of trial) {
      expect(use.choice).toEqual({ _tag: "step", at: [], step: "sandbox" });
      if (use.requirement._tag === "actor")
        expect(use.requirement).toEqual({
          _tag: "actor",
          role: "changes",
          program: sandbox.registration,
          version: "9",
        });
    }
    for (const use of chosenOf(script, "normal")) {
      expect({ role: use.role, choice: use.choice._tag }).toEqual({
        role: "changes",
        choice: "outstanding",
      });
      if (use.requirement._tag === "actor")
        expect(use.requirement.program).toBe(folder + "/listener");
    }
  },
  checks,
);

const Github = Arbitrary.schema(Schema.Literals(["same", "newer", "other"]));

// W11. Plant: keep the callee's own program when a role is bound to the caller's, and it cannot name two programs.
it.prop(
  "W11 the decision's example: a project's @github supplies @changes to one call through the caller's own use, whatever program and version it is",
  { callee: Callee, github: Github },
  ({ callee, github }) => {
    const supplied = {
      same: leaf("listener"),
      newer: select("listener", leaves.listener, "2"),
      other: leaf("other"),
    }[github];
    const source = `from . use watch_request
use @github
watch_request --request 41 with { changes: @github } as trial
watch_request --request 42 as normal`;
    const script = file(
      "caller",
      source,
      new Map([["watch_request", requests[callee]]]),
      new Map([...host(), ["github", supplied]]),
    );
    for (const use of chosenOf(script, "trial")) {
      expect({ role: use.role, choice: use.choice }).toEqual({
        role: "github",
        choice: { _tag: "outstanding" },
      });
      if (use.requirement._tag === "actor")
        expect(use.requirement).toEqual({
          _tag: "actor",
          role: "changes",
          program: supplied.registration,
          version: supplied.version,
        });
    }
    expect(success(inspectScript(script)).actors.get("github")).toEqual(supplied);
  },
  checks,
);

it.prop(
  "W12 sibling calls bound to two different programs keep one each",
  { callee: Callee },
  ({ callee }) => {
    const source = `from . use local_listener, listener, watch_request
local_listener as near
listener as far
watch_request --request 1 with { changes: @near } as one
watch_request --request 2 with { changes: @far } as two`;
    const script = file(
      "caller",
      source,
      new Map([
        ["local_listener", sandbox],
        ["listener", leaf("listener")],
        ["watch_request", requests[callee]],
      ]),
    );
    for (const [step, chosen] of [
      ["one", "near"],
      ["two", "far"],
    ] as const)
      for (const use of chosenOf(script, step))
        expect(use.choice).toEqual({ _tag: "step", at: [], step: chosen });
  },
  checks,
);

// W13. Plants: leave the step or the operation out of the refusal; skip the operation uses of a role whose program the binding decided, and a wrong provider passes.
it.prop(
  "W13 a chosen program that does not serve an operation under the role is refused, from a step or from the caller's own use, though the project's program would serve it",
  { callee: Callee, draw: Broken, from: Arbitrary.schema(Schema.Literals(["step", "use"])) },
  ({ callee, draw, from }) => {
    const broken = select("broken", offBy(draw.off));
    const source =
      from === "step"
        ? "from . use watch_request, broken\nbroken as bad\nwatch_request --request 1 with { changes: @bad }"
        : "from . use watch_request\nuse @bad\nwatch_request --request 1 with { changes: @bad }";
    const fault = refusal(
      inspectScript(
        file(
          "caller",
          source,
          new Map([
            ["watch_request", requests[callee]],
            ["broken", broken],
          ]),
          new Map([...host(), ["bad", broken]]),
        ),
      ),
    );
    expect({ code: fault.code, expected: fault.expected }).toEqual({
      code: "binding",
      expected: draw.off,
    });
    expect(at(source, fault.range)).toBe("bad");
    // It says which step needs which operation, from the script down to the program that declares the need.
    expect(fault.explanation).toContain(
      callee === "script" ? "watch_request > w" : "watch_request",
    );
    expect(fault.explanation).toContain(watch.operation);
  },
  checks,
);

const Supply = Arbitrary.schema(Schema.Literals(["step", "project", "outside", "nobody"]));

// W14. Plant: refuse a `use @role` the project does not name, before the caller's `with` is read.
it.prop(
  "W14 a use @changes the project does not name stays open: a step, the project's @github or a caller further out supplies it, and with nobody it is still open under its own name",
  { supply: Supply, draw: Broken },
  ({ supply, draw }) => {
    const none: ScriptFile["actors"] = new Map();
    const callee = nested(
      file(
        "watch_request",
        "use @changes\nfrom . use push\npush as p",
        new Map([["push", leaf("push")]]),
        none,
      ),
    );
    const source = {
      step: "from . use local_listener, watch_request\nlocal_listener as sandbox\nwatch_request with { changes: @sandbox } as trial",
      project:
        "from . use watch_request\nuse @github\nwatch_request with { changes: @github } as trial",
      outside:
        "from . use watch_request\nuse @github\nwatch_request with { changes: @github } as trial",
      nobody: "from . use watch_request\nwatch_request as trial",
    }[supply];
    const script = file(
      "caller",
      source,
      new Map([
        ["local_listener", sandbox],
        ["watch_request", callee],
      ]),
      supply === "project" ? new Map([["github", leaf("other")]]) : none,
    );
    const programs = (uses: ReadonlyArray<Use>) =>
      uses.flatMap((u) => (u.requirement._tag === "actor" ? [u.requirement.program] : []));
    const uses = chosenOf(script, "trial");
    expect(uses).toHaveLength(2);
    const role = supply === "nobody" || supply === "step" ? "changes" : "github";
    for (const use of uses) {
      expect(use.role).toBe(role);
      expect(use.choice).toEqual(
        supply === "step" ? { _tag: "step", at: [], step: "sandbox" } : { _tag: "outstanding" },
      );
    }
    expect(programs(uses)).toEqual([
      supply === "step"
        ? sandbox.registration
        : supply === "project"
          ? folder + "/other"
          : undefined,
    ]);
    if (supply !== "outside" && supply !== "nobody") return;
    // One more caller out: its step decides both, and still has to serve the operation.
    const outer = (provider: Selection) =>
      inspectScript(
        file(
          "top",
          `from . use provider, caller\nprovider as near\ncaller with { ${role}: @near } as job`,
          new Map([
            ["provider", provider],
            ["caller", nested(script)],
          ]),
          none,
        ),
      );
    const serving = select("provider", Program.make("provider", leaves.other));
    const chosen = success(outer(serving)).uses.filter((u) => u.path[0]?.step === "job");
    expect(chosen.map((u) => u.choice)).toEqual(
      chosen.map(() => ({ _tag: "step", at: [], step: "near" })),
    );
    expect(new Set(programs(chosen.map(rowOf)))).toEqual(new Set([serving.registration]));
    const broken = select("provider", Program.make("provider", offBy(draw.off)));
    expect(refusal(outer(broken)).expected).toBe(draw.off);
  },
  checks,
);

/** What a program can list as the optional members of one service: nothing, a member, another version or copy of it, and one more. */
const listings = [
  undefined,
  { more: apply },
  { more: { ...apply, version: "2" } },
  { more: { ...apply } },
  { more: apply, last: apply },
] as const;

// W15. Plants: compare only the contracts; keep the last step's need.
it("W15 two steps that need one service list the same optional members, in either order, or their script is refused", () => {
  const listing = (name: string, n: number) =>
    select(
      name,
      Program.make(name, {
        ...blank,
        needs: [{ service: Watch, contract: watch, optional: listings[n] }],
      } as never),
    );
  const pairs = listings.flatMap((_, first) =>
    listings.map((_, second) => [first, second] as const),
  );
  for (const [first, second] of pairs) {
    const programs = new Map([
      ["one", listing("one", first)],
      ["two", listing("two", second)],
    ]);
    const script = (order: string) =>
      inspectScript(file("job", "from . use one, two\n" + order, programs));
    for (const order of ["one as a\ntwo as b", "two as b\none as a"]) {
      const inspected = script(order);
      if (first !== second) refusal(inspected);
      else expect(success(inspected).declaration.needs[0]!.optional).toEqual(listings[first]);
    }
  }
});

// M2, a step's age. Plant: give the script the step's need as it is, and only the script whose argument has the same name loads.
it("M2 a script may give a step's age by a value or by an argument of any name, and its uses keep where the step's age comes from", () => {
  const aged = { ...watch, age: { _tag: "argument", name: "every" } } as const;
  class Aged extends Context.Service<Aged, Program.Provider<typeof aged>>()("uses/aged") {}
  const verify = Program.make("verify", {
    ...blank,
    args: { every: Schema.Duration },
    needs: [{ service: Aged, contract: aged }] as const,
  });
  const programs = new Map([["verify", select("verify", verify)]]);
  for (const lines of [
    "verify --every 30sec",
    "args --every\nverify --every $every",
    "args --limit\nverify --every $limit",
  ]) {
    const inner = file("inner", "from . use verify\n" + lines, programs);
    const { declaration } = success(inspectScript(inner));
    const given = Object.hasOwn(declaration.args, "every")
      ? " --every 5min"
      : Object.hasOwn(declaration.args, "limit")
        ? " --limit 5min"
        : "";
    const outer = file(
      "outer",
      "from . use inner\ninner" + given,
      new Map([["inner", nested(inner)]]),
    );
    for (const script of [inner, outer])
      expect(rows(script), lines).toMatchObject([
        { requirement: { contract: { operation: "watch_reviews", age: aged.age } } },
      ]);
  }
});
