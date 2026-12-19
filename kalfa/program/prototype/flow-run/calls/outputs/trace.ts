// Throwaway. The only builder input is fix. Only land owns a final answer.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { Effect, Schema } from "effect";

import { compileEndings, projectOutput } from "../endings/compile.ts";
import { Build } from "../portable/Build.ts";
import { direct } from "../portable/direct.ts";
import { elm } from "../portable/elm.ts";
import { read } from "../portable/read.ts";
import { silent } from "../portable/silent.ts";
import { Outcome, Work } from "../portable/turn.ts";

const source = readFileSync(new URL("../replies/land.fab", import.meta.url), "utf8");
// The same portable description an independent checker gets. No fix reply list.
const publish = fileURLToPath(new URL("../portable/publish.ts", import.meta.url));
const {
  build,
  registry: stages,
  landArgs,
} = JSON.parse(execFileSync(process.execPath, [publish], { encoding: "utf8" }));
const plain = read(JSON.stringify(build));
assert.throws(() => plain.call("fix"), /no reply promise/);
const registry = { ...stages, build: { ...plain.declaration, folder: "/packs/fabrika" } };
const land = compileEndings("land", source, registry, landArgs, { tracker: {}, github: {} });
assert.deepEqual(land.diagnostics, []);
assert.deepEqual(Object.keys(Build.outputs), []);
assert.deepEqual(Object.keys(land.visible.finals), ["done", "stopped"]);
assert.equal(land.data.calls.length, 0);

const args = Schema.decodeUnknownSync(Schema.Struct(Build.args))({
  ticket: 7,
  by: landArgs.builder,
});
const decode = Schema.decodeUnknownSync(Outcome);
const notes = "rename the flag";
const problem = "flag name is ambiguous";

// Follow only the routes used below. CI, reviewer, merger and the work itself are scripted.
function edge(from: string, event: string) {
  const routes = land.data.edges.filter((item) => item.from === from && item.event === event);
  assert.equal(routes.length, 1);
  return routes[0]!;
}
function send(
  from: string,
  event: string,
  to: string,
  input: string,
  values: Record<string, string>,
) {
  const { target } = edge(from, event);
  assert.equal(target._tag, "send");
  assert.deepEqual([target.to, target.input], [to, input]);
  return Object.fromEntries(
    Object.entries(target.take).map(([name, key]) => {
      assert.ok(Object.hasOwn(values, key));
      return [name, values[key]];
    }),
  );
}

type Scenario = "merge" | "stuck" | "unchanged" | "silent";
function run(layer: typeof direct, scenario: Scenario) {
  let turns = 0;
  const work = Work.of(({ notes: request }) =>
    Effect.sync(() => {
      turns++;
      if (turns === 1) assert.equal(request, null);
      else assert.equal(request, turns === 4 ? problem : notes);
      if (turns >= 3 && scenario === "stuck") return decode({ _tag: "stuck", why: problem });
      const head = turns === 3 && scenario === "unchanged" ? "a2" : "a" + turns;
      return decode({ _tag: "pushed", head });
    }),
  );
  return Effect.gen(function* () {
    const start = yield* Build.Start;
    const saved: (typeof Outcome.Type)[] = [];
    const inputs = yield* start(args, (event) => saved.push(decode(event)));
    const fixes: string[] = [];
    const checks: string[] = [];
    const delivered = new Set<number>();
    // A saved event gets a new position even if the head has not changed.
    // The position is a fixture for event identity, independent of any fix.
    function receive(position: number) {
      if (delivered.has(position)) return;
      const event = saved[position];
      assert.ok(event);
      delivered.add(position);
      if (event._tag === "pushed") {
        const payload = send("builder", "pushed", "ci", "check", { head: event.head });
        assert.equal(payload.head, event.head);
        checks.push(event.head);
      }
      return event;
    }
    const fix = (payload: unknown) => {
      const message = Schema.decodeUnknownSync(Build.inputs.fix, { onExcessProperty: "error" })(
        payload,
      );
      fixes.push(message.notes);
      return inputs.fix(message);
    };

    receive(0);
    assert.deepEqual(checks, ["a1"]);
    for (let review = 1; review <= 2; review++) {
      const head = checks.at(-1)!;
      send("ci", "passed", "reviewer", "check", { head });
      const change = send("reviewer", "changes", "builder", "fix", { head, notes });
      const input = fix(change);
      if (review === 2) {
        assert.deepEqual(fixes, [notes, notes]);
        assert.equal(receive(1), undefined);
        assert.deepEqual(checks, ["a1", "a2"]);
      }
      yield* input;
      if (scenario === "silent") {
        assert.equal(saved.length, 1);
        return { checks, fixes, ending: null };
      }
      const event = receive(review);
      assert.ok(event);
      if (event._tag === "stuck") {
        const { cap } = edge("builder", "stuck");
        assert.equal(cap?.max, 1);
        yield* fix(send("builder", "stuck", "builder", "fix", { why: event.why }));
        assert.equal(receive(review + 1)?._tag, "stuck");
        assert.equal(cap.exhausted._tag, "emit");
        return { checks, fixes, ending: projectOutput(cap.exhausted, { why: problem }) };
      }
    }
    const head = checks.at(-1)!;
    send("ci", "passed", "reviewer", "check", { head });
    send("reviewer", "approved", "merger", "ready", { head });
    const { target } = edge("merger", "landed");
    assert.equal(target._tag, "emit");
    return { checks, fixes, ending: projectOutput(target, { head }) };
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(Work, work),
    Effect.scoped,
    Effect.runPromise,
  );
}
for (const scenario of ["merge", "unchanged", "stuck"] as const) {
  const trace = await run(direct, scenario);
  assert.deepEqual(await run(elm, scenario), trace);
  const head = scenario === "unchanged" ? "a2" : "a3";
  assert.deepEqual(
    trace,
    scenario === "stuck"
      ? {
          checks: ["a1", "a2"],
          fixes: [notes, notes, problem],
          ending: { event: "stopped", final: true, payload: {} },
        }
      : {
          checks: ["a1", "a2", head],
          fixes: [notes, notes],
          ending: { event: "done", final: true, payload: { head } },
        },
  );
  console.log(scenario, JSON.stringify(trace));
}
const noResult = await run(silent, "silent");
assert.deepEqual(noResult, { checks: ["a1"], fixes: [notes], ending: null });
console.log("silent", JSON.stringify(noResult));
