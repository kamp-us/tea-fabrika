// Throwaway. Drive both implementations through the exact same public door.
import assert from "node:assert/strict";

import { Effect, Schema } from "effect";

import { Build } from "./Build.ts";
import { direct } from "./direct.ts";
import { elm } from "./elm.ts";
import { silent } from "./silent.ts";
import { Outcome, Work } from "./turn.ts";

const args = Schema.decodeUnknownSync(Schema.Struct(Build.args))({ ticket: 7, by: "@scout" });
// Only declared inputs may enter. Never hand a caller the machine's dispatch.
function input(name: string, payload: unknown) {
  if (!Object.hasOwn(Build.inputs, name)) throw Error("no public input " + name);
  const schema = Build.inputs[name as keyof typeof Build.inputs];
  return Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(payload);
}
const outcomes = Schema.decodeUnknownSync(Outcome);
const work = Work.of(({ ticket, by, notes }) =>
  Effect.sync(() => {
    assert.equal(ticket, 7);
    assert.equal(by, "@scout");
    if (notes === "needs key") return outcomes({ _tag: "stuck", why: "needs key" });
    return outcomes({ _tag: "pushed", head: notes === null ? "A" : "B" });
  }),
);

function drive(layer: typeof direct) {
  return Effect.gen(function* () {
    const start = yield* Build.Start;
    const history: (typeof Outcome.Type)[] = [];
    const inputs = yield* start(args, (event) => history.push(outcomes(event)));
    assert.deepEqual(Object.keys(inputs), ["fix"]);
    for (const notes of ["rename", "needs key", "rename"]) {
      yield* inputs.fix(input("fix", { notes }));
    }
    return history;
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(Work, work),
    Effect.scoped,
    Effect.runPromise,
  );
}
for (const _tag of ["attempt_ok", "AttemptFinished", "pushed", "finished"]) {
  assert.throws(() => input(_tag, { notes: "pretend", head: "invented" }), /no public input/);
}
assert.throws(() => input("fix", { notes: "rename", head: "invented" }));
const a = await drive(direct);
const b = await drive(elm);
assert.deepEqual(a, b);
const trace = a.map((e) => (e._tag === "stuck" ? "stuck " + e.why : "pushed " + e.head));
assert.deepEqual(trace, ["pushed A", "pushed B", "stuck needs key", "pushed B"]);
console.log("Both implementations", trace);
console.log("Only fix is public. Four attempts to send private or outgoing messages failed.");

const onlyStartup = await drive(silent);
assert.deepEqual(onlyStartup, a.slice(0, 1));
console.log("The same declaration also allowed a silent fix. It emitted only the startup push.");
