import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Schema } from "effect";

import { checkPaths, checkScript, inspectScript, type ScriptFile } from "./index.ts";
import { checks, from, identifier, integer, refusal, success } from "./Line.test-support.ts";

const notes = Schema.Struct({ notes: Schema.String }).annotate({ actions: [] });
const issue = Schema.Struct({ why: Schema.String });
const complete = Schema.Struct({ commit: Schema.String });
const blank = {
  args: {},
  inputs: { edit: notes, record: notes },
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
};
const worker = Program.make("worker", { ...blank, events: { edited: complete, stuck: issue } });
const sink = Program.make("sink", blank);
const loop = Program.make("loop", { ...blank, events: { again: issue } });
const selection = (declaration: Program.Declaration, version = "v1") => ({
  declaration,
  version,
  room: "sample",
  registration: "/sample/" + declaration.name,
});
type Choice = ScriptFile["programs"] extends ReadonlyMap<string, infer A> ? A : never;
const file = (
  source: string,
  choices: readonly Choice[],
  name = "job",
  revision = "v1",
): ScriptFile => ({
  source,
  name,
  handle: { path: "/sample/" + name, revision },
  programs: new Map(choices.map((c) => [c.declaration.name, c])),
  actors: new Map(),
});
const inspect = (...args: Parameters<typeof file>) => inspectScript(file(...args));
const input = "inputs fix author.edit";
const task = `from . use worker, sink
${input}
worker as author
sink as archive
@author: edited -> pushed
@author: stuck -> stuck`;
const count = integer(1, 4);

it.prop(
  "F1 only a reachable ordinary push fulfills a continuing fix",
  { name: identifier, count },
  ({ name, count }) => {
    const check = (text: string) => inspect(text, [selection(worker), selection(sink)], name);
    const disconnected = refusal(check(task.replace("author.edit", "archive.record")));
    expect(disconnected.range.source?.path).toBe("/sample/" + name);
    expect(disconnected.related.length).toBeGreaterThan(0);
    for (const bad of [
      task.replace("-> pushed", "-> stuck {}"),
      task.replace("-> pushed", "-> pushed {}"),
      task.replace(input, input + "\noutputs pushed { commit }").replace("-> pushed", "-> pushed!"),
      task.replace("-> pushed", `-> noticed max ${count} per @author: edited then -> pushed`),
      task.replace("-> pushed", "-> noticed").replace("-> stuck", "-> pushed { commit: missing }"),
      "from . use sink\ninputs fix archive.record\nsink as archive",
    ])
      refusal(check(bad));
    const incorrect = Program.make("worker", {
      ...blank,
      events: { edited: Schema.Struct({ commit: Schema.Number }), stuck: issue },
    });
    refusal(inspect(task, [selection(incorrect), selection(sink)]));
    const narrow = Program.make("worker", {
      ...blank,
      inputs: { edit: Schema.Struct({ notes: Schema.Literal("only") }).annotate({ actions: [] }) },
      events: worker.events,
    });
    refusal(inspect(task, [selection(narrow), selection(sink)]));
    for (const edited of ["pushed", `noticed max ${count} then -> pushed`]) {
      const child = success(
        check(
          task
            .replace("-> pushed", "-> " + edited)
            .replace(input, input + "\ninputs other archive.edit"),
        ),
      );
      const outer =
        `from . use ${name}
inputs fix editor.fix
${name} as editor
@editor: pushed -> pushed
@editor: stuck -> stuck` + (edited === "pushed" ? "" : "\n@editor: noticed -> notice");
      const selected = { ...selection(child.declaration), paths: child.paths };
      const parent = success(inspect(outer, [selected]));
      const reached = parent.outcomes.get("fix")!;
      expect(reached.map((o) => o.event)).toEqual(expect.arrayContaining(["pushed", "stuck"]));
      for (const outcome of reached) {
        expect(outcome.final).toBe(false);
        expect(outcome.unverified.length).toBeGreaterThan(0);
        expect(outcome.via.map((r) => r.source?.path)).toContain("/sample/" + name);
      }
      refusal(inspect(outer.replace("editor.fix", "editor.other"), [selected]));
      refusal(inspect(outer, [selection(child.declaration)]));
      refusal(inspect(outer, [{ ...selected, version: "v2" }]));
      const landing = outer
        .replace("inputs fix", "outputs done { commit }\n        stopped {}\ninputs fix")
        .replace("-> pushed", "-> done!")
        .replace("-> stuck", "-> stopped!");
      success(inspect(landing, [selected]));
      refusal(inspect(landing.replace("editor.fix", "editor.other"), [selected]));
    }
  },
  checks,
);

const ask = "? -> @author.edit";
const question = (name: string, branch: string) => `from . use worker, sink
inputs ${name} author.edit
worker as author
sink as archive
@author: edited -> edited
@author: stuck -> ${branch}`;
const selected = [selection(worker), selection(sink)];
it.prop(
  "F2 only the exact answer input survives every call",
  { name: identifier, count },
  ({ name, count }) => {
    for (const branch of [
      ask,
      `${ask} max ${count} then -> notice`,
      `notice max ${count} then -> ${ask}`,
    ]) {
      const text = question(name, branch);
      const child = success(inspect(text, selected));
      const q = child.questions[0]!;
      expect(q.publicInputs).toEqual([name]);
      expect(q.answer.schema).toBe(notes);
      for (const bad of [
        text.replace(ask, "?"),
        text.replace(ask, ask + " { notes: why }"),
        text.replace("author.edit", "archive.edit"),
        text.replace("author.edit", "author.record"),
        text.replace("inputs " + name + " author.edit", ""),
        text.replace(branch, "notice max 1 then -> @author.edit"),
        text.replace(branch, "notice max 1 then -> @author.edit { notes: missing }"),
      ])
        refusal(inspect(bad, selected));
      let inner = child;
      for (const caller of ["outer", "wrapper"]) {
        const slot = inner.declaration.name;
        const before = inner.questions[0]!.publicInputs[0]!;
        const file =
          `from . use ${slot}
inputs ${caller} work.${before}
${slot} as work
` +
          Object.keys(inner.events)
            .map((event) => `@work: ${event} -> ${event}`)
            .join("\n");
        const choice = { ...selection(inner.declaration), paths: inner.paths };
        refusal(inspect(file.replace(/inputs.*\n/u, ""), [choice], caller));
        inner = success(inspect(file, [choice], caller));
        expect(inner.questions[0]?.publicInputs).toEqual([caller]);
      }
    }
    const dying = Program.make("worker", {
      ...blank,
      events: { edited: complete, stuck: issue.annotate({ final: true }) },
    });
    refusal(inspect(question(name, ask), [selection(dying), selection(sink)]));
    refusal(inspect(question(name, "notice") + "\n@author: ended -> " + ask, selected));
  },
  checks,
);

it.prop(
  "F3 overlapping questions and endings conflict in either order and through callers",
  { name: identifier, a: count, b: count },
  ({ name, a, b }) => {
    const run = (branches: string[]) =>
      inspect(
        question(name, branches.join("\n@author: stuck -> ")).replace(
          "worker as",
          "outputs done {}\nworker as",
        ),
        selected,
      );
    for (const ref of ["", " per @author: edited"]) {
      const first = `${ask} max ${a}${ref} then -> notice`;
      const last = `notice max ${b}${ref} then -> done!`;
      for (const lines of [
        [first, last],
        [last, first],
      ]) {
        if (a <= b) success(run(lines));
        else expect(refusal(run(lines)).related).toHaveLength(1);
      }
      success(run([`${ask} max ${a}${ref} then -> done!`]));
      for (const ending of ["done!", last]) {
        for (const q of [ask, `notice max ${a} then -> ${ask}`]) {
          for (const lines of [
            [ending, q],
            [q, ending],
          ])
            expect(refusal(run(lines)).related).toHaveLength(1);
        }
      }
    }
    success(run(["@archive.edit { notes: why }", "done!"]));
    const child = success(inspect(question(name, ask) + "\n@author: stuck -> asked", selected));
    const outer = `from . use job
inputs answer job.${name}
outputs done {}
job as job
@job: edited -> edited
@job: asked -> done!`;
    const choice = { ...selection(child.declaration), paths: child.paths };
    const conflict = refusal(inspect(outer, [choice], "outer"));
    expect(conflict.related.map((r) => r.source?.path)).toContain("/sample/job");
    success(
      inspect(
        outer
          .replace("edited -> edited", "edited -> done!")
          .replace("asked -> done!", "asked -> notice"),
        [choice],
        "outer",
      ),
    );
  },
  checks,
);

const send = "@author.edit { notes: why }";
const cycle = (branch: string) => `from . use loop
inputs answer author.edit
loop as author
@author: again -> ${branch}`;
const check = (branch: string) => inspect(cycle(branch), [selection(loop)]);
it.prop(
  "F4 every automatic return needs a finite guard",
  { count, name: identifier },
  ({ count, name }) => {
    const guarded = `${send} max ${count} then -> `;
    success(check(guarded + "notice"));
    for (const q of [ask, guarded + ask]) {
      const result = success(check(q));
      expect(refusal(checkPaths(result.paths, { canAnswer: () => true })).code).toBe("cycle");
      success(checkPaths(result.paths, { canAnswer: () => false }));
    }
    for (const branch of [
      send,
      guarded + send,
      ask + "\n@author: again -> " + send,
      `${send} max ${count} per @author: again then -> notice`,
    ]) {
      expect(refusal(check(branch)).code).toBe("cycle");
    }
    const direct = success(check(ask));
    const wrapper = success(
      inspect(
        "from . use job\ninputs repair job.answer\njob as job",
        [{ ...selection(direct.declaration), paths: direct.paths }],
        "wrapper",
      ),
    );
    expect(
      refusal(checkPaths(wrapper.paths, { canAnswer: (q) => q.publicInputs.includes("repair") }))
        .code,
    ).toBe("cycle");
    const child = success(check("report"));
    const outer = `from . use job
job as ${name}
job as other
@${name}: report -> @other.answer { notes: why }
@other: report -> @${name}.answer { notes: why }`;
    const run = (text: string) =>
      inspect(text, [{ ...selection(child.declaration), paths: child.paths }], "outer");
    const witness = refusal(run(outer));
    expect(witness.code).toBe("cycle");
    expect(witness.related.length).toBeGreaterThan(0);
    success(run(outer + ` max ${count} then -> notice`));
    expect(
      refusal(
        run(
          outer + ` max ${count} then -> notice\n@other: report -> @${name}.answer { notes: why }`,
        ),
      ).code,
    ).toBe("cycle");
  },
  checks,
);

const actor = (n: number) =>
  Process.Id.make("00000000-0000-4000-8000-" + String(n).padStart(12, "0"));
it.prop(
  "F5 combined connections follow ids and the remaining allowance",
  { name: identifier, count },
  ({ name, count }) => {
    const paths = (from: string, to: string, suffix = "") =>
      success(
        inspectScript({
          name: "job",
          handle: { path: "/sample/job", revision: "r" },
          programs: new Map(),
          actors: new Map([
            [from, selection(loop)],
            [to, selection(loop)],
          ]),
          source: `use @${from}\nuse @${to}\n@${from}: again -> @${to}.edit { notes: why }${suffix}`,
        }),
      ).paths;
    refusal(
      inspectScript({
        name: "job",
        handle: { path: "/sample/job" },
        programs: new Map(),
        actors: new Map([[name, selection(loop)]]),
        source: "use @" + name + "\ninputs public " + name + ".edit",
      }),
    );
    const work = paths(name, "second");
    const previous = paths("peer", "last");
    const bindings = new Map([
      [name, actor(1)],
      ["second", actor(2)],
    ]);
    const existing = [
      {
        paths: previous,
        bindings: new Map([
          ["peer", actor(2)],
          ["last", actor(1)],
        ]),
      },
    ];
    success(checkPaths(work, { bindings }));
    expect(refusal(checkPaths(work, { bindings, existing })).code).toBe("cycle");
    success(
      checkPaths(work, {
        bindings: new Map([
          [name, actor(3)],
          ["second", actor(2)],
        ]),
        existing,
      }),
    );
    const limited = paths(name, "second", ` max ${count} then -> notice`);
    for (let n = 0; n <= count; n++)
      expect(
        success(
          checkPaths(limited, {
            bindings,
            existing,
            counts: [{ path: [], line: 0, remaining: n }],
          }),
        ).worstCase,
      ).toEqual({ _tag: "known", rounds: n });
  },
  checks,
);

it.prop(
  "F6 finite refill counts match a trace per instance and unproved totals stay unknown",
  { a: count, b: count },
  ({ a, b }) => {
    const run = (suffix: string) =>
      inspect(
        `from . use worker
inputs answer author.edit
worker as author
@author: stuck -> ${send} max ${a} per @author: edited then -> notice
@author: edited -> ${suffix}`,
        [selection(worker)],
      );
    const refill = `@author.edit { notes: commit } max ${b}`;
    const bounded = success(run(refill + " then -> " + ask));
    let rounds = 0;
    for (let changes = 0; changes <= b; changes++) {
      for (let i = 0; i < a; i++) rounds++;
      if (changes < b) rounds++;
    }
    expect(bounded.worstCase).toEqual({ _tag: "known", rounds });
    const pair = success(
      inspect(
        `from . use job
inputs one left.answer
       two right.answer
job as left
job as right
@left: notice -> left
@right: notice -> right`,
        [{ ...selection(bounded.declaration), paths: bounded.paths }],
        "outer",
      ),
    );
    expect(pair.worstCase).toEqual({ _tag: "known", rounds: 2 * rounds });
    for (const bad of [
      "notice",
      refill + " per @author: stuck then -> notice",
      refill + " then -> notice\n@author: edited -> @author.record { notes: commit }",
    ]) {
      expect(refusal(run(bad)).code).toBe("cycle");
    }
    const outside =
      cycle(`${send} max ${a} per @peer: again then -> notice`) +
      "\nloop as peer\n@peer: again -> notice";
    expect(success(inspect(outside, [selection(loop)])).worstCase).toEqual({ _tag: "unknown" });
    const fan = outside + "\n@author: again -> @peer.edit { notes: why }";
    expect(refusal(inspect(fan, [selection(loop)])).code).toBe("cycle");
    const max = Number.MAX_SAFE_INTEGER;
    expect(success(check(send + " max " + max + " then -> notice")).worstCase).toEqual({
      _tag: "known",
      rounds: max,
    });
    expect(
      success(
        check(
          send +
            " max " +
            max +
            " then -> notice\n@author: again -> " +
            send +
            " max 1 then -> notice",
        ),
      ).worstCase,
    ).toEqual({ _tag: "unknown" });
  },
  checks,
);

it.prop(
  "F1 a send next to an ending cannot return to its owner",
  { name: identifier, count },
  ({ name, count }) => {
    const pass = `@author: edited -> @${name}.edit { notes: commit }`;
    const source = `from . use worker
inputs fix author.edit
outputs stopped {}
        done { commit }
worker as author
worker as ${name}
${pass}
@author: stuck -> stopped!
@${name}: edited -> done!
@${name}: stuck -> stopped!`;
    const run = (s: string) => inspect(s, [selection(worker)]);
    success(run(source));
    for (const ending of ["stopped!", `stopped! max ${count} then -> notice`]) {
      const stop = "@author: edited -> " + ending;
      for (const both of [
        [pass, stop],
        [stop, pass],
      ]) {
        const text = source.replace(pass, both.join("\n"));
        expect(refusal(run(text)).code).toBe("fix");
        const ordinary = success(run(text.replace("inputs fix", "inputs repair")));
        expect(ordinary.routes.some((r) => r.send?.slot === 1)).toBe(true);
        expect(ordinary.outcomes.get("repair")?.map((o) => o.event)).toEqual(["stopped"]);
      }
    }
  },
  checks,
);

it.prop(
  "F1 a fix needs a result carrying the promised commit",
  { name: identifier },
  ({ name }) => {
    const source = `from . use worker
inputs fix author.edit
outputs ${name} {}
worker as author
@author: edited -> ${name}!
@author: stuck -> ${name}!`;
    expect(refusal(inspect(source, [selection(worker)])).code).toBe("fix");
    success(inspect(source.replace("inputs fix", "inputs repair"), [selection(worker)]));
  },
  checks,
);

it.prop(
  "F2 the child must still be live when its notice asks for input",
  { name: identifier, count },
  ({ name, count }) => {
    const source = `from . use loop
inputs resume author.edit
outputs done {}
loop as author
@author: again -> ${name}
@author: again -> done!`;
    const parent = `from . use job, sink
inputs answer child.resume
       other archive.edit
job as child
sink as archive
@child: ${name} -> ? -> @child.resume
@child: done -> report`;
    const run = (inner: string, outer: string) => {
      const child = success(inspect(inner, [selection(loop)]));
      return inspect(
        outer,
        [{ ...selection(child.declaration), paths: child.paths }, selection(sink)],
        "parent",
      );
    };
    const bad = refusal(run(source, parent));
    expect(bad.range.source?.path).toBe("/sample/parent");
    expect(bad.related.map((r) => r.source?.path)).toContain("/sample/job");
    success(run(source, parent.replace("@child.resume", "@archive.edit")));
    const exclusive = source.replace(
      "-> " + name + "\n@author: again -> done!",
      `-> ${name} max ${count} then -> done!`,
    );
    success(run(exclusive, parent));
  },
  checks,
);

it.prop(
  "F3 F5 one bound occurrence cannot choose two endings",
  { name: identifier, count },
  ({ name, count }) => {
    const check = (first: string, second: string) =>
      success(
        inspectScript({
          name: "task",
          handle: { path: "/sample/task" },
          programs: new Map(),
          actors: new Map([
            [name, selection(loop)],
            ["peer", selection(loop)],
          ]),
          source: `use @${name}
use @peer
outputs done {}
        other {}
@${name}: again -> ${first}
@peer: again -> ${second}`,
        }),
      ).paths;
    const bindings = new Map([
      [name, actor(1)],
      ["peer", actor(1)],
    ]);
    const distinct = new Map([
      [name, actor(1)],
      ["peer", actor(2)],
    ]);
    const both = check("done!", "other!");
    success(checkPaths(both, { bindings: distinct }));
    expect(refusal(checkPaths(both, { bindings })).related).toHaveLength(1);
    const mixed = check(`done! max ${count} then -> notice`, `notice max ${count} then -> other!`);
    success(checkPaths(mixed, { bindings }));
    for (let a = 0; a <= count; a++)
      for (let b = 0; b <= count; b++) {
        const counts = [a, b].map((remaining, line) => ({ path: [], remaining, line }));
        const result = checkPaths(mixed, { bindings, counts });
        if (a > 0 && b === 0) expect(refusal(result).related).toHaveLength(1);
        else success(result);
      }
    success(
      checkPaths(both, { bindings: distinct, existing: [{ paths: both, bindings: distinct }] }),
    );
  },
  checks,
);

it.prop(
  "F4 a primary ending prevents exhaustion until the saved count is zero",
  { count },
  ({ count }) => {
    const text = cycle(`done! max ${count} then -> ${send}`).replace(
      "loop as",
      "outputs done {}\nloop as",
    );
    const { paths } = success(inspect(text, [selection(loop)]));
    for (let remaining = 0; remaining <= count; remaining++) {
      const result = checkPaths(paths, { counts: [{ path: [], line: 0, remaining }] });
      if (remaining) success(result);
      else expect(refusal(result).code).toBe("cycle");
    }
    expect(refusal(check(`notice max ${count} then -> ${send}`)).code).toBe("cycle");
  },
  checks,
);

it.prop(
  "F6 a declared final event can refill a cap just once",
  { name: identifier, count },
  ({ name, count }) => {
    const source = `from . use loop, peer
loop as author
peer as peer
@author: again -> ${send} max ${count} per @peer: ${name} then -> notice
@peer: ${name} -> report`;
    const run = (peer: Choice) => success(inspect(source, [selection(loop), peer]));
    const native = (final: boolean) =>
      selection(
        Program.make("peer", {
          ...blank,
          inputs: {},
          events: { [name]: issue.annotate({ final }) },
        }),
      );
    expect(run(native(false)).worstCase).toEqual({ _tag: "unknown" });
    const child = success(
      inspect(
        `from . use loop
outputs ${name} {}
loop as one
@one: again -> ${name}!`,
        [selection(loop)],
        "peer",
      ),
    );
    for (const peer of [native(true), { ...selection(child.declaration), paths: child.paths }]) {
      const result = run(peer);
      expect(result.worstCase).toEqual({ _tag: "known", rounds: 2 * count });
      for (let remaining = 0; remaining <= count; remaining++)
        expect(
          success(checkPaths(result.paths, { counts: [{ path: [], line: 0, remaining }] }))
            .worstCase,
        ).toEqual({ _tag: "known", rounds: remaining + count });
    }
  },
  checks,
);

const editor = Program.make("editor", { ...blank, events: { edited: complete } });
const passNotes = " { notes: commit }";
const twoInputs = (result: "ordinary" | "final" | "beside") => {
  const child = success(
    inspect(
      `from . use editor
inputs start left.edit
       finish right.edit
${result === "ordinary" ? "" : "outputs finished { commit }"}
editor as left
editor as right
@left: edited -> finished${result === "ordinary" ? "" : "!"}
@right: edited -> reported${result === "beside" ? "\n@left: edited -> notice" : ""}
`,
      [selection(editor)],
    ),
  );
  return { ...selection(child.declaration), paths: child.paths };
};

it.prop(
  "F1 only a live child can reply to a later send",
  { name: identifier, depth: integer(0, 3) },
  ({ name, depth }) => {
    for (const mode of ["ordinary", "final", "beside"] as const) {
      const child = twoInputs(mode);
      const run = (source: string) => inspect(source, [child, selection(editor)], "parent");
      for (const steps of new Set([0, depth])) {
        const destination = `@${name}.finish${passNotes}`;
        let route = `@${name}: ${mode === "beside" ? "notice" : "finished"} -> `;
        for (let i = 0; i < steps; i++)
          route += `@pass${i}.edit${passNotes}\neditor as pass${i}\n@pass${i}: edited -> `;
        const text = `from . use job, editor
inputs fix ${name}.start
outputs done { commit }
job as ${name}
${route}${destination}
@${name}: reported -> done!
${mode === "beside" ? `@${name}: finished -> observed` : ""}`;
        const live = text.replace(destination, "@other.finish" + passNotes).replace(
          `@${name}: reported -> done!`,
          `@${name}: reported -> observed
job as other
@other: reported -> done!
@other: finished -> observed${mode === "beside" ? "\n@other: notice -> observed" : ""}`,
        );
        success(run(live));
        if (mode === "ordinary") success(run(text));
        else {
          expect(refusal(run(text)).code).toBe("fix");
          const repair = success(run(text.replace("inputs fix", "inputs repair")));
          expect(repair.routes.some((r) => r.send?.input === "finish")).toBe(true);
          expect(repair.outcomes.get("repair")?.some((o) => o.event === "done")).toBe(false);
        }
      }
    }
  },
  checks,
);

it.prop(
  "F1 a shared input keeps the live alternative and respects bound aliases",
  { name: identifier },
  ({ name }) => {
    const choice = twoInputs("final");
    const check = (alternative: boolean) =>
      success(
        inspectScript({
          name: "parent",
          handle: { path: "/sample/parent", revision: "v1" },
          programs: new Map([["editor", selection(editor)]]),
          actors: new Map([
            [name, choice],
            ["peer", choice],
            ["spare", choice],
          ]),
          source: `from . use editor
use @${name}
use @peer
use @spare
inputs fix first.edit
outputs done { commit }
editor as first
editor as relay
@first: edited -> @${name}.start${passNotes}
@${name}: finished -> @relay.edit${passNotes}
@relay: edited -> @peer.finish${passNotes}
@peer: reported -> done!
${
  alternative
    ? `@first: edited -> @spare.start${passNotes}
@spare: finished -> @relay.edit${passNotes}`
    : ""
}`,
        }),
      ).paths;
    const bind = (id: number) =>
      new Map([
        [name, actor(1)],
        ["peer", actor(id)],
        ["spare", actor(3)],
      ]);
    const paths = check(false);
    success(checkPaths(paths, { bindings: bind(2) }));
    expect(refusal(checkPaths(paths, { bindings: bind(1) })).code).toBe("fix");
    success(checkPaths(check(true), { bindings: bind(1) }));
  },
  checks,
);

const noticeParent = `from . use job
inputs repair child.start
outputs done { commit }
        stopped {}
job as child
@child: early -> waiting
@child: notice -> seen
@child: notice -> @child.finish { notes: commit }
@child: finished -> stopped!
@child: reported -> done!`;
const cappedChild = (lines: string[], clocks = ["early"], final = false, tick = "early") => {
  const timer = Program.make("timer", {
    ...blank,
    events: { edited: complete.annotate({ final }) },
  });
  const child = success(
    inspect(
      `from . use editor, timer
inputs start left.edit
       finish right.edit
outputs finished {}
editor as left
editor as right
timer as clock
editor as tick
${lines.map((body) => "@left: edited -> " + body).join("\n")}
@right: edited -> reported
${clocks.map((body) => "@clock: edited -> " + body).join("\n")}
@tick: edited -> ${tick}`,
      [selection(editor), selection(timer)],
    ),
  );
  return { ...selection(child.declaration), paths: child.paths };
};

it.prop(
  "F1 an exhausted notice can lead to success only before its child ends",
  { a: count, b: count },
  ({ a, b }) => {
    for (const end of new Set([a, b])) {
      const lines = [`early max ${a} then -> notice`, `early max ${end} then -> finished!`];
      for (const order of [lines, lines.toReversed()]) {
        const child = cappedChild(order);
        const run = (source: string) => inspect(source, [child], "parent");
        const fix = noticeParent.replace("inputs repair", "inputs fix");
        const result = run(fix);
        if (a < end) success(result);
        else expect(refusal(result).code).toBe("fix");
        const outcomes = success(run(noticeParent))
          .outcomes.get("repair")!
          .map((o) => o.event);
        expect(outcomes.includes("seen")).toBe(a <= end);
        expect(outcomes.includes("done")).toBe(a < end);
        success(run(fix + "\n@child: early -> @child.finish { notes: commit }"));
      }
    }
  },
  checks,
);

it.prop(
  "F1 public fix needs a child that survives the refill",
  { name: identifier, reverse: Schema.Boolean },
  ({ name, reverse }) => {
    const lines = [
      "early max 1 then -> notice",
      "early max 1 per @clock: edited then -> finished!",
    ];
    for (const live of [true, false]) {
      const child = cappedChild(reverse ? lines.toReversed() : lines, [
        live ? "early" : "finished!",
      ]);
      const parent = noticeParent.replace("use job", "use job, editor").replace(
        "job as child",
        `inputs answer ${name}.edit
job as child
editor as ${name}
@${name}: edited -> waiting`,
      );
      for (const suffix of ["", " max 1 then -> waiting", ` max 1 then -> ? -> @${name}.edit`]) {
        const source = parent.replace(passNotes, passNotes + suffix);
        const repair = file(source, [child, selection(editor)], "parent");
        const fix = { ...repair, source: source.replace("inputs repair", "inputs fix") };
        for (const result of [inspectScript(fix), checkScript(fix, {})]) {
          if (live)
            expect(success(result).outcomes.get("fix")).toContainEqual(
              expect.objectContaining({ event: "done", final: true }),
            );
          else {
            const fault = refusal(result);
            expect(fault).toMatchObject({
              code: "fix",
              range: { source: fix.handle, start: fix.source.indexOf("child.start") },
            });
            expect(fault.related).toEqual(
              expect.arrayContaining([
                child.paths.routes.find(
                  (r) => "event" in r.target && r.target.event.text === "notice",
                )!.target.range,
                expect.objectContaining({
                  source: fix.handle,
                  start: fix.source.indexOf("@child.finish"),
                }),
              ]),
            );
          }
        }
        const checked = success(inspectScript(repair));
        const outcomes = checked.outcomes.get("repair")!.map((o) => o.event);
        expect(outcomes).toContain("seen");
        expect(outcomes.includes("done")).toBe(live);
        expect(
          checked.routes
            .find((r) => r.event === "notice" && r.send?.input === "finish")
            ?.mapping.get("notes"),
        ).toBe("commit");
      }
    }
  },
  checks,
);

it.prop(
  "F1 saved counts and refill endings agree with each possible notice and reply",
  {
    a: count,
    b: count,
    c: count,
    primary: from("notice", "early"),
    first: from("", "clock", "tick", "left"),
    second: from("", "clock", "tick", "left"),
    ending: from("alone", "beside", "primary", "fallback", "none"),
    third: from("", "clock", "tick", "left"),
    final: Schema.Boolean,
    reverse: Schema.Boolean,
    swap: Schema.Boolean,
    tick: from("ordinary", "end", "mutual"),
  },
  (draw) => {
    const refill = (key: string) => (key ? ` per @${key}: edited` : "");
    const trace = ({
      a,
      b,
      c,
      primary: notice,
      first,
      second: stop,
      ending: clock,
      third: reset,
      final: once,
      reverse,
      swap,
      tick,
    }: typeof draw) => {
      const lines = [
        `${notice} max ${a}${refill(first)} then -> ${notice === "notice" ? "early" : "notice"}`,
        `early max ${b}${refill(stop)} then -> finished!`,
      ];
      const limited = clock === "primary" || clock === "fallback";
      const actions = limited
        ? [
            `${clock === "primary" ? "finished!" : "early"} max ${c}${refill(reset)} then -> ${clock === "fallback" ? "finished!" : "early"}`,
          ]
        : [clock === "none" ? "early" : "finished!"];
      if (clock === "beside" || limited) actions.push("early");
      const child = cappedChild(
        reverse ? lines.toReversed() : lines,
        swap ? actions.toReversed() : actions,
        once,
        tick === "mutual"
          ? "early max 1 per @clock: edited then -> finished!"
          : tick === "end"
            ? "finished!"
            : "early",
      );
      const { paths } = success(inspect(noticeParent, [child], "parent"));
      for (let x = 0; x <= a; x++)
        for (let y = 0; y <= b; y++)
          for (let z = 0; z <= (limited ? c : 0); z++) {
            let seen = false;
            let done = false;
            // Each live tuple can try every source once. A final clock can occur only once.
            const pending: [number, number, number, boolean, boolean][] = [
              [x, y, z, false, tick === "ordinary"],
            ];
            const visited = new Set<string>();
            for (const state of pending) {
              const key = state.join("/");
              if (visited.has(key)) continue;
              visited.add(key);
              const [left, right, time, used, canTick] = state;
              for (const source of ["clock", "tick", "left"]) {
                const n = first === source ? a : left;
                const m = stop === source ? b : right;
                const t = reset === source ? c : time;
                if (source === "left") {
                  if (n > 0 === (notice === "notice")) {
                    seen = true;
                    if (m > 0) done = true;
                  }
                  if (m > 0) pending.push([Math.max(0, n - 1), m - 1, t, used, canTick]);
                } else if (source === "tick") {
                  if (canTick) pending.push([n, m, t, used, tick === "ordinary"]);
                } else if (
                  !used &&
                  (clock === "none" || (limited && t > 0 === (clock === "fallback")))
                ) {
                  pending.push([n, m, Math.max(0, t - 1), once, tick !== "end"]);
                }
              }
            }
            const counts = (reverse ? [y, x] : [x, y]).map((remaining, line) => ({
              path: [0],
              line,
              remaining,
            }));
            if (limited) counts.push({ path: [0], line: swap ? 4 : 3, remaining: z });
            if (tick === "mutual")
              counts.push({ path: [0], line: 3 + actions.length, remaining: 0 });
            const outcomes = success(checkPaths(paths, { counts }))
              .outcomes.get("repair")!
              .map((o) => o.event);
            expect(
              [outcomes.includes("seen"), outcomes.includes("done")],
              [x, y, z].join("/"),
            ).toEqual([seen, done]);
          }
    };
    trace({ ...draw, ending: "none", final: false, tick: "ordinary" });
    trace({ ...draw, tick: "ordinary" });
    // One surviving clock cannot buy two refills. A spent tick can only help after a live clock.
    const pair = {
      ...draw,
      a: 2,
      b: 1,
      c: 1,
      primary: "early",
      first: "",
      second: "clock",
      ending: "fallback",
      final: false,
    } as const;
    trace({ ...pair, third: "", tick: "ordinary" });
    trace({ ...pair, third: "tick" });
    trace({ ...pair, third: "left", tick: "ordinary" });
    // A left edit can rearm the clock's primary ending. A tick can
    // restore the clock and also restart progress toward the notice.
    trace({ ...pair, third: "left", tick: "ordinary", ending: "primary" });
    trace({ ...pair, third: "tick", tick: "ordinary", first: "tick" });
    trace({ ...pair, third: "", tick: "ordinary", final: true, ending: "none" });
    trace({ ...pair, third: "", tick: "ordinary", final: true, ending: "primary" });
    trace({ ...pair, third: "", ending: "beside", primary: "notice", first: "clock", second: "" });
  },
  checks,
);

const chain = (length: number, cap: number, live: boolean) => {
  const clocks = ["clock", ...Array.from({ length }, (_, i) => "middle" + i), "tick"];
  const lines = clocks
    .slice(0, -1)
    .map(
      (name, i) =>
        `@${name}: edited -> early max 1 per @${clocks[i + 1]}: edited then -> ${live && i === length ? "early" : "finished!"}`,
    );
  const child = success(
    inspect(
      `from . use editor
inputs start left.edit
       finish right.edit
outputs finished {}
editor as left
editor as right
${clocks.map((name) => "editor as " + name).join("\n")}
@left: edited -> early max ${cap} per @tick: edited then -> notice
@left: edited -> early max 1 per @clock: edited then -> finished!
${lines.join("\n")}
@tick: edited -> early
@right: edited -> reported`,
      [selection(editor)],
    ),
  );
  return { ...selection(child.declaration), paths: child.paths };
};

it.prop(
  "F1 a refill chain cannot extend the interval of the notice it resets",
  { length: count },
  ({ length }) => {
    for (const live of [true, false])
      for (const cap of [length + 2, length + 3]) {
        const child = chain(length, cap, live);
        const fix = file(noticeParent.replace("inputs repair", "inputs fix"), [child], "parent");
        for (const result of [inspectScript(fix), checkScript(fix, {})]) {
          if (live)
            expect(
              success(result)
                .outcomes.get("fix")
                ?.some((o) => o.event === "done" && o.final),
            ).toBe(true);
          else expect(refusal(result).code).toBe("fix");
        }
        const repair = success(inspect(noticeParent, [child], "parent"));
        expect(repair.routes.find((r) => r.send?.input === "finish")?.mapping.get("notes")).toBe(
          "commit",
        );
        const outcomes = repair.outcomes.get("repair")!.map((o) => o.event);
        expect(outcomes.includes("seen")).toBe(live || cap === length + 2);
        expect(outcomes.includes("done")).toBe(live);
      }
  },
  checks,
);

it("pinned: F1 every saved state of the middle clock regression agrees with its live turns", () => {
  type State = [number, number, number, number];
  for (const live of [true, false])
    for (let cap = 1; cap <= 4; cap++) {
      const { paths } = success(inspect(noticeParent, [chain(1, cap, live)], "parent"));
      const trace = (initial: State) => {
        let seen = false;
        let done = false;
        const pending = [initial];
        const visited = new Set<string>();
        for (const tuple of pending) {
          const key = tuple.join("/");
          if (visited.has(key)) continue;
          visited.add(key);
          const [notice, left, clock, middle] = tuple;
          if (!notice) {
            seen = true;
            if (left) done = true;
          }
          // A left edit, a clock, a middle turn and a tick, respectively.
          // Record the notice above even when that left edit ends the child.
          if (left) pending.push([Math.max(0, notice - 1), 0, clock, middle]);
          if (clock) pending.push([notice, 1, 0, middle]);
          if (middle || live) pending.push([notice, left, 1, 0]);
          pending.push([cap, left, clock, 1]);
        }
        const counts = initial.map((remaining, line) => ({ path: [0], line, remaining }));
        const outcomes = success(checkPaths(paths, { counts }))
          .outcomes.get("repair")!
          .map((o) => o.event);
        expect(
          [outcomes.includes("seen"), outcomes.includes("done")],
          [live, cap, ...initial].join("/"),
        ).toEqual([seen, done]);
      };
      for (let notice = 0; notice <= cap; notice++)
        for (const left of [0, 1])
          for (const clock of [0, 1])
            for (const middle of [0, 1]) trace([notice, left, clock, middle]);
    }
});

it.prop(
  "F4 F6 only surviving refills extend automatic retries and their cycles",
  { size: count, turns: count, reverse: Schema.Boolean },
  ({ size, turns, reverse }) => {
    for (const cap of new Set([1, size]))
      for (const side of [false, true]) {
        const retry = `@left: edited -> @left.edit { notes: commit } max ${cap} per @clock: edited then -> ordinary`;
        const run = (limit?: number) => {
          const clock =
            limit === undefined
              ? "ordinary"
              : limit
                ? `ordinary max ${limit} then -> finished!`
                : "finished!";
          const lines = [retry, "@clock: edited -> " + clock];
          return inspect(
            `from . use editor
${limit === undefined ? "" : "outputs finished {}"}
editor as left
editor as clock
${(reverse ? lines.toReversed() : lines).join("\n")}
${side ? "@left: edited -> @clock.edit { notes: commit }" : ""}
${limit ? "@clock: edited -> tick" : ""}`,
            [selection(editor)],
          );
        };
        const ordinary = run();
        if (side) expect(refusal(ordinary).code).toBe("cycle");
        else {
          const checked = success(ordinary);
          expect(checked.worstCase).toEqual({ _tag: "unknown" });
          for (let saved = 0; saved <= cap; saved++) {
            const counts = [{ path: [], line: reverse ? 1 : 0, remaining: saved }];
            expect(success(checkPaths(checked.paths, { counts })).worstCase).toEqual({
              _tag: "unknown",
            });
          }
        }
        for (const limit of [0, turns]) {
          const checked = success(run(limit));
          const known = (rounds: number) => ({ _tag: "known", rounds });
          expect(checked.worstCase).toEqual(known(cap * (limit + 1)));
          for (let saved = 0; saved <= cap; saved++)
            for (let available = 0; available <= limit; available++) {
              const counts = [{ path: [], line: reverse ? 1 : 0, remaining: saved }];
              if (limit) counts.push({ path: [], line: reverse ? 0 : 1, remaining: available });
              expect(success(checkPaths(checked.paths, { counts })).worstCase).toEqual(
                known(saved + cap * available),
              );
            }
        }
      }
  },
  checks,
);

it.prop(
  "F6 a retry spends once per occurrence through the last turn of its owner",
  { size: integer(1, 7), turns: count, reverse: Schema.Boolean },
  ({ size, turns, reverse }) => {
    const known = (rounds: number) => ({ _tag: "known", rounds });
    const final = Program.make("editor", {
      ...blank,
      events: { edited: complete.annotate({ final: true }) },
    });
    for (const [cap, limit] of [
      [3, 1],
      [size, turns],
    ] as const) {
      const check = (per: string, ending: string, source = editor) => {
        const lines = [
          `@left: edited -> @left.edit { notes: commit } max ${cap}${per} then -> ordinary`,
          "@left: edited -> " + ending,
        ];
        return success(
          inspect(
            `from . use editor
inputs change left.edit
outputs finished {}
editor as left
${(reverse ? lines.toReversed() : lines).join("\n")}`,
            [selection(source)],
          ),
        );
      };
      const self = " per @left: edited";
      const stop = `ordinary max ${limit} then -> finished!`;
      const reset = check(self, stop);
      expect(reset.worstCase).toEqual(known(limit + 1));
      expect(check(self, "finished!").worstCase).toEqual(known(1));
      expect(check(self, stop, final).worstCase).toEqual(known(1));
      expect(check("", stop, final).worstCase).toEqual(known(1));
      const plain = check("", stop);
      for (let saved = 0; saved <= cap; saved++)
        for (let remaining = 0; remaining <= limit; remaining++) {
          const counts = [
            { path: [], line: reverse ? 1 : 0, remaining: saved },
            { path: [], line: reverse ? 0 : 1, remaining },
          ];
          expect(success(checkPaths(reset.paths, { counts })).worstCase).toEqual(
            known(remaining + 1),
          );
          expect(success(checkPaths(plain.paths, { counts })).worstCase).toEqual(
            known(Math.min(saved, remaining + 1)),
          );
        }
    }
  },
  checks,
);

it.prop(
  "F6 bound retry events respect the independent ending even when a refill alias is shared",
  { size: count, turns: count, alias: identifier },
  ({ size, turns, alias }) => {
    const { paths } = success(
      inspectScript({
        name: "job",
        handle: { path: "/sample/job" },
        programs: new Map(),
        actors: new Map([
          ["left", selection(editor)],
          [alias, selection(editor)],
        ]),
        source: `use @left
use @${alias}
outputs finished {}
@left: edited -> @left.edit { notes: commit } max ${size} per @${alias}: edited then -> ordinary
@left: edited -> ordinary max ${turns} then -> finished!`,
      }),
    );
    for (const id of [1, 2]) {
      const bindings = new Map([
        ["left", actor(1)],
        [alias, actor(id)],
      ]);
      for (let saved = 0; saved <= size; saved++) {
        const counts = [{ path: [], line: 0, remaining: saved }];
        expect(success(checkPaths(paths, { counts, bindings })).worstCase).toEqual({
          _tag: "known",
          rounds: turns + 1,
        });
      }
    }
  },
  checks,
);

it.prop(
  "F6 a separate final clock resets both the retry and its sibling ending together",
  { size: count, turns: count },
  ({ size, turns }) => {
    const clock = Program.make("timer", {
      ...blank,
      events: { tick: complete.annotate({ final: true }) },
    });
    const { paths } = success(
      inspect(
        `from . use editor, timer
outputs finished {}
editor as left
timer as clock
@left: edited -> @left.edit { notes: commit } max ${size} per @clock: tick then -> ordinary
@left: edited -> ordinary max ${turns} per @clock: tick then -> finished!
@clock: tick -> ordinary`,
        [selection(editor), selection(clock)],
      ),
    );
    for (let saved = 0; saved <= size; saved++)
      for (let remaining = 0; remaining <= turns; remaining++) {
        const counts = [saved, remaining].map((n, line) => ({ path: [], line, remaining: n }));
        // Use the clock after the last surviving edit. The terminal
        // send counts only in the final interval.
        const rounds = Math.min(saved, remaining) + Math.min(size, turns + 1);
        expect(success(checkPaths(paths, { counts })).worstCase).toEqual({ _tag: "known", rounds });
      }
  },
  checks,
);

it.prop(
  "F6 one owner counts live turns on both sources and all sends on one last turn",
  { left: count, right: count, cap: count, reverse: Schema.Boolean },
  ({ left, right, cap, reverse }) => {
    const run = (a: number, b: number, size: number, self: boolean, extra: boolean) => {
      const retry = (step: string) =>
        `@${step}: edited -> @${step}.edit { notes: commit } max ${size}${self ? ` per @${step}: edited` : ""} then -> ordinary`;
      const ending = (step: string, turns: number) =>
        `@${step}: edited -> ${turns ? `ordinary max ${turns} then -> ` : ""}finished!`;
      const lines = [retry("left"), ending("left", a), retry("right"), ending("right", b)];
      if (extra) lines.push(retry("left"));
      const checked = success(
        inspect(
          `from . use editor
inputs first left.edit
       second right.edit
outputs finished {}
editor as left
editor as right
${(reverse ? lines.toReversed() : lines).join("\n")}`,
          [selection(editor)],
        ),
      );
      const counts = (x: number, y: number) => {
        const live = (n: number) => (self ? n : Math.min(n, size));
        const copies = extra ? 2 : 1;
        const earlier = copies * live(x) + live(y);
        return earlier + Math.max(self || size > x ? copies : 0, self || size > y ? 1 : 0);
      };
      expect(checked.worstCase).toEqual({ _tag: "known", rounds: counts(a, b) });
      if (a && b)
        for (let x = 0; x <= a; x++)
          for (let y = 0; y <= b; y++) {
            const saved = [x, y].map((remaining, i) => ({
              path: [],
              line: reverse ? lines.length - 2 - 2 * i : 1 + 2 * i,
              remaining,
            }));
            expect(success(checkPaths(checked.paths, { counts: saved })).worstCase).toEqual({
              _tag: "known",
              rounds: counts(x, y),
            });
          }
    };
    for (const self of [true, false]) {
      run(0, 0, self ? 3 : 1, self, false);
      run(left, right, cap, self, true);
    }
  },
  checks,
);

it.prop(
  "F6 terminal sends share a turn by bound process and event within each owner",
  { alias: identifier, size: count },
  ({ alias, size }) => {
    const source = Program.make("source", {
      ...blank,
      events: { edited: complete, changed: complete },
    });
    const role = selection(source);
    const { paths } = success(
      inspectScript({
        name: "job",
        handle: { path: "/sample/job" },
        programs: new Map(),
        actors: new Map([
          ["left", role],
          [alias, role],
        ]),
        source: `use @left
use @${alias}
outputs finished {}
@left: edited -> @left.edit { notes: commit } max ${size} then -> ordinary
@left: edited -> finished!
@left: changed -> @left.edit { notes: commit } max ${size} then -> ordinary
@left: changed -> finished!
@${alias}: edited -> @left.edit { notes: commit } max ${size} then -> ordinary`,
      }),
    );
    for (const id of [1, 2]) {
      const bindings = new Map([
        ["left", actor(1)],
        [alias, actor(id)],
      ]);
      for (let remaining = 0; remaining <= size; remaining++) {
        const counts = [{ path: [], line: 4, remaining }];
        const other = new Map([
          ["left", actor(3)],
          [alias, actor(id + 2)],
        ]);
        const rounds = 1 + (id === 1 ? Math.min(1, remaining) : remaining);
        expect(success(checkPaths(paths, { bindings, counts })).worstCase).toEqual({
          _tag: "known",
          rounds,
        });
        for (const actors of [bindings, other]) {
          const existing = [{ paths, bindings: actors, counts }];
          expect(success(checkPaths(paths, { bindings, counts, existing })).worstCase).toEqual({
            _tag: "known",
            rounds: rounds * 2,
          });
        }
      }
    }
  },
  checks,
);

it.prop(
  "F6 a final source need not end its owner before another last turn",
  { size: count },
  ({ size }) => {
    const once = Program.make("once", {
      ...blank,
      events: { edited: complete.annotate({ final: true }) },
    });
    const checked = success(
      inspect(
        `from . use editor, once
outputs finished {}
once as first
editor as left
editor as right
@first: edited -> @left.edit { notes: commit } max ${size} then -> ordinary
@left: edited -> @left.edit { notes: commit } max ${size} then -> ordinary
@left: edited -> finished!
@right: edited -> @right.edit { notes: commit } max ${size} then -> ordinary
@right: edited -> finished!`,
        [selection(editor), selection(once)],
      ),
    );
    expect(checked.worstCase).toEqual({ _tag: "known", rounds: 2 });
  },
  checks,
);

const sent = "left: sent";
const closed = "right: closed";
const answers = [sent, closed];
const clocks = ["clock: sent", "timer: sent"];
const retries = ["first: edited", "second: edited"];
const finalChild = () => {
  const child = success(
    inspect(
      `from . use editor
inputs start first.edit
       finish second.edit
outputs sent { commit }
        closed { commit }
editor as first
editor as second
@first: edited -> sent!
@second: edited -> closed!`,
      [selection(editor)],
      "child",
    ),
  );
  return { ...selection(child.declaration), paths: child.paths };
};

type SendLine = { readonly source: string; readonly cap: number; readonly refill?: string };
const sendLine = (source: string, cap: number, refill?: string): SendLine => ({
  source,
  cap,
  ...(refill ? { refill } : {}),
});
const sendsToWorker = (lines: readonly SendLine[], actual: (source: string) => string) =>
  lines
    .map(
      ({ source, cap, refill }) =>
        `@${actual(source)} -> @worker.edit${passNotes} max ${cap}${refill ? ` per @${actual(refill)}` : ""} then -> ordinary`,
    )
    .join("\n");
const answerScript = (
  child: ReturnType<typeof finalChild>,
  shared: boolean,
  endings: readonly string[],
  lines: readonly SendLine[],
) => {
  const actual = (source: string) => (shared ? source.replace(/^right:/, "left:") : source);
  const steps = ["left", ...(shared ? [] : ["right"]), "clock", "timer"];
  const events = [...answers, ...clocks, ...retries];
  const source = `from . use child, editor, sink
inputs start left.start
       finish ${shared ? "left" : "right"}.finish${shared ? "" : "\n       closeleft left.finish\n       openright right.start"}
       tick clock.start
       closeclock clock.finish
       tock timer.start
       closetimer timer.finish
       retry first.edit
       repeat second.edit
${endings.length ? "outputs finished {}" : ""}
${steps.map((name) => "child as " + name).join("\n")}
editor as first
editor as second
sink as worker
${sendsToWorker(lines, actual)}
${events.map((event) => `@${actual(event)} -> ${endings.includes(event) ? "finished!" : "ordinary"}`).join("\n")}
${steps
  .flatMap((name) => {
    const unused = shared && name === "left" ? [] : name === "right" ? ["sent"] : ["closed"];
    return unused.map((event) => `@${name}: ${event} -> ordinary`);
  })
  .join("\n")}`;
  return {
    source,
    checked: success(inspect(source, [child, selection(editor), selection(sink)], "parent")),
  };
};

// Public inputs can deliver either result from each live child. Unscored
// endings are enabled too. Ordinary events can recur while the parent lives.
function answerTrace(
  shared: boolean,
  endings: readonly string[],
  lines: readonly SendLine[],
  saved: readonly number[],
) {
  const finals = [
    [sent, ...(shared ? [closed] : ["left: closed"])],
    ...(shared ? [] : [[closed, "right: sent"]]),
    [clocks[0]!, "clock: closed"],
    [clocks[1]!, "timer: closed"],
  ];
  const events = [...finals.flat(), ...retries];
  const pending = [{ remaining: saved, dead: 0, score: 0 }];
  const best = new Map<string, number>();
  let rounds = 0;
  for (const { remaining, dead, score } of pending) {
    const key = [dead, ...remaining].join("/");
    if ((best.get(key) ?? -1) >= score) continue;
    best.set(key, score);
    for (const event of events) {
      const owner = finals.findIndex((events) => events.includes(event));
      const bit = owner < 0 ? 0 : 1 << owner;
      if (dead & bit) continue;
      let next = score;
      const counts = lines.map(({ source, cap, refill }, i) => {
        const count = refill === event ? cap : remaining[i]!;
        if (source !== event || count === 0) return count;
        next++;
        return count - 1;
      });
      rounds = Math.max(rounds, next);
      if (!endings.includes(event))
        pending.push({ remaining: counts, dead: dead | bit, score: next });
    }
  }
  return { _tag: "known", rounds };
}

const known = (rounds: number) => ({ _tag: "known", rounds });
const savedCounts = (saved: readonly number[]) =>
  saved.map((remaining, line) => ({ path: [], line, remaining }));
const either = [false, true];
const possibleEndings = [[], [sent], [closed], answers];

it("pinned: F6 one saved final answer per selected child in either line order", () => {
  const child = finalChild();
  for (const shared of either)
    for (const reverse of either) {
      const lines = (reverse ? answers.toReversed() : answers).map((event) =>
        sendLine(event, 3, event),
      );
      const { checked } = answerScript(child, shared, [closed], lines);
      expect(checked.worstCase).toEqual(known(shared ? 1 : 2));
      for (let a = 0; a <= 3; a++)
        for (let b = 0; b <= 3; b++)
          expect(
            success(checkPaths(checked.paths, { counts: savedCounts([a, b]) })).worstCase,
          ).toEqual(known(shared ? 1 : 2));
    }
});

it("scenario: F6 final sends and their caps agree with every bounded occurrence trace", () => {
  const child = finalChild();
  const disagreements: unknown[] = [];
  let cases = 0;
  let freshCases = 0;
  for (const shared of either)
    for (const endings of possibleEndings)
      for (const reverse of either)
        for (const first of [undefined, sent, ...clocks])
          for (const second of [undefined, closed, ...clocks]) {
            const pair = [sendLine(sent, 2, first), sendLine(closed, 2, second)];
            const lines = reverse ? pair.toReversed() : pair;
            const { source, checked } = answerScript(child, shared, endings, lines);
            for (let a = 0; a <= 2; a++)
              for (let b = 0; b <= 2; b++) {
                const saved = [a, b];
                const expected = answerTrace(shared, endings, lines, saved);
                const actual = success(
                  checkPaths(checked.paths, { counts: savedCounts(saved) }),
                ).worstCase;
                if (JSON.stringify(actual) !== JSON.stringify(expected))
                  disagreements.push({ source, saved, actual, expected });
                if (a === 2 && b === 2) {
                  freshCases++;
                  expect(checked.worstCase, source).toEqual(actual);
                }
                cases++;
              }
          }
  expect([cases, freshCases]).toEqual([2304, 256]);
  expect(disagreements.length, JSON.stringify(disagreements[0], null, 2)).toBe(0);
});

it("scenario: F6 one final refill helps every matching line while its owner lives", () => {
  const child = finalChild();
  const disagreements: unknown[] = [];
  let cases = 0;
  let freshCases = 0;
  for (const shared of either)
    for (const endings of possibleEndings)
      for (const reverse of either)
        for (const first of answers)
          for (const second of answers) {
            const group = [
              sendLine(sent, 1, sent),
              sendLine(closed, 1, closed),
              sendLine(retries[0]!, 1, first),
              sendLine(retries[1]!, 1, second),
            ];
            const lines = reverse ? group.toReversed() : group;
            const { source, checked } = answerScript(child, shared, endings, lines);
            for (const a of [0, 1])
              for (const b of [0, 1]) {
                const saved = reverse ? [b, a, 1, 1] : [1, 1, a, b];
                const expected = answerTrace(shared, endings, lines, saved);
                const actual = success(
                  checkPaths(checked.paths, { counts: savedCounts(saved) }),
                ).worstCase;
                if (JSON.stringify(actual) !== JSON.stringify(expected))
                  disagreements.push({ source, saved, actual, expected });
                if (a === 1 && b === 1) {
                  freshCases++;
                  expect(checked.worstCase, source).toEqual(actual);
                }
                cases++;
              }
          }
  expect([cases, freshCases]).toEqual([256, 64]);
  expect(disagreements.length, JSON.stringify(disagreements[0], null, 2)).toBe(0);
});

it("pinned: F6 a spent final send needs a live refill from a different child", () => {
  const child = finalChild();
  for (const shared of either)
    for (const reverse of either) {
      const group = [sendLine(sent, 1, sent), sendLine(closed, 1, sent), sendLine(closed, 1, sent)];
      const lines = reverse ? group.toReversed() : group;
      const saved = reverse ? [0, 0, 1] : [1, 0, 0];
      for (const endings of [[closed], [sent], []]) {
        const { checked } = answerScript(child, shared, endings, lines);
        const expected = known(shared || endings.includes(sent) ? 1 : 3);
        expect(answerTrace(shared, endings, lines, saved)).toEqual(expected);
        expect(
          success(checkPaths(checked.paths, { counts: savedCounts(saved) })).worstCase,
        ).toEqual(expected);
      }
    }
});

it.prop(
  "F6 the best last turn replaces only that child's live sends",
  { name: identifier, n: count, m: count, reverse: Schema.Boolean },
  ({ name, n, m, reverse }) => {
    const child = finalChild();
    const native = Program.make("child", { ...blank, events: child.declaration.events });
    const firstEnd = "left: closed";
    const otherEnd = "right: sent";
    const lines = [
      ...Array.from({ length: n + 1 }, () => sendLine(sent, 1, sent)),
      ...Array.from({ length: n + 2 }, () => sendLine(firstEnd, 1, firstEnd)),
      ...Array.from({ length: m + 1 }, () => sendLine(otherEnd, 1, otherEnd)),
      sendLine(retries[0]!, n),
    ];
    if (reverse) lines.reverse();
    const nested = `from . use child, editor, sink
outputs finished {}
child as left
child as right
editor as first
sink as worker
${sendsToWorker(lines, (source) => source)}
@left: sent -> ordinary
@left: closed -> finished!
@right: sent -> finished!
@right: closed -> ordinary
@first: edited -> ordinary`;
    const leftLive = n + 1;
    const leftLast = n + 2;
    const rightLast = m + 1;
    const separate = n + Math.max(leftLast, leftLive + rightLast);
    expect(
      success(inspect(nested, [child, selection(editor), selection(sink)], "parent")).worstCase,
    ).toEqual(known(separate));
    const outer = `from . use editor, sink
use @left
use @${name}
outputs finished {}
editor as first
sink as worker
${sendsToWorker(lines, (source) => source.replace(/^right:/, name + ":"))}
@left: closed -> finished!
@first: edited -> ordinary`;
    for (const role of [child, selection(native)]) {
      const { paths } = success(
        inspectScript({
          ...file(outer, [selection(editor), selection(sink)], "parent"),
          actors: new Map([
            ["left", role],
            [name, role],
          ]),
        }),
      );
      for (const shared of either) {
        const bindings = new Map([
          ["left", actor(1)],
          [name, actor(shared ? 1 : 2)],
        ]);
        const final = shared ? Math.max(leftLive + rightLast, leftLast) : leftLast + rightLast;
        expect(success(checkPaths(paths, { bindings })).worstCase).toEqual(known(n + final));
      }
    }
  },
  checks,
);

it.prop(
  "F6 opposing final refills can supply only the sends that go second",
  { first: count, second: count, reverse: Schema.Boolean },
  ({ first, second, reverse }) => {
    const group = [
      ...Array.from({ length: first }, () => sendLine(sent, 1, closed)),
      ...Array.from({ length: second }, () => sendLine(closed, 1, sent)),
    ];
    const lines = reverse ? group.toReversed() : group;
    const { checked } = answerScript(finalChild(), false, [], lines);
    expect(checked.worstCase).toEqual(known(first + second));
    const saved = lines.map(() => 0);
    const expected = known(Math.max(first, second));
    expect(answerTrace(false, [], lines, saved)).toEqual(expected);
    expect(success(checkPaths(checked.paths, { counts: savedCounts(saved) })).worstCase).toEqual(
      expected,
    );
  },
  checks,
);
it("scenario: F6 a native exit and a saved answer compete for the same child", () => {
  const child = finalChild();
  const archive = Program.make("archive", {
    ...blank,
    inputs: { record: Schema.Struct({ reason: Process.ExitReason }).annotate({ actions: [] }) },
  });
  for (const shared of either) {
    const checked = success(
      inspect(
        `from . use child, archive, sink
child as left
${shared ? "" : "child as right"}
archive as history
sink as worker
@left: sent -> @worker.edit { notes: commit } max 2 then -> ordinary
@left: closed -> ordinary
${shared ? "" : "@right: sent -> ordinary\n@right: closed -> ordinary"}
@${shared ? "left" : "right"}: ended -> @history.record max 2 then -> ordinary`,
        [child, selection(archive), selection(sink)],
        "parent",
      ),
    );
    expect(checked.worstCase).toEqual(known(shared ? 1 : 2));
  }
});

it.prop(
  "F6 listeners sharing an actor cannot choose different final answers",
  { size: count, name: identifier },
  ({ size, name }) => {
    const native = Program.make("reply", { ...blank, events: finalChild().declaration.events });
    const { paths } = success(
      inspectScript({
        ...file(
          `from . use sink
use @${name}
sink as worker
@${name}: sent -> @worker.edit${passNotes} max ${size} then -> ordinary
@${name}: closed -> @worker.edit${passNotes} max ${size} then -> ordinary`,
          [selection(sink)],
        ),
        actors: new Map([[name, selection(native)]]),
      }),
    );
    const bindings = new Map([[name, actor(1)]]);
    const counts = savedCounts([size, 0]);
    for (const same of either) {
      for (const match of either) {
        const existing = [
          {
            paths,
            bindings: new Map([[name, actor(same ? 1 : 2)]]),
            counts: savedCounts(match ? [size, 0] : [0, size]),
          },
        ];
        expect(success(checkPaths(paths, { bindings, counts, existing })).worstCase).toEqual(
          same && !match ? { _tag: "unknown" } : known(2),
        );
      }
    }
  },
  checks,
);

it.prop(
  "F6 listeners sharing final actors cannot both take incompatible last turns",
  { size: count, reverse: Schema.Boolean },
  ({ size, reverse }) => {
    const native = Program.make("reply", { ...blank, events: finalChild().declaration.events });
    const listener = (early: string, last: string) => {
      const lines = Array.from({ length: size }, () => sendLine(early + ": sent", 1));
      lines.push(sendLine(last + ": sent", 1));
      if (reverse) lines.reverse();
      return success(
        inspectScript({
          ...file(
            `from . use sink
use @left
use @right
outputs finished {}
sink as worker
${sendsToWorker(lines, (event) => event)}
@${last}: sent -> finished!`,
            [selection(sink)],
          ),
          actors: new Map([
            ["left", selection(native)],
            ["right", selection(native)],
          ]),
        }),
      ).paths;
    };
    const paths = listener("left", "right");
    const peer = listener("right", "left");
    const bindings = new Map([
      ["left", actor(1)],
      ["right", actor(2)],
    ]);
    for (const same of either) {
      const existing = [
        {
          paths: peer,
          bindings: same
            ? bindings
            : new Map([
                ["left", actor(3)],
                ["right", actor(4)],
              ]),
        },
      ];
      expect(success(checkPaths(paths, { bindings, existing })).worstCase).toEqual(
        same ? { _tag: "unknown" } : known(2 * (size + 1)),
      );
    }
  },
  checks,
);

it.prop(
  "F6 a competing answer cannot supply an independent child's required refill",
  { size: count, reverse: Schema.Boolean },
  ({ size, reverse }) => {
    for (const same of either) {
      const reply = same ? clocks[0]! : "clock: closed";
      const group = [
        sendLine(closed, 1, clocks[0]),
        ...Array.from({ length: size }, () => sendLine(reply, 1)),
      ];
      const lines = reverse ? group.toReversed() : group;
      const saved = reverse
        ? [...Array<number>(size).fill(1), 0]
        : [0, ...Array<number>(size).fill(1)];
      const { checked } = answerScript(finalChild(), false, [], lines);
      const expected = same ? known(size + 1) : { _tag: "unknown" };
      expect(answerTrace(false, [], lines, saved)).toEqual(known(same ? size + 1 : size));
      expect(success(checkPaths(checked.paths, { counts: savedCounts(saved) })).worstCase).toEqual(
        expected,
      );
    }
  },
  checks,
);

it.prop(
  "F6 branching final refill cycles stay unknown when one omitted dependency cannot free the rest",
  { size: count, reverse: Schema.Boolean },
  ({ size, reverse }) => {
    const clock = clocks[0]!;
    for (const branching of either) {
      const group = [
        sendLine(sent, 1, clock),
        sendLine(closed, 1, sent),
        sendLine(clock, 1, branching ? sent : closed),
      ];
      if (branching) group.push(sendLine(sent, 1, closed));
      for (let extra = 1; extra < size; extra++) group.push(sendLine(closed, 1, sent));
      const lines = reverse ? group.toReversed() : group;
      const saved = lines.map(() => 0);
      const { checked } = answerScript(finalChild(), false, [], lines);
      const trace = answerTrace(false, [], lines, saved);
      expect(trace).toEqual(known(size + 1));
      expect(success(checkPaths(checked.paths, { counts: savedCounts(saved) })).worstCase).toEqual(
        branching ? { _tag: "unknown" } : trace,
      );
    }
  },
  checks,
);

it.prop(
  "F6 opposite final refill dependencies from different listeners stay unknown",
  { size: count, reverse: Schema.Boolean },
  ({ size, reverse }) => {
    const native = Program.make("reply", { ...blank, events: finalChild().declaration.events });
    const listener = (source: string, clock: string) =>
      success(
        inspectScript({
          ...file(
            `from . use sink
use @left
use @right
sink as worker
@${source}: sent -> @worker.edit${passNotes} max ${size} per @${clock}: sent then -> ordinary`,
            [selection(sink)],
          ),
          actors: new Map([
            ["left", selection(native)],
            ["right", selection(native)],
          ]),
        }),
      ).paths;
    const paths = listener(reverse ? "right" : "left", reverse ? "left" : "right");
    const peer = listener(reverse ? "left" : "right", reverse ? "right" : "left");
    const bindings = new Map([
      ["left", actor(1)],
      ["right", actor(2)],
    ]);
    const counts = savedCounts([0]);
    for (const same of either) {
      const existing = [
        {
          paths: peer,
          counts,
          bindings: same
            ? bindings
            : new Map([
                ["left", actor(3)],
                ["right", actor(4)],
              ]),
        },
      ];
      expect(success(checkPaths(paths, { bindings, counts, existing })).worstCase).toEqual(
        same ? { _tag: "unknown" } : known(2),
      );
    }
  },
  checks,
);

type TraceSend = SendLine & { readonly owner: string };
type TraceTurn = {
  readonly event: string;
  readonly producer: string;
  readonly ends: readonly string[];
};

// The fixture names each ready result, the listeners it retires and who
// owns each counter. The model does not read the checked routes or caps.
function roundsInTrace(
  turns: readonly TraceTurn[],
  lines: readonly TraceSend[],
  saved: readonly number[],
) {
  const pending = [{ saved, ended: new Set<string>(), score: 0 }];
  const best = new Map<string, number>();
  let rounds = 0;
  for (const state of pending) {
    const key = JSON.stringify([[...state.ended].sort(), state.saved]);
    if ((best.get(key) ?? -1) >= state.score) continue;
    best.set(key, state.score);
    for (const { event, producer, ends } of turns) {
      if (state.ended.has(producer)) continue;
      let score = state.score;
      const saved = lines.map(({ owner, source, refill, cap }, i) => {
        const available = state.saved[i]!;
        if (state.ended.has(owner)) return available;
        const count = refill === event ? cap : available;
        if (source !== event || !count) return count;
        score++;
        return count - 1;
      });
      rounds = Math.max(rounds, score);
      pending.push({ saved, ended: new Set([...state.ended, ...ends]), score });
    }
  }
  return rounds;
}

it("scenario: F6 an internal last send follows the child's winning answer", () => {
  const disagreements: unknown[] = [];
  let cases = 0;
  for (const shared of either)
    for (const innerAnswer of ["sent", "closed"])
      for (const outerAnswer of ["sent", "closed"])
        for (const innerFirst of either) {
          const inner = innerAnswer === "sent" ? "first" : "second";
          const endings = ["@first: edited -> sent!", "@second: edited -> closed!"];
          const send = `@${inner}: edited -> @worker.edit${passNotes} max 2 then -> ordinary`;
          const child = success(
            inspect(
              `from . use editor, sink
inputs start first.edit
       finish second.edit
outputs sent { commit }
        closed { commit }
editor as first
editor as second
sink as worker
${(innerFirst ? [send, ...endings] : [...endings, send]).join("\n")}`,
              [selection(editor), selection(sink)],
              "child",
            ),
          );
          const target = shared ? "left" : "right";
          const outerSend = { ...sendLine(`${target}: ${outerAnswer}`, 2), owner: "parent" };
          const names = shared ? ["left"] : ["left", "right"];
          const source = `from . use child, sink
inputs start left.start
       finish left.finish${shared ? "" : "\n       openright right.start\n       closeright right.finish"}
${names.map((name) => `child as ${name}`).join("\n")}
sink as worker
${sendsToWorker([outerSend], (event) => event)}
${names.flatMap((name) => ["sent", "closed", "ordinary"].map((answer) => `@${name}: ${answer} -> ordinary`)).join("\n")}`;
          const choice = { ...selection(child.declaration), paths: child.paths };
          const result = success(inspect(source, [choice, selection(sink)], "parent"));
          const turns = names.flatMap((name) =>
            ["sent", "closed"].map((answer) => ({
              event: `${name}: ${answer}`,
              producer: name,
              ends: [name],
            })),
          );
          const sends = [
            ...names.map((owner) => ({ ...sendLine(`${owner}: ${innerAnswer}`, 2), owner })),
            outerSend,
          ];
          for (let inside = 0; inside <= 2; inside++)
            for (let outside = 0; outside <= 2; outside++) {
              const counts = [
                ...names.map((_, i) => ({
                  path: [i],
                  line: innerFirst ? 0 : 2,
                  remaining: inside,
                })),
                { path: [], line: 0, remaining: outside },
              ];
              const expected = known(
                roundsInTrace(turns, sends, [...names.map(() => inside), outside]),
              );
              const actual = success(checkPaths(result.paths, { counts })).worstCase;
              if (JSON.stringify(actual) !== JSON.stringify(expected))
                disagreements.push({ shared, innerAnswer, outerAnswer, counts, expected, actual });
              if (inside === 2 && outside === 2) expect(result.worstCase).toEqual(actual);
              cases++;
            }
        }
  expect(cases).toBe(144);
  expect(disagreements.length, JSON.stringify(disagreements[0])).toBe(0);
});

it("scenario: F6 a final refill cannot revive its own ordinary producer", () => {
  const child = success(
    inspect(
      `from . use editor
inputs start first.edit
       finish second.edit
outputs closed { commit }
editor as first
editor as second
@first: edited -> progress
@second: edited -> closed!`,
      [selection(editor)],
      "child",
    ),
  );
  const choice = { ...selection(child.declaration), paths: child.paths };
  const disagreements: unknown[] = [];
  let cases = 0;
  for (const shared of either)
    for (const aliases of either)
      for (const closeParent of either)
        for (const reverse of either) {
          const names = shared ? ["left"] : ["left", "right"];
          const clock = shared ? "left" : "right";
          const chosen = aliases ? "right" : clock;
          const send = { ...sendLine("left: progress", 2, `${chosen}: closed`), owner: "parent" };
          const edges = [
            sendsToWorker([send], (event) => event),
            ...["left", "right"]
              .slice(0, shared && !aliases ? 1 : 2)
              .flatMap((name) => [
                `@${name}: progress -> ordinary`,
                `@${name}: closed -> ${closeParent && name === chosen ? "done!" : "ordinary"}`,
              ]),
          ];
          const source = `from . use ${aliases ? "sink" : "child, sink"}
${aliases ? "use @left\nuse @right" : names.map((name) => `child as ${name}`).join("\n")}
${closeParent ? "outputs done {}" : ""}
sink as worker
${(reverse ? edges.toReversed() : edges).join("\n")}`;
          const result = success(
            aliases
              ? inspectScript({
                  ...file(source, [selection(sink)], "parent"),
                  actors: new Map([
                    ["left", choice],
                    ["right", choice],
                  ]),
                })
              : inspect(source, [choice, selection(sink)], "parent"),
          );
          const bindings = aliases
            ? new Map([
                ["left", actor(1)],
                ["right", actor(shared ? 1 : 2)],
              ])
            : undefined;
          const turns = names.flatMap((name) => [
            { event: `${name}: progress`, producer: name, ends: [] },
            {
              event: `${name}: closed`,
              producer: name,
              ends: [name, ...(closeParent && name === clock ? ["parent"] : [])],
            },
          ]);
          for (let saved = 0; saved <= 2; saved++) {
            const counts = [{ path: [], line: reverse ? edges.length - 1 : 0, remaining: saved }];
            const expected = known(
              roundsInTrace(turns, [{ ...send, refill: `${clock}: closed` }], [saved]),
            );
            const actual = success(
              checkPaths(result.paths, { counts, ...(bindings ? { bindings } : {}) }),
            ).worstCase;
            if (JSON.stringify(actual) !== JSON.stringify(expected))
              disagreements.push({ shared, aliases, closeParent, counts, expected, actual });
            cases++;
          }
        }
  expect(cases).toBe(48);
  expect(disagreements.length, JSON.stringify(disagreements[0])).toBe(0);
});

it("scenario: F6 a forwarded refill cannot revive its own ordinary producer", () => {
  const child = success(
    inspect(
      `from . use editor
inputs start first.edit
       finish second.edit
outputs closed { commit }
editor as first
editor as second
@first: edited -> progress
@second: edited -> closed!`,
      [selection(editor)],
      "child",
    ),
  );
  const wrapped = through({ ...selection(child.declaration), paths: child.paths });
  for (const choice of [wrapped, through(wrapped, "relay")]) {
    const script = {
      ...file(
        `from . use sink
use @left
use @right
sink as worker
${sendsToWorker([sendLine("left: progress", 2, "right: closed")], (event) => event)}
@right: progress -> seen
@left: closed -> seen`,
        [selection(sink)],
      ),
      actors: new Map([
        ["left", choice],
        ["right", choice],
      ]),
    };
    const checked = success(checkScript(script, {}));
    expect(success(inspectScript(script)).worstCase).toEqual(known(4));
    expect(checked.worstCase).toEqual(known(4));
    for (const shared of either)
      for (const remaining of [0, 1, 2]) {
        const bindings = new Map([
          ["left", actor(1)],
          ["right", actor(shared ? 1 : 2)],
        ]);
        const counts = savedCounts([remaining]);
        expect
          .soft(success(checkPaths(checked.paths, { bindings, counts })).worstCase)
          .toEqual(known(remaining + (shared ? 0 : 2)));
      }
  }
});

it("scenario: F6 a listener can end without sending on a shared final event", () => {
  const native = Program.make("reply", { ...blank, events: finalChild().declaration.events });
  const listener = (send: string, end: string | undefined, reverse: boolean) => {
    const lines = [`@${send}: sent -> @worker.edit${passNotes} max 1 then -> ordinary`];
    if (end) lines.push(`@${end}: sent -> done!`);
    return success(
      inspectScript({
        ...file(
          `from . use sink
use @left
use @right
${end ? "outputs done {}" : ""}
sink as worker
${(reverse ? lines.toReversed() : lines).join("\n")}`,
          [selection(sink)],
        ),
        actors: new Map([
          ["left", selection(native)],
          ["right", selection(native)],
        ]),
      }),
    ).paths;
  };
  const disagreements: unknown[] = [];
  let cases = 0;
  for (const shared of either)
    for (const aligned of either)
      for (const bothEnd of either)
        for (const reverse of either) {
          const paths = listener("left", "right", reverse);
          const peerSend = aligned ? "left" : "right";
          const peerEnd = aligned ? "right" : "left";
          const peer = listener(peerSend, bothEnd ? peerEnd : undefined, reverse);
          const bindings = new Map([
            ["left", actor(1)],
            ["right", actor(2)],
          ]);
          const other = shared
            ? bindings
            : new Map([
                ["left", actor(3)],
                ["right", actor(4)],
              ]);
          const actualPeer = (role: string) => (shared ? role : `peer-${role}`);
          const first = "left: sent";
          const second = `${actualPeer(peerSend)}: sent`;
          const actors = shared ? ["left", "right"] : ["left", "right", "peer-left", "peer-right"];
          const turns = actors.flatMap((producer) =>
            ["sent", "closed"].map((event) => ({
              event: `${producer}: ${event}`,
              producer,
              ends: [
                producer,
                ...(event === "sent" && producer === "right" ? ["parent"] : []),
                ...(event === "sent" && bothEnd && producer === actualPeer(peerEnd)
                  ? ["peer"]
                  : []),
              ],
            })),
          );
          for (const left of [0, 1])
            for (const right of [0, 1]) {
              const sends = [
                { ...sendLine(first, 1), owner: "parent" },
                { ...sendLine(second, 1), owner: "peer" },
              ];
              const trace = roundsInTrace(turns, sends, [left, right]);
              const counts = (remaining: number) => [
                { path: [], line: reverse && bothEnd ? 1 : 0, remaining },
              ];
              const firstCounts = [{ path: [], line: reverse ? 1 : 0, remaining: left }];
              const actual = success(
                checkPaths(paths, {
                  bindings,
                  counts: firstCounts,
                  existing: [{ paths: peer, bindings: other, counts: counts(right) }],
                }),
              ).worstCase;
              if (
                (actual._tag === "known" && actual.rounds !== trace) ||
                (!(shared && !aligned && bothEnd && left && right) && actual._tag !== "known")
              )
                disagreements.push({
                  shared,
                  aligned,
                  bothEnd,
                  reverse,
                  left,
                  right,
                  trace,
                  actual,
                });
              cases++;
            }
        }
  expect(cases).toBe(64);
  expect(disagreements.length, JSON.stringify(disagreements[0])).toBe(0);
});

it.prop(
  "F6 simple final refill rings use exact arithmetic at the safe limit",
  { reverse: Schema.Boolean },
  ({ reverse }) => {
    const cap = Number.MAX_SAFE_INTEGER;
    const clock = clocks[0]!;
    for (const size of [cap - 3, cap - 2, cap - 1, cap]) {
      const group = [
        sendLine(sent, 1, clock),
        sendLine(closed, 1, sent),
        sendLine(clock, 1, closed),
        sendLine(retries[0]!, size),
      ];
      const lines = reverse ? group.toReversed() : group;
      const { checked } = answerScript(finalChild(), false, [], lines);
      const counts = savedCounts(reverse ? [size, 0, 0, 0] : [0, 0, 0, size]);
      expect(success(checkPaths(checked.paths, { counts })).worstCase).toEqual(
        size <= cap - 2 ? known(size + 2) : { _tag: "unknown" },
      );
    }
  },
  checks,
);

it("scenario: F6 a forwarded ending keeps a deeper child's send tied to its answer", () => {
  const child = success(
    inspect(
      `from . use editor, sink
inputs start first.edit
       finish second.edit
outputs sent { commit }
        closed { commit }
editor as first
editor as second
sink as worker
@first: edited -> @worker.edit${passNotes} max 1 then -> ordinary
@first: edited -> sent!
@second: edited -> closed!`,
      [selection(editor), selection(sink)],
      "child",
    ),
  );
  const wrapper = success(
    inspect(
      `from . use child
inputs start child.start
       finish child.finish
outputs sent { commit }
        closed { commit }
child as child
@child: sent -> sent!
@child: closed -> closed!
@child: ordinary -> ordinary`,
      [{ ...selection(child.declaration), paths: child.paths }],
      "wrapper",
    ),
  );
  const result = success(
    inspect(
      `from . use wrapper, sink
inputs start wrapper.start
       finish wrapper.finish
wrapper as wrapper
sink as worker
@wrapper: sent -> ordinary
@wrapper: closed -> @worker.edit${passNotes} max 1 then -> ordinary
@wrapper: ordinary -> ordinary`,
      [{ ...selection(wrapper.declaration), paths: wrapper.paths }, selection(sink)],
      "parent",
    ),
  );
  expect(result.worstCase).toEqual({ _tag: "unknown" });
});

function siblingRefills(depth: number) {
  const child = success(
    inspect(
      `from . use editor
inputs start first.edit
       finish second.edit
outputs closed { commit }
editor as first
editor as second
@first: edited -> progress
@second: edited -> closed!`,
      [selection(editor)],
      "child",
    ),
  );
  let choice = { ...selection(child.declaration), paths: child.paths };
  for (let i = 0; i < depth; i++) choice = through(choice, "relay" + i);
  const name = choice.declaration.name;
  const disagreements: unknown[] = [];
  let unknown = 0;
  let cases = 0;
  for (const cap of [1, 2])
    for (const leftEvent of ["progress", "closed"])
      for (const rightEvent of ["progress", "closed"])
        for (const leftClock of [undefined, "left", "right"])
          for (const rightClock of [undefined, "right", "left"])
            for (const endings of [[], ["left"], ["right"], ["left", "right"]])
              for (const reverse of either) {
                const pair = [
                  sendLine(`left: ${leftEvent}`, cap, leftClock && `${leftClock}: closed`),
                  sendLine(`right: ${rightEvent}`, cap, rightClock && `${rightClock}: closed`),
                ];
                const lines = reverse ? pair.toReversed() : pair;
                const source = `from . use ${name}, sink
inputs leftstart left.start
       leftfinish left.finish
       rightstart right.start
       rightfinish right.finish
${endings.length ? "outputs done {}" : ""}
${name} as left
${name} as right
sink as worker
${sendsToWorker(lines, (event) => event)}
@left: progress -> ordinary
@left: closed -> ${endings.includes("left") ? "done!" : "ordinary"}
@right: progress -> ordinary
@right: closed -> ${endings.includes("right") ? "done!" : "ordinary"}`;
                const checked = success(inspect(source, [choice, selection(sink)], "parent"));
                const turns = ["left", "right"].flatMap((producer) => [
                  { event: `${producer}: progress`, producer, ends: [] },
                  {
                    event: `${producer}: closed`,
                    producer,
                    ends: [producer, ...(endings.includes(producer) ? ["parent"] : [])],
                  },
                ]);
                const sends = lines.map((line) => ({ ...line, owner: "parent" }));
                const independent = leftClock !== "right" || rightClock !== "left";
                const bothFinal = leftEvent === "closed" && rightEvent === "closed";
                for (const a of [0, cap])
                  for (const b of [0, cap]) {
                    const saved = reverse ? [b, a] : [a, b];
                    const trace = roundsInTrace(turns, sends, saved);
                    const actual = success(
                      checkPaths(checked.paths, { counts: savedCounts(saved) }),
                    ).worstCase;
                    if (a && b) expect(checked.worstCase).toEqual(actual);
                    if (actual._tag === "unknown") unknown++;
                    const control =
                      independent ||
                      bothFinal ||
                      endings.length > 0 ||
                      (leftEvent === "closed" && a > 0) ||
                      (rightEvent === "closed" && b > 0);
                    if (actual._tag === "known" ? actual.rounds !== trace : control)
                      disagreements.push({
                        cap,
                        leftEvent,
                        rightEvent,
                        leftClock,
                        rightClock,
                        endings,
                        reverse,
                        saved,
                        actual,
                        trace,
                      });
                    cases++;
                  }
              }
  expect(cases).toBe(2304);
  expect(disagreements.length, JSON.stringify({ first: disagreements[0], unknown })).toBe(0);
}

it.each([0, 1, 2])(
  "scenario: F6 sibling refills can only be spent while their producers live (%i wrappers)",
  siblingRefills,
);

it("scenario: F6 an ending may be required only to refill a different listener", () => {
  const native = Program.make("reply", { ...blank, events: finalChild().declaration.events });
  const roles = ["first", "second", "clock"];
  const listener = (send: SendLine, ending: string | undefined, reverse: boolean) => {
    const lines = [sendsToWorker([send], (event) => event)];
    if (ending) lines.push(`@${ending}: sent -> done!`);
    return success(
      inspectScript({
        ...file(
          `from . use sink
${roles.map((role) => "use @" + role).join("\n")}
${ending ? "outputs done {}" : ""}
sink as worker
${(reverse ? lines.toReversed() : lines).join("\n")}`,
          [selection(sink)],
        ),
        actors: new Map(roles.map((role) => [role, selection(native)])),
      }),
    ).paths;
  };
  const disagreements: unknown[] = [];
  let cases = 0;
  for (const shared of either)
    for (const firstEnds of either)
      for (const secondEnds of either)
        for (const reverse of either) {
          const send = { ...sendLine("first: sent", 1, "clock: sent"), owner: "parent" };
          const peer = sendLine("second: sent", 1);
          const paths = listener(send, firstEnds ? "second" : undefined, reverse);
          const peerPaths = listener(peer, secondEnds ? "clock" : undefined, reverse);
          const bindings = new Map(roles.map((role, i) => [role, actor(i + 1)]));
          const other = shared ? bindings : new Map(roles.map((role, i) => [role, actor(i + 4)]));
          const peerRole = (role: string) => (shared ? role : `peer-${role}`);
          const names = shared ? roles : [...roles, ...roles.map(peerRole)];
          const turns = names.flatMap((producer) =>
            ["sent", "closed"].map((event) => ({
              event: `${producer}: ${event}`,
              producer,
              ends: [
                producer,
                ...(event === "sent" && firstEnds && producer === "second" ? ["parent"] : []),
                ...(event === "sent" && secondEnds && producer === peerRole("clock")
                  ? ["peer"]
                  : []),
              ],
            })),
          );
          for (const a of [0, 1])
            for (const b of [0, 1]) {
              const trace = roundsInTrace(
                turns,
                [send, { ...peer, source: `${peerRole("second")}: sent`, owner: "peer" }],
                [a, b],
              );
              const counts = [{ path: [], line: reverse && firstEnds ? 1 : 0, remaining: a }];
              const peerCounts = [{ path: [], line: reverse && secondEnds ? 1 : 0, remaining: b }];
              const actual = success(
                checkPaths(paths, {
                  bindings,
                  counts,
                  existing: [{ paths: peerPaths, bindings: other, counts: peerCounts }],
                }),
              ).worstCase;
              const conflict = shared && firstEnds && secondEnds && !a && !!b;
              if (actual._tag === "known" ? actual.rounds !== trace : !conflict)
                disagreements.push({ shared, firstEnds, secondEnds, reverse, a, b, trace, actual });
              cases++;
            }
        }
  expect(cases).toBe(64);
  expect(disagreements.length, JSON.stringify(disagreements[0])).toBe(0);
});

it("scenario: F6 an ordinary last spend can compete with its producer's final answer", () => {
  const child = success(
    inspect(
      `from . use editor
inputs start first.edit
       finish second.edit
outputs closed { commit }
editor as first
editor as second
@first: edited -> progress
@second: edited -> closed!`,
      [selection(editor)],
      "child",
    ),
  );
  const choice = { ...selection(child.declaration), paths: child.paths };
  const disagreements: unknown[] = [];
  let unknown = 0;
  let cases = 0;
  for (const same of either)
    for (const refill of [undefined, "left: closed", "clock: closed"])
      for (const ending of [
        undefined,
        "left: progress",
        "left: closed",
        "right: closed",
        "clock: closed",
      ])
        for (const reverse of either) {
          const first = sendLine("left: progress", 1, refill);
          const second = sendLine(`${same ? "left" : "right"}: closed`, 1);
          const lines = reverse ? [second, first] : [first, second];
          const names = ["left", "right", "clock"];
          const events = names.flatMap((name) => [`${name}: progress`, `${name}: closed`]);
          const source = `from . use child, sink
inputs leftstart left.start
       leftfinish left.finish
       rightstart right.start
       rightfinish right.finish
       clockstart clock.start
       clockfinish clock.finish
${ending ? "outputs done {}" : ""}
child as left
child as right
child as clock
sink as worker
${sendsToWorker(lines, (event) => event)}
${events.map((event) => `@${event} -> ${event === ending ? "done!" : "ordinary"}`).join("\n")}`;
          const checked = success(inspect(source, [choice, selection(sink)], "parent"));
          const turns = events.map((event) => {
            const producer = event.split(":")[0]!;
            return {
              event,
              producer,
              ends: [
                ...(event.endsWith("closed") ? [producer] : []),
                ...(ending === event ? ["parent"] : []),
              ],
            };
          });
          const sends = lines.map((line) => ({ ...line, owner: "parent" }));
          for (const a of [0, 1])
            for (const b of [0, 1]) {
              const saved = reverse ? [b, a] : [a, b];
              const trace = roundsInTrace(turns, sends, saved);
              const actual = success(
                checkPaths(checked.paths, { counts: savedCounts(saved) }),
              ).worstCase;
              if (a && b) expect(checked.worstCase).toEqual(actual);
              const contest =
                same && ending === "left: progress" && b && (a || refill === "clock: closed");
              if (actual._tag === "unknown") unknown++;
              if (actual._tag === "known" ? actual.rounds !== trace : !contest)
                disagreements.push({ same, refill, ending, saved, actual, trace });
              cases++;
            }
        }
  expect(cases).toBe(240);
  expect(disagreements.length, JSON.stringify({ first: disagreements[0], unknown })).toBe(0);
});

it("scenario: F6 an ordinary spend can end a different listener on that occurrence", () => {
  const native = Program.make("reply", {
    ...blank,
    events: { progress: complete, closed: complete.annotate({ final: true }) },
  });
  const names = ["first", "second", "clock"];
  const listener = (send: SendLine, ending: string | undefined, reverse: boolean) => {
    const lines = [sendsToWorker([send], (event) => event)];
    if (ending) lines.push(`@${ending} -> done!`);
    return success(
      inspectScript({
        ...file(
          `from . use sink
${names.map((role) => "use @" + role).join("\n")}
${ending ? "outputs done {}" : ""}
sink as worker
${(reverse ? lines.toReversed() : lines).join("\n")}`,
          [selection(sink)],
        ),
        actors: new Map(names.map((name) => [name, selection(native)])),
      }),
    ).paths;
  };
  const disagreements: unknown[] = [];
  let unknown = 0;
  let cases = 0;
  for (const shared of either)
    for (const peerRefills of either)
      for (const secondEvent of ["progress", "closed"])
        for (const firstEnd of [undefined, "second: progress", "second: closed"])
          for (const secondEnd of [undefined, "first: progress", "first: closed"])
            for (const reverse of either) {
              const first = { ...sendLine("first: progress", 1, "clock: closed"), owner: "parent" };
              const second = sendLine(
                `second: ${secondEvent}`,
                1,
                peerRefills ? "clock: closed" : undefined,
              );
              const paths = listener(first, firstEnd, reverse);
              const peer = listener(second, secondEnd, reverse);
              const bindings = new Map(names.map((name, i) => [name, actor(i + 1)]));
              const other = shared
                ? bindings
                : new Map(names.map((name, i) => [name, actor(i + 4)]));
              const peerEvent = (event: string) => (shared ? event : "peer-" + event);
              const producers = shared ? names : [...names, ...names.map(peerEvent)];
              const turns = producers.flatMap((producer) =>
                ["progress", "closed"].map((kind) => {
                  const event = `${producer}: ${kind}`;
                  return {
                    event,
                    producer,
                    ends: [
                      ...(kind === "closed" ? [producer] : []),
                      ...(event === firstEnd ? ["parent"] : []),
                      ...(secondEnd && event === peerEvent(secondEnd) ? ["peer"] : []),
                    ],
                  };
                }),
              );
              for (const a of [0, 1])
                for (const b of [0, 1]) {
                  const peerSend = {
                    ...second,
                    owner: "peer",
                    source: peerEvent(second.source),
                    ...(second.refill ? { refill: peerEvent(second.refill) } : {}),
                  };
                  const trace = roundsInTrace(turns, [first, peerSend], [a, b]);
                  const independent =
                    roundsInTrace(turns, [first], [a]) + roundsInTrace(turns, [peerSend], [b]);
                  const firstCounts = [
                    { path: [], line: reverse && firstEnd ? 1 : 0, remaining: a },
                  ];
                  const secondCounts = [
                    { path: [], line: reverse && secondEnd ? 1 : 0, remaining: b },
                  ];
                  const actual = success(
                    checkPaths(paths, {
                      bindings,
                      counts: firstCounts,
                      existing: [{ paths: peer, bindings: other, counts: secondCounts }],
                    }),
                  ).worstCase;
                  if (actual._tag === "unknown") unknown++;
                  if (actual._tag === "known" ? actual.rounds !== trace : trace === independent)
                    disagreements.push({
                      shared,
                      peerRefills,
                      secondEvent,
                      firstEnd,
                      secondEnd,
                      reverse,
                      a,
                      b,
                      trace,
                      actual,
                    });
                  cases++;
                }
            }
  // Both listeners can score the same occurrence before either ends.
  const bindings = new Map(names.map((name, i) => [name, actor(i + 1)]));
  const sharedSend = sendLine("first: progress", 1, "clock: closed");
  for (const reverse of either) {
    const paths = listener(sharedSend, sharedSend.source, reverse);
    for (const left of [0, 1])
      for (const right of [0, 1]) {
        const counts = (remaining: number) => [{ path: [], line: reverse ? 1 : 0, remaining }];
        expect(
          success(
            checkPaths(paths, {
              bindings,
              counts: counts(left),
              existing: [{ paths, bindings, counts: counts(right) }],
            }),
          ).worstCase,
        ).toEqual(known(2));
      }
  }
  expect(cases).toBe(576);
  expect(disagreements.length, JSON.stringify({ first: disagreements[0], unknown })).toBe(0);
});

it("scenario: F6 an ordinary occurrence can end another spend's producer", () => {
  const native = Program.make("reply", {
    ...blank,
    events: { progress: complete, closed: complete.annotate({ final: true }) },
  });
  const step = selection(native);
  const checkedProducer = success(
    inspectScript({
      ...file(
        `from . use editor
use @second
inputs start first.edit
outputs closed {}
editor as first
@first: edited -> progress
@second: progress -> closed!`,
        [selection(editor)],
        "producer",
      ),
      actors: new Map([["second", step]]),
    }),
  );
  // The parent calls the producer, so the producer's `@second` is the parent's.
  const first = {
    ...selection(checkedProducer.declaration),
    paths: checkedProducer.paths,
    uses: checkedProducer.uses,
  };
  const parent = success(
    inspectScript({
      ...file(
        `from . use producer, sink
use @second
use @clock
inputs start first.start
producer as first
sink as worker
@first: progress -> @worker.edit${passNotes} max 1 per @clock: closed then -> ordinary
@first: closed -> ending`,
        [first, selection(sink)],
      ),
      actors: new Map([
        ["second", step],
        ["clock", step],
      ]),
    }),
  ).paths;
  const peer = success(
    inspectScript({
      ...file(
        `from . use sink
use @second
use @clock
outputs done {}
sink as worker
@second: progress -> @worker.edit${passNotes} max 1 then -> ordinary
@clock: closed -> done!`,
        [selection(sink)],
      ),
      actors: new Map([
        ["second", step],
        ["clock", step],
      ]),
    }),
  ).paths;
  const sends = [
    { ...sendLine("first: progress", 1, "clock: closed"), owner: "parent" },
    { ...sendLine("second: progress", 1), owner: "peer" },
  ];
  const disagreements: unknown[] = [];
  let unknown = 0;
  let cases = 0;
  for (const shared of either) {
    const bindings = new Map([
      ["second", actor(shared ? 2 : 4)],
      ["clock", actor(3)],
    ]);
    const other = new Map([
      ["second", actor(2)],
      ["clock", actor(3)],
    ]);
    const turns = [
      { event: "first: progress", producer: "first", ends: [] },
      { event: "second: progress", producer: "second", ends: shared ? ["first"] : [] },
      { event: "clock: closed", producer: "clock", ends: ["clock", "peer"] },
      ...(!shared ? [{ event: "other: progress", producer: "other", ends: ["first"] }] : []),
    ];
    for (const a of [0, 1])
      for (const b of [0, 1]) {
        const trace = roundsInTrace(turns, sends, [a, b]);
        const actual = success(
          checkPaths(parent, {
            bindings,
            counts: savedCounts([a]),
            existing: [{ paths: peer, bindings: other, counts: savedCounts([b]) }],
          }),
        ).worstCase;
        if (actual._tag === "unknown") unknown++;
        if (actual._tag === "known" ? actual.rounds !== trace : !(shared && b))
          disagreements.push({ shared, a, b, trace, actual });
        cases++;
      }
  }
  expect(cases).toBe(8);
  expect(disagreements.length, JSON.stringify({ first: disagreements[0], unknown })).toBe(0);
});

// An ordinary emission may travel through several callers after its producer has ended.
function wrapNotice(depth: number, live: boolean) {
  let choice = twoInputs(live ? "ordinary" : "beside");
  for (let i = 0; i < depth; i++) {
    const child = choice.declaration.name;
    const wrapper = success(
      inspect(
        `from . use ${child}
inputs start inner.start
       finish inner.finish
${child} as inner
@inner: finished -> finished
@inner: reported -> reported
${live ? "" : "@inner: notice -> notice"}`,
        [choice],
        "level" + i,
      ),
    );
    choice = { ...selection(wrapper.declaration), paths: wrapper.paths };
  }
  return choice;
}

it.prop(
  "F1 a caller cannot reach a fallback after its child's only notice",
  { count, depth: integer(1, 3) },
  ({ count, depth }) => {
    for (const steps of [0, depth])
      for (const live of [true, false]) {
        const choice = wrapNotice(steps, live);
        const child = choice.declaration.name;
        const source = `from . use ${child}
inputs fix child.start
outputs done { commit }
        stopped {}
${child} as child
@child: ${live ? "finished" : "notice"} -> waiting max ${count} then -> done!
@child: reported -> stopped!
${live ? "" : "@child: finished -> stopped!"}`;
        const script = file(source, [choice], "caller");
        for (const result of [inspectScript(script), checkScript(script, {})]) {
          if (live) success(result);
          else expect(refusal(result).code).toBe("fix");
        }
        const repair = success(
          inspect(source.replace("inputs fix", "inputs repair"), [choice], "caller"),
        );
        for (let remaining = 0; remaining <= count; remaining++) {
          const result = success(
            checkPaths(repair.paths, { counts: [{ path: [], line: 0, remaining }] }),
          );
          const events = result.outcomes.get("repair")!.map((o) => o.event);
          expect(events.includes("waiting")).toBe(remaining > 0);
          expect(events.includes("done")).toBe(live || remaining === 0);
        }
      }
  },
  checks,
);

it.prop(
  "F6 caller sends spend only the notices a nested child can emit",
  { count, depth: integer(1, 3) },
  ({ count, depth }) => {
    for (const steps of [0, depth])
      for (const live of [true, false]) {
        const choice = wrapNotice(steps, live);
        const child = choice.declaration.name;
        const name = live ? "finished" : "notice";
        const source = `from . use ${child}, sink
inputs invoke child.start
${child} as child
sink as worker
@child: ${name} -> @worker.edit${passNotes} max ${count} then -> seen
@child: reported -> seen
${live ? "" : "@child: finished -> seen"}`;
        const run = (text: string) => success(inspect(text, [choice, selection(sink)], "caller"));
        const checked = run(source);
        for (let remaining = 0; remaining <= count; remaining++) {
          const result = success(
            checkPaths(checked.paths, { counts: [{ path: [], line: 0, remaining }] }),
          );
          expect(result.worstCase).toEqual(known(live ? remaining : Math.min(1, remaining)));
          if (remaining === count) expect(checked.worstCase).toEqual(result.worstCase);
        }
        const self = run(source.replace("then -> seen", `per @child: ${name} then -> seen`));
        expect(self.worstCase).toEqual(live ? { _tag: "unknown" } : known(1));
      }
  },
  checks,
);

it.prop(
  "F1 a continuing push leaves the forwarded fix input live",
  { name: identifier },
  ({ name }) => {
    const final = Program.make("worker", {
      ...blank,
      events: { edited: complete.annotate({ final: true }), stuck: issue },
    });
    const stop =
      task.replace("worker as", "outputs stopped {}\nworker as") + "\n@author: edited -> stopped!";
    for (const [text, declaration, live] of [
      [task, worker, true],
      [task, final, false],
      [stop, worker, false],
    ] as const) {
      const choices = [selection(declaration), selection(sink)];
      const inner = success(inspect(text.replace("inputs fix", "inputs repair"), choices, name));
      const outer = `from . use ${name}
inputs fix child.repair
${name} as child
@child: pushed -> pushed
@child: stuck -> stuck
${text === stop ? "@child: stopped -> stopped" : ""}`;
      for (const script of [
        file(text, choices),
        file(outer, [{ ...selection(inner.declaration), paths: inner.paths }], "caller"),
      ])
        for (const result of [inspectScript(script), checkScript(script, {})]) {
          if (live) success(result);
          else expect(refusal(result).code).toBe("fix");
        }
    }
  },
  checks,
);

it.prop(
  "F2 relaying a question cannot revive its answer destination",
  { depth: integer(1, 3) },
  ({ depth }) => {
    for (const mode of ["ordinary", "final", "beside"] as const) {
      const child = twoInputs(mode);
      const name = mode === "beside" ? "notice" : "finished";
      let relay = `@child: ${name} -> `;
      for (let i = 0; i < depth; i++)
        relay += `@relay${i}.edit${passNotes}\neditor as relay${i}\n@relay${i}: edited -> `;
      for (const separate of [true, false]) {
        const target = separate ? "other" : "child";
        const reports = (step: string) => `@${step}: finished -> seen
@${step}: reported -> seen
${mode === "beside" ? "@" + step + ": notice -> seen" : ""}`;
        const source = `from . use job, editor
inputs invoke child.start
       answer ${target}.finish
job as child
${relay}? -> @${target}.finish
@child: reported -> seen
${mode === "beside" ? "@child: finished -> seen" : ""}
${separate ? "job as other\n" + reports("other") : ""}`;
        const script = file(source, [child, selection(editor)], "caller");
        for (const result of [inspectScript(script), checkScript(script, {})]) {
          if (mode === "ordinary" || separate) success(result);
          else {
            const error = refusal(result);
            expect(error.range.source?.path).toBe("/sample/caller");
            expect(error.related.map((r) => r.source?.path)).toContain("/sample/job");
          }
        }
      }
    }
  },
  checks,
);

it.prop(
  "F4 an owner ending bounds both exhausted and unconditional returns",
  { count, reverse: Schema.Boolean },
  ({ count, reverse }) => {
    for (const prefix of ["early max 1 then -> ", "", `early max ${count} then -> `]) {
      const send = `@left: edited -> ${prefix}@left.edit${passNotes}`;
      const end = `@left: edited -> early max ${count + 1} then -> finished!`;
      const source = `from . use editor
inputs invoke left.edit
outputs finished {}
editor as left
${(reverse ? [end, send] : [send, end]).join("\n")}`;
      const run = (text: string) => inspect(text, [selection(editor)]);
      const unbounded = source.replace("outputs finished {}", "").replace(end, "");
      expect(refusal(run(unbounded)).code).toBe("cycle");
      const checked = success(run(source));
      for (let remaining = 0; remaining <= count + 1; remaining++)
        success(
          checkPaths(checked.paths, { counts: [{ path: [], line: reverse ? 0 : 1, remaining }] }),
        );
    }
  },
  checks,
);

it.prop(
  "F5 F6 borrowed names and listeners share one script allowance per process",
  { name: identifier, count },
  ({ name, count }) => {
    const child = success(
      inspect(
        `from . use editor, sink
inputs edit left.edit
editor as left
sink as worker
@left: edited -> @worker.edit${passNotes} max ${count} then -> done`,
        [selection(editor), selection(sink)],
      ),
    );
    const choice = { ...selection(child.declaration), paths: child.paths };
    const listener = (...names: string[]) =>
      success(
        inspectScript({
          ...file(names.map((n) => `use @${n}\n@${n}: done -> seen`).join("\n"), [], "listener"),
          actors: new Map(names.map((n) => [n, choice])),
        }),
      ).paths;
    const both = listener(name, "second");
    const one = listener(name);
    const other = listener("second");
    for (const same of [false, true]) {
      const bindings = new Map([
        [name, actor(1)],
        ["second", actor(same ? 1 : 2)],
      ]);
      for (let remaining = 0; remaining <= count; remaining++) {
        const saved = (slot: number) => ({ path: [slot], line: 0, remaining });
        const counts = [saved(0)];
        for (const result of [
          checkPaths(both, { bindings, counts: [...counts, saved(1)] }),
          checkPaths(one, { bindings, counts, existing: [{ paths: other, bindings, counts }] }),
        ]) {
          const checked = success(result);
          expect(checked.worstCase).toEqual(known(remaining * (same ? 1 : 2)));
          expect(checked.caps).toHaveLength(remaining ? (same ? 1 : 2) : 0);
        }
      }
    }
  },
  checks,
);

const waitForNotice = (wait: number) =>
  noticeParent.replace(
    "@child: notice -> @child.finish",
    `@child: notice -> waiting max ${wait} then -> @child.finish`,
  );

const through = (choice: Choice, name = "wrapper") => {
  const inner = choice.declaration.name;
  const wrapper = success(
    inspect(
      `from . use ${inner}
${Object.keys(choice.declaration.inputs)
  .map((name) => `inputs ${name} inner.${name}`)
  .join("\n")}
${inner} as inner
${Object.keys(choice.declaration.events)
  .map((event) => `@inner: ${event} -> ${event}`)
  .join("\n")}`,
      [choice],
      name,
    ),
  );
  return { ...selection(wrapper.declaration), paths: wrapper.paths };
};

it("scenario: F1 a caller can get a reply only before its child's last notice", () => {
  let cases = 0;
  for (const reverse of either)
    for (const turns of [1, 2, 3]) {
      const lines = ["notice", `early max ${turns} then -> finished!`];
      const inner = cappedChild(reverse ? lines.toReversed() : lines);
      for (const choice of [inner, through(inner)])
        for (const wait of [1, 2, 3]) {
          const source = waitForNotice(wait).replaceAll("job", choice.declaration.name);
          const script = file(source.replace("inputs repair", "inputs fix"), [choice], "caller");
          for (const result of [inspectScript(script), checkScript(script, {})]) {
            if (wait < turns) success(result);
            else expect(refusal(result).code).toBe("fix");
          }
          const repair = success(inspect(source, [choice], "caller"));
          expect(repair.routes.some((r) => r.send?.input === "finish")).toBe(true);
          for (let live = 0; live <= turns; live++)
            for (let left = 0; left <= wait; left++) {
              const path = choice === inner ? [0] : [0, 0];
              const counts = [
                { path, line: reverse ? 0 : 1, remaining: live },
                { path: [], line: 2, remaining: left },
              ];
              const result = success(checkPaths(repair.paths, { counts }));
              const events = result.outcomes.get("repair")!.map((o) => o.event);
              expect(events.includes("seen")).toBe(true);
              expect(events.includes("done")).toBe(left < live);
              cases++;
            }
        }
    }
  expect(cases).toBe(324);
});

it.prop(
  "F2 the selected notice leaves the relay's answer destination live",
  { count, reverse: Schema.Boolean },
  ({ count, reverse }) => {
    for (const live of either) {
      const lines = ["notice", `early max ${count + Number(live)} then -> finished!`];
      const inner = cappedChild(reverse ? lines.toReversed() : lines);
      for (const choice of [inner, through(inner)]) {
        const source = waitForNotice(count)
          .replaceAll("job", choice.declaration.name)
          .replace("from . use ", "from . use editor, ")
          .replace(
            "inputs repair child.start",
            "inputs repair child.start\n       answer child.finish\neditor as relay",
          )
          .replace(
            "@child.finish { notes: commit }",
            "@relay.edit { notes: commit }\n@relay: edited -> ? -> @child.finish",
          );
        // Both original relays can ask on the last turn. An earlier
        // answerable question cannot make that later question safe.
        const limited = source.replace(
          `waiting max ${count} then -> @relay.edit${passNotes}`,
          `@relay.edit${passNotes} max ${count + Number(live)} then -> waiting`,
        );
        const choices = [choice, selection(editor)];
        const control = file(limited, choices, "caller");
        success(inspectScript(control));
        success(checkScript(control, {}));
        const script = file(source, choices, "caller");
        for (const result of [inspectScript(script), checkScript(script, {})]) {
          const fault = refusal(result);
          expect(fault.range.source?.path).toBe("/sample/caller");
          expect(fault.related.map((r) => r.source?.path)).toContain("/sample/job");
        }
      }
    }
  },
  checks,
);

it.prop(
  "F1 F6 only notices on the same winning turn add together",
  { reverse: Schema.Boolean, extra: integer(1, 3) },
  ({ reverse, extra }) => {
    for (const same of either) {
      const lines = [
        "@left: edited -> notice",
        "@left: edited -> finished!",
        "@right: edited -> finished!",
        ...Array.from({ length: extra }, () => `@${same ? "left" : "right"}: edited -> notice`),
      ];
      const child = success(
        inspect(
          `from . use editor
inputs start left.edit
       finish right.edit
outputs finished {}
editor as left
editor as right
${(reverse ? lines.toReversed() : lines).join("\n")}`,
          [selection(editor)],
        ),
      );
      const inner = { ...selection(child.declaration), paths: child.paths };
      for (const choice of [inner, through(inner)]) {
        const name = choice.declaration.name;
        const start = `from . use ${name}
inputs fix child.start
outputs done { commit }
        stopped {}
${name} as child
@child: finished -> stopped!
@child: notice -> waiting max ${extra} then -> done!`;
        const script = file(start, [choice], "caller");
        for (const result of [inspectScript(script), checkScript(script, {})]) {
          if (same) success(result);
          else expect(refusal(result).code).toBe("fix");
        }
        const sends = `from . use ${name}, sink
inputs invoke child.start
${name} as child
sink as worker
@child: notice -> @worker.edit${passNotes} max 4 then -> seen
@child: finished -> seen`;
        const result = success(inspect(sends, [choice, selection(sink)], "caller"));
        for (let remaining = 0; remaining <= 4; remaining++) {
          const counts = [{ path: [], line: 0, remaining }];
          expect(success(checkPaths(result.paths, { counts })).worstCase).toEqual(
            known(Math.min(remaining, extra + Number(same))),
          );
        }
      }
    }
  },
  checks,
);

it.prop(
  "F5 F6 one saved fact follows its script across aliases and listener order",
  { name: identifier, count },
  ({ name, count }) => {
    const child = success(
      inspect(
        `from . use editor, sink
inputs start first.edit
       finish first.edit
editor as first
sink as worker
@first: edited -> @worker.edit${passNotes} max ${count} then -> done`,
        [selection(editor), selection(sink)],
      ),
    );
    const inner = { ...selection(child.declaration), paths: child.paths };
    for (const choice of [inner, through(inner)]) {
      const listener = (...roles: string[]) =>
        success(
          inspectScript({
            ...file(
              roles.map((role) => `use @${role}\n@${role}: done -> seen`).join("\n"),
              [],
              "listener",
            ),
            actors: new Map(roles.map((role) => [role, choice])),
          }),
        ).paths;
      const first = listener(name);
      const other = listener("second");
      const both = listener(name, "second");
      for (const same of either) {
        const bindings = new Map([
          [name, actor(1)],
          ["second", actor(same ? 1 : 2)],
        ]);
        for (let remaining = 0; remaining <= count; remaining++) {
          const saved = (slot: number) => [
            { path: choice === inner ? [slot] : [slot, 0], line: 0, remaining },
          ];
          const before = { paths: other, bindings };
          for (const result of [
            checkPaths(first, { bindings, existing: [{ ...before, counts: saved(0) }] }),
            checkPaths(first, { bindings, counts: saved(0), existing: [before] }),
            checkPaths(both, { bindings, counts: saved(0) }),
            checkPaths(both, { bindings, counts: saved(1) }),
          ])
            expect(success(result).worstCase).toEqual(known(remaining + (same ? 0 : count)));
        }
      }
    }
  },
  checks,
);

it.prop(
  "F5 contradictory saved counts are refused only for the same owner and line",
  { count },
  ({ count }) => {
    const child = success(
      inspect(
        `from . use editor, sink
editor as first
sink as worker
@first: edited -> @worker.edit${passNotes} max ${count} then -> done`,
        [selection(editor), selection(sink)],
      ),
    );
    const choice = { ...selection(child.declaration), paths: child.paths };
    const listener = success(
      inspectScript({
        ...file("use @one\n@one: done -> seen", [], "listener"),
        actors: new Map([["one", choice]]),
      }),
    ).paths;
    const connection = (id: number, remaining: number) => ({
      paths: listener,
      bindings: new Map([["one", actor(id)]]),
      counts: [{ path: [0], line: 0, remaining }],
    });
    for (const first of [0, count]) {
      const check = (id: number, second: number) =>
        checkPaths(listener, {
          ...connection(1, first),
          existing: [connection(id, second)],
        });
      expect(success(check(2, count - first)).worstCase).toEqual(known(count));
      expect(success(check(1, first)).worstCase).toEqual(known(first));
      expect(refusal(check(1, count - first)).code).toBe("contract");
    }
  },
  checks,
);

it("scenario: F2 every direct or forwarded question must miss the terminal notice", () => {
  let cases = 0;
  for (const reverse of either)
    for (const turns of [1, 2, 3]) {
      const lines = ["notice", `early max ${turns} then -> finished!`];
      const inner = cappedChild(reverse ? lines.toReversed() : lines);
      for (const choice of [inner, through(inner)]) {
        const child = choice.declaration.name;
        const ask = "? -> @child.finish";
        const branches: [string, boolean][] = [[ask, true]];
        for (const n of [1, 2, 3]) {
          branches.push([`${ask} max ${n} then -> seen`, n > turns]);
          branches.push([`seen max ${n} then -> ${ask}`, n <= turns]);
        }
        for (const [branch, stranded] of branches) {
          const source = `from . use ${child}
inputs invoke child.start
       answer child.finish
${child} as child
@child: notice -> ${branch}
@child: early -> seen
@child: reported -> seen
@child: finished -> seen`;
          const script = file(source, [choice], "caller");
          for (const result of [inspectScript(script), checkScript(script, {})]) {
            if (stranded) {
              const fault = refusal(result);
              expect(fault.range.source?.path).toBe("/sample/caller");
              expect(fault.related.map((r) => r.source?.path)).toContain("/sample/job");
            } else success(result);
            cases++;
          }
        }
      }
    }
  expect(cases).toBe(168);
});

it.prop(
  "F2 a fresh human answer cannot revive the step needed by a later question",
  { count },
  ({ count }) => {
    const child = cappedChild(["notice", `early max ${count} then -> finished!`]);
    const source = `from . use job, editor
inputs invoke child.start
       answer child.finish
       first relay.edit
       second helper.edit
job as child
editor as relay
editor as helper
@child: notice -> ? -> @relay.edit
@child: early -> seen
@child: finished -> seen
@child: reported -> seen
@relay: edited -> ? -> @helper.edit
@helper: edited -> ? -> @child.finish`;
    const run = (text: string) => inspect(text, [child, selection(editor)], "caller");
    success(run(source.replace("@relay.edit", `@relay.edit max ${count} then -> seen`)));
    const error = refusal(run(source));
    expect(error.related.map((r) => r.source?.path)).toContain("/sample/job");
  },
  checks,
);

function forwardedNotices(layout: "rival" | "same" | "separate", depth: number, reverse: boolean) {
  let choice = finalChild();
  for (let i = 0; i < depth; i++) {
    const name = choice.declaration.name;
    const next = success(
      inspect(
        `from . use ${name}
inputs start inner.start
       finish inner.finish
${name} as inner
@inner: sent -> sent
@inner: closed -> closed`,
        [choice],
        "level" + i,
      ),
    );
    choice = { ...selection(next.declaration), paths: next.paths };
  }
  const selected = choice.declaration.name;
  const second = layout === "separate" ? "right" : "left";
  const lines = [
    "@left: sent -> notice",
    `@${second}: ${layout === "same" ? "sent" : "closed"} -> notice`,
  ];
  const wrapper = success(
    inspect(
      `from . use ${selected}
inputs start left.start
       finish ${second}.finish
${selected} as left
${layout === "separate" ? selected + " as right\n@right: sent -> seen" : ""}
${(reverse ? lines.toReversed() : lines).join("\n")}
@left: closed -> seen`,
      [choice],
      "wrapper",
    ),
  );
  return { ...selection(wrapper.declaration), paths: wrapper.paths };
}

it("scenario: F1 ordinary wrappers cannot turn rival answers into a second notice", () => {
  for (const reverse of either)
    for (const depth of [0, 1, 3])
      for (const layout of ["separate", "same", "rival"] as const) {
        const choice = forwardedNotices(layout, depth, reverse);
        const script = file(
          `from . use wrapper
inputs fix wrapper.start
       finish wrapper.finish
outputs done { commit }
wrapper as wrapper
@wrapper: seen -> waiting
@wrapper: notice -> waiting max 1 then -> done!`,
          [choice],
          "caller",
        );
        for (const result of [inspectScript(script), checkScript(script, {})]) {
          if (layout === "rival") expect(refusal(result).code).toBe("fix");
          else success(result);
        }
      }
});

it("scenario: F6 forwarded notices spend only the winning answer at every saved count", () => {
  for (const reverse of either)
    for (const depth of [0, 1, 3])
      for (const layout of ["separate", "same", "rival"] as const) {
        const choice = forwardedNotices(layout, depth, reverse);
        const run = success(
          inspect(
            `from . use wrapper, sink
inputs start wrapper.start
       finish wrapper.finish
wrapper as wrapper
sink as worker
@wrapper: notice -> @worker.edit${passNotes} max 3 then -> seen
@wrapper: seen -> seen`,
            [choice, selection(sink)],
            "caller",
          ),
        );
        for (let remaining = 0; remaining <= 3; remaining++) {
          const counts = [{ path: [], line: 0, remaining }];
          const checked = success(checkPaths(run.paths, { counts }));
          expect(checked.worstCase).toEqual(known(Math.min(remaining, layout === "rival" ? 1 : 2)));
          if (remaining === 3) expect(run.worstCase).toEqual(checked.worstCase);
        }
      }
});

it.prop(
  "F5 F6 forwarded final answers compete by bound producer and keep every matching line",
  { name: identifier, count },
  ({ name, count }) => {
    const child = finalChild();
    const native = selection(Program.make("reply", { ...blank, events: child.declaration.events }));
    for (const choice of [child, native]) {
      for (const same of either) {
        const lines = Array.from({ length: count }, () => "@left: sent -> notice");
        const source = `use @left
use @${name}
${lines.join("\n")}
@${name}: ${same ? "sent" : "closed"} -> notice`;
        const wrapper = success(
          inspectScript({
            ...file(source, [], "wrapper"),
            actors: new Map([
              ["left", choice],
              [name, choice],
            ]),
          }),
        );
        const run = success(
          inspect(
            `from . use wrapper, sink
wrapper as work
sink as worker
@work: notice -> @worker.edit${passNotes} max ${count + 2} then -> seen`,
            [{ ...selection(wrapper.declaration), paths: wrapper.paths }, selection(sink)],
            "caller",
          ),
        );
        for (const shared of either) {
          const bindings = new Map([
            ["left", actor(1)],
            [name, actor(shared ? 1 : 2)],
          ]);
          expect(success(checkPaths(run.paths, { bindings })).worstCase).toEqual(
            known(count + Number(same || !shared)),
          );
        }
      }
    }
  },
  checks,
);

function bridge(
  layout: "same" | "separate" | "rival",
  { reverse = false, merged = false, borrowed = false, name = "bridge" } = {},
) {
  const child = finalChild();
  const second = layout === "separate" || borrowed ? "right" : "left";
  const notices = [
    "@left: sent -> first",
    `@${second}: ${layout === "same" || (merged && reverse) ? "sent" : "closed"} -> second`,
  ];
  const wrapper = success(
    inspectScript({
      ...file(
        `${
          borrowed
            ? "use @left\nuse @right"
            : `from . use child
inputs start left.start
       finish ${layout === "separate" ? "right" : "left"}.finish
child as left
${layout === "separate" ? "child as right\n@right: sent -> seen" : ""}`
        }
${(reverse ? notices.toReversed() : notices).join("\n")}
${merged ? "@left: closed -> first" : ""}
@left: closed -> seen`,
        borrowed ? [] : [child],
        name,
      ),
      actors: new Map(
        borrowed
          ? [
              ["left", child],
              ["right", child],
            ]
          : [],
      ),
    }),
  );
  return { ...selection(wrapper.declaration), paths: wrapper.paths };
}

it("scenario: F6 separately named notices still compete for one child's winning answer", () => {
  for (const layout of ["same", "separate", "rival"] as const) {
    const inner = bridge(layout);
    for (const choice of [inner, through(inner)]) {
      const name = choice.declaration.name;
      const caller = success(
        inspect(
          `from . use ${name}, sink
inputs start work.start
       finish work.finish
${name} as work
sink as worker
@work: first -> @worker.edit${passNotes} max 1 then -> seen
@work: second -> @worker.edit${passNotes} max 1 then -> seen
@work: seen -> seen`,
          [choice, selection(sink)],
          "caller",
        ),
      );
      for (const a of [0, 1])
        for (const b of [0, 1]) {
          const counts = [a, b].map((remaining, line) => ({ path: [], line, remaining }));
          expect(success(checkPaths(caller.paths, { counts })).worstCase).toEqual(
            known(layout === "rival" ? Math.max(a, b) : a + b),
          );
        }
    }
  }
});

const remainingPairs = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
] as const;
const unknown = { _tag: "unknown" };

function refillCaller(
  choice: Choice,
  clocks: readonly string[],
  { split = false, reverse = false, start = true } = {},
) {
  const name = choice.declaration.name;
  const lines = clocks.map((clock, i) =>
    sendLine(split && i ? "two: edited" : "one: edited", 1, "work: " + clock),
  );
  return file(
    `from . use ${name}, editor, sink
inputs edit one.edit
${start ? "       start work.start\n       finish work.finish" : ""}
${split ? "       change two.edit" : ""}
${name} as work
editor as one
${split ? "editor as two" : ""}
sink as worker
${sendsToWorker(reverse ? lines.toReversed() : lines, (event) => event)}
${Object.keys(choice.declaration.events)
  .map((event) => `@work: ${event} -> seen`)
  .join("\n")}`,
    [choice, selection(editor), selection(sink)],
    "caller",
  );
}

function refillCounts(
  script: ScriptFile,
  reset: number,
  reverse: boolean,
  bindings?: ReadonlyMap<string, ReturnType<typeof actor>>,
) {
  const inspected = success(inspectScript(script));
  const checked = success(checkScript(script, {}));
  const saved = remainingPairs.map((saved) => {
    const counts = savedCounts(reverse ? saved.toReversed() : saved);
    return success(checkPaths(checked.paths, { counts, ...(bindings ? { bindings } : {}) }))
      .worstCase;
  });
  const fresh = known(2 + (bindings ? 2 : reset));
  expect.soft(inspected.worstCase).toEqual(fresh);
  expect.soft(checked.worstCase).toEqual(fresh);
  expect.soft(saved).toEqual(remainingPairs.map(([a, b]) => known(a + b + reset)));
}

it("scenario: F6 only one winning answer refills rival notices", () => {
  const wrapped = bridge("rival");
  for (const [choice, clocks] of [
    [finalChild(), ["sent", "closed"]],
    [wrapped, ["first", "second"]],
    [through(wrapped), ["first", "second"]],
  ] as const)
    for (const split of either)
      for (const reverse of either)
        refillCounts(refillCaller(choice, clocks, { split, reverse }), 1, reverse);
});

it("scenario: F5 F6 refill notices keep their bound producer and every matching line", () => {
  for (const layout of ["same", "separate"] as const) {
    const wrapped = bridge(layout);
    for (const choice of [wrapped, through(wrapped)])
      for (const split of either)
        for (const reverse of either)
          refillCounts(refillCaller(choice, ["first", "second"], { split, reverse }), 2, reverse);
  }
  for (const layout of ["same", "rival"] as const) {
    const wrapped = bridge(layout, { borrowed: true });
    for (const choice of [wrapped, through(wrapped)])
      for (const shared of either)
        for (const reverse of either) {
          const bindings = new Map([
            ["left", actor(1)],
            ["right", actor(shared ? 1 : 2)],
          ]);
          const script = refillCaller(choice, ["first", "second"], { start: false, reverse });
          refillCounts(script, shared && layout === "rival" ? 1 : 2, reverse, bindings);
        }
  }
});

it("scenario: F6 a spent forwarded send needs a compatible refill occurrence", () => {
  for (const layout of ["same", "separate", "rival", "self"] as const)
    for (const reverse of either) {
      const wrapped = bridge(layout === "self" ? "rival" : layout, { reverse });
      for (const choice of [wrapped, through(wrapped)]) {
        const script = file(
          `from . use ${choice.declaration.name}, sink
inputs start work.start
       finish work.finish
${choice.declaration.name} as work
sink as worker
${sendsToWorker([sendLine("work: first", 1, `work: ${layout === "self" ? "first" : "second"}`)], (event) => event)}
@work: second -> seen
@work: seen -> seen`,
          [choice, selection(sink)],
          "caller",
        );
        const checked = success(checkScript(script, {}));
        expect(success(inspectScript(script)).worstCase).toEqual(known(1));
        expect(checked.worstCase).toEqual(known(1));
        for (const saved of [0, 1]) {
          const actual = success(
            checkPaths(checked.paths, { counts: savedCounts([saved]) }),
          ).worstCase;
          if (!saved && layout === "same")
            expect.soft([unknown, known(Number(reverse))]).toContainEqual(actual);
          else expect.soft(actual).toEqual(known(saved || Number(layout !== "rival")));
        }
      }
    }
});

it("scenario: F6 a merged refill can use either turn and a required refill must survive listener order", () => {
  for (const reverse of either) {
    const wrapped = bridge("rival", { merged: true, reverse });
    for (const choice of [wrapped, through(wrapped)]) {
      const clocks = ["first", "second"];
      refillCounts(refillCaller(choice, clocks, { reverse }), 2, reverse);
    }
  }
  const wrapped = bridge("rival");
  const listener = (source: string, clock: string, finish: string, choice = wrapped) =>
    success(
      inspectScript({
        ...file(
          `from . use sink
use @left
use @right
use @other
outputs done {}
sink as worker
${sendsToWorker([sendLine(source, 1, clock)], (event) => event)}
@${finish} -> done!`,
          [selection(sink)],
        ),
        actors: new Map([
          ["left", choice],
          ["right", choice],
          ["other", choice],
        ]),
      }),
    ).paths;
  const paths = listener("left: first", "other: first", "right: first");
  const peer = listener("right: first", "right: first", "other: first");
  for (const shared of either) {
    const bindings = new Map([
      ["left", actor(1)],
      ["right", actor(2)],
      ["other", actor(3)],
    ]);
    const other = shared
      ? bindings
      : new Map([
          ["left", actor(4)],
          ["right", actor(5)],
          ["other", actor(6)],
        ]);
    const counts = savedCounts([0]);
    const next = (name: string) => (shared ? name : "peer-" + name);
    const turns = [
      { event: "left", producer: "left", ends: ["left"] },
      { event: "other", producer: "other", ends: ["other"] },
      { event: "right", producer: "right", ends: ["right", "parent"] },
    ];
    if (shared) turns[1]!.ends.push("peer");
    else
      turns.push(
        { event: next("right"), producer: next("right"), ends: [next("right")] },
        { event: next("other"), producer: next("other"), ends: [next("other"), "peer"] },
      );
    const trace = roundsInTrace(
      turns,
      [
        { ...sendLine("left", 1, "other"), owner: "parent" },
        { ...sendLine(next("right"), 1, next("right")), owner: "peer" },
      ],
      [0, 0],
    );
    expect
      .soft(
        success(
          checkPaths(paths, {
            bindings,
            counts,
            existing: [{ paths: peer, bindings: other, counts }],
          }),
        ).worstCase,
      )
      .toEqual(shared ? unknown : known(trace));
  }
  const endsOnSiblingNotice = listener(
    "left: first",
    "other: first",
    "other: second",
    bridge("same"),
  );
  expect(success(checkPaths(endsOnSiblingNotice, { counts: savedCounts([0]) })).worstCase).toEqual(
    unknown,
  );
});

it("scenario: F6 a fixed, primary or fallback ending can prevent a sibling refill", () => {
  const bridgeChoice = bridge("same");
  for (const choice of [bridgeChoice, through(bridgeChoice)]) {
    const name = choice.declaration.name;
    for (const ending of [
      "done!",
      "done! max 1 then -> ordinary",
      "ordinary max 1 then -> done!",
    ]) {
      const checked = success(
        inspect(
          `from . use ${name}, editor, sink
outputs done {}
${name} as a
editor as one
sink as worker
${sendsToWorker([sendLine("one: edited", 1, "a: second")], (event) => event)}
@a: first -> ${ending}
@a: second -> ordinary
@a: seen -> ordinary`,
          [choice, selection(editor), selection(sink)],
          "caller",
        ),
      );
      for (const [remaining, endCount] of remainingPairs) {
        const counts = savedCounts(ending === "done!" ? [remaining] : [remaining, endCount]);
        const actual = success(checkPaths(checked.paths, { counts })).worstCase;
        const ends = ending === "done!" || (ending.startsWith("done!") ? endCount : !endCount);
        if (ends) expect.soft([unknown, known(remaining)]).toContainEqual(actual);
        else expect.soft(actual).toEqual(known(remaining + 1));
      }
    }
  }
});

it("scenario: F6 cross-refills must respect sibling notice order", () => {
  for (const leftFirst of either)
    for (const rightFirst of either) {
      const left = bridge("same", { reverse: !leftFirst, name: "left" });
      const right = bridge("same", { reverse: !rightFirst, name: "right" });
      for (const depth of [1, 2]) {
        const a = depth === 1 ? left : through(left, "outerleft");
        const b = depth === 1 ? right : through(right, "outerright");
        for (const reverse of either) {
          const pair = [sendLine("a: first", 1, "b: second"), sendLine("b: first", 1, "a: second")];
          const leftName = a.declaration.name;
          const rightName = b.declaration.name;
          const check = success(
            inspect(
              `from . use ${leftName}, ${rightName}, sink
${leftName} as a
${rightName} as b
sink as worker
${sendsToWorker(reverse ? pair.toReversed() : pair, (event) => event)}
@a: second -> seen
@b: second -> seen
@a: seen -> seen
@b: seen -> seen`,
              [a, b, selection(sink)],
              "caller",
            ),
          );
          for (const [x, y] of remainingPairs) {
            const counts = savedCounts(reverse ? [y, x] : [x, y]);
            const actual = success(checkPaths(check.paths, { counts })).worstCase;
            if (x || y) expect.soft(actual).toEqual(known(2));
            else
              expect
                .soft([unknown, known(depth === 1 || (leftFirst && rightFirst) ? 1 : 2)])
                .toContainEqual(actual);
          }
        }
      }
    }
});
