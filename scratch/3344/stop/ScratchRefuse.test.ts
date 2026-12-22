// SCRATCH for ticket 3344, never committed: the refusal the plan's cleanup writes for a claimed child with no `started`,
// sent at every Ledger call of that child's first start.
import { it } from "@effect/vitest";
import { EntryId, RevisionConflict } from "@kalfa/ledger";
import { Cause, Effect, Exit, Schema } from "effect";

import { Process } from "../index.ts";
import { Registration } from "../internal/facts.ts";
import { processesOf, readFacts } from "../internal/ledgerFacts.ts";
import { cases, family } from "./Scratch.family.test-support.ts";
import { check } from "./Runner.test-support.ts";

const log = (...a: unknown[]) => process.stderr.write(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n");
type Draw = Parameters<typeof family>[0];
const encode = Schema.encodeSync(Schema.toCodecJson(Registration));

const run = (draw: Draw, k: number, plant: boolean) =>
  Effect.gen(function* () {
    const w = yield* family(draw, {});
    const said: string[] = [];
    // The plan's rule for a listed child with no `started`: `answered not_started` at the head read, read again on a
    // conflict, then `released`. A `started` found on the read sends the cleanup down the stop route instead.
    const refuse = Effect.gen(function* () {
      for (let seen = 1; seen < 5; seen++) {
        const { holder, answers, life, head } = yield* readFacts(w.writer, w.child);
        if (!holder) return void said.push("no claim");
        if (life.started !== undefined) return void said.push(seen === 1 ? "started seen" : "conflict, then started seen");
        if (answers.get(holder.request) !== undefined) return void said.push("already answered");
        const row = {
          _tag: "answered" as const,
          process: w.child,
          id: holder.id,
          request: holder.request,
          answer: { _tag: "not_started" as const, reason: { _tag: "error" as const, class: "parent_ended" } },
        };
        const wrote = yield* Effect.result(
          w.writer.append(processesOf(w.child), EntryId.make("answered:" + holder.id), { type: "answered", body: encode(row) }, { expectedRevision: head }),
        );
        if (wrote._tag === "Failure") {
          if (Schema.is(RevisionConflict)(wrote.failure)) continue;
          return void said.push("failed");
        }
        yield* w.writer.append(processesOf(w.child), EntryId.make("released:" + holder.id), {
          type: "released",
          body: encode({ _tag: "released", process: w.child, id: holder.id }),
        });
        return void said.push(seen === 1 ? "refused" : "conflict, then refused");
      }
    });
    const calls: string[] = [];
    let counting = false;
    let seen = 0;
    let fired = false;
    let initsAt = -1;
    w.fault.plant = plant;
    w.fault.tap = async (op, call) => {
      if (!counting) return;
      seen++;
      calls.push(op + " " + call.stream + (call.type ? " " + call.type : ""));
      if (seen === k && !fired) {
        counting = false;
        fired = true;
        initsAt = w.inits.length;
        await Effect.runPromise(Effect.exit(refuse as never));
        counting = true;
      }
    };
    const inits0 = w.inits.length;
    const answers: string[] = [];
    counting = true;
    const ran = yield* Effect.exit(
      w.run(
        "start",
        Effect.gen(function* () {
          const answer = yield* Effect.exit(Process.startChild({ name: w.child, program: w.worker, args: draw.seed }));
          answers.push(Exit.isSuccess(answer) ? answer.value._tag : "failed: " + String(Cause.squash(answer.cause)).slice(0, 90));
        }),
      ),
    );
    counting = false;
    w.fault.tap = undefined;
    if (!fired && k >= 0) {
      initsAt = w.inits.length;
      yield* Effect.exit(refuse);
    }
    const first = yield* w.factsOf(w.child);
    const id = (first.find((e) => e.type === "starting")?.body as { id?: string } | undefined)?.id;
    // a later message for the child, and wakes of both objects
    for (let i = 0; i < 3; i++) {
      if (id) yield* Effect.exit(w.post(w.child, "later"));
      if (id) yield* Effect.exit(w.wake(id));
      yield* Effect.exit(w.wake(w.p.id));
    }
    const facts = yield* w.factsOf(w.child);
    const mark = facts.find((e) => e.type === "answered");
    const gone = facts.find((e) => e.type === "released");
    const lives = facts.filter((e) => e.type === "started");
    return {
      calls,
      ran: Exit.isSuccess(ran) ? "ok" : "failed",
      said: said.join(","),
      answers: answers.join(","),
      facts: facts.map((e) => e.type).join(" "),
      lives: lives.length,
      lifeAfterRefusal: mark !== undefined && lives.some((e) => e.position > mark.position),
      lifeAfterRelease: gone !== undefined && lives.some((e) => e.position > gone.position),
      inits: w.inits.length - inits0,
      initsAfter: initsAt < 0 ? 0 : w.inits.length - initsAt,
      steps: w.inputs.filter((i) => i.message === "later").length,
      attempts: w.fault.attempts,
    };
  });

const grouped = (cells: readonly string[]) => {
  const out: string[] = [];
  let from = 0;
  for (let k = 1; k <= cells.length; k++)
    if (k === cells.length || cells[k] !== cells[from]) {
      out.push((from === k - 1 ? "k=" + from : "k=" + from + ".." + (k - 1)) + " " + cells[from]);
      from = k;
    }
  return out.join(" ; ");
};

for (const plant of [false, true])
  it.effect.prop(
    "PC the cleanup's refusal against a child's first start" + (plant ? ", planted" : ""),
    cases,
    (drawn) =>
      Effect.gen(function* () {
        const draw = { ...drawn, trap: false };
        const base = yield* run(draw, -1, false);
        const appendAt = base.calls.findIndex((c) => c.endsWith(" started")) + 1;
        if (!plant) log("PC0", base.calls.slice(17, 40).map((c, i) => i + 18 + ":" + c.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/children\/\S*/, "children/<key>")).join(" | "));
        const cells: string[] = [];
        const red: number[] = [];
        for (let k = 0; k <= base.calls.length + 1; k++) {
          const r = yield* run(draw, k, plant);
          cells.push("cleanup:" + r.said + " start:" + r.answers + " L" + r.lives + " a" + r.attempts + " init" + r.inits + "(after " + r.initsAfter + ") steps" + r.steps + (r.lifeAfterRefusal ? " !" : "") + " [" + r.facts + "]");
          if (r.lifeAfterRefusal) red.push(k);
        }
        log("PC", plant ? "PLANT" : "product", "| calls", base.calls.length, "append at", appendAt, "| no refusal: L" + base.lives + " a" + base.attempts + " init" + base.inits + " steps" + base.steps + " [" + base.facts + "]", "| life after the refusal at k=", JSON.stringify(red), "|", grouped(cells));
      }).pipe(Effect.scoped),
    check(1),
  );
