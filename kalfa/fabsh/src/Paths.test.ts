import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Schema } from "effect";

import { checkPaths, inspectScript, type ScriptFile } from "./index.ts";
import { checks, identifier, integer, refusal, success } from "./Line.test-support.ts";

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
const inspect = (source: string, choices: readonly Choice[], name = "job", revision = "v1") =>
  inspectScript({
    source,
    name,
    handle: { path: "/sample/" + name, revision },
    programs: new Map(choices.map((c) => [c.declaration.name, c])),
    actors: new Map(),
  });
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
