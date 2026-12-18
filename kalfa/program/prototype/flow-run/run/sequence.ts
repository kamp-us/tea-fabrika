// Throwaway runner for the full compiled landing graph. Every external event is a stand-in.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { compile } from "../compile.ts";
import type { Fields, Values } from "../declare.ts";
import { landArgs, programs } from "../landing/programs.ts";

const map = (take: Readonly<Record<string, string>>, values: Values) =>
  Object.fromEntries(Object.entries(take).map(([to, from]) => [to, values[from]!]));
const fits = (fields: Fields, values: Values) =>
  Object.keys(fields).length === Object.keys(values).length &&
  Object.entries(fields).every(
    ([key, field]) => ["text", "commit"].includes(field.kind) && typeof values[key] === "string",
  );

function simulate(name: string, outcomes: readonly string[], ciOnly = false) {
  const source = readFileSync(new URL("../landing/" + name + ".fab", import.meta.url), "utf8");
  const graph = compile("land", source, programs, landArgs);
  assert.deepEqual(graph.diagnostics, []);
  const { edges, inputs, outputs } = graph.data;
  const edge = (from: string, event: string) => {
    const found = edges.find((one) => one.from === from && one.event === event);
    assert(found);
    return found;
  };
  const ci = edge("ci", "failed");
  const review = edge("reviewer", "changes");
  const used = new Map(edges.map((one) => [one.id, 0]));
  const sends: Array<{ to: string; input: string; values: Values }> = [];
  let ending: "done" | "stopped" | undefined;
  let result: Values | undefined;
  let open: { site: string; id: string } | undefined;
  let serial = 0;
  const seen = new Set<string>();
  const counts = () => [used.get(ci.id), used.get(review.id)];
  const send = (to: string, input: string, values: Values) => {
    const step = graph.data.steps.find((one) => one.name === to);
    assert(step && fits(programs[step.program]!.inputs[input]!, values));
    sends.push({ to, input, values });
  };
  const emit = (from: string, event: string, values: Values, id: string) => {
    if (ending || open || seen.has(id)) return false;
    const sourceStep = graph.data.steps.find((one) => one.name === from);
    assert(sourceStep && fits(programs[sourceStep.program]!.events[event]!, values));
    seen.add(id);
    for (const one of edges) {
      if (one.cap?.per?.step === from && one.cap.per.event === event) used.set(one.id, 0);
    }
    const one = edge(from, event);
    const count = used.get(one.id)!;
    const exhausted = one.cap !== null && count >= one.cap.max;
    const target = exhausted ? one.cap!.exhausted : one.target;
    if (one.cap && !exhausted) used.set(one.id, count + 1);
    if (target._tag === "send") send(target.to, target.input, map(target.take, values));
    else if (target._tag === "end") {
      ending = target.ending;
      if (ending === "done") {
        result = Object.fromEntries(outputs.map((field) => [field, values[field]!]));
        assert(fits(graph.visible.outputs!, result));
      }
    } else if (target._tag === "hole") {
      const site = one.id + (exhausted ? ":then" : "");
      const question = graph.questions.find((one) => one.id === site);
      assert(
        question && question.target.to === target.to && question.target.input === target.input,
      );
      open = { site, id: site + "/" + ++serial };
    } else assert.fail("unexpected emitted event");
    return true;
  };
  const reply = (id: string, action: string, values: Values) => {
    if (ending || open?.id !== id) return false;
    const question = graph.questions.find((one) => one.id === open!.site);
    const route = question?.routes.find((one) => one.name === action);
    if (!route || !fits(route.fields, values)) return false;
    assert(inputs.some((one) => one.name === route.name && one.to === route.hops[0]?.to));
    let mapped = values;
    for (const hop of route.hops) {
      mapped = map(hop.take, mapped);
      send(hop.to, hop.input, mapped);
    }
    open = undefined;
    return true;
  };

  let step = 0;
  const next = (from: string, event: string, values: Values) =>
    emit(from, event, values, String(++step));
  function failures(round: number, count: number) {
    for (let attempt = 1; attempt <= count; attempt++) {
      const head = `r${round}-c${attempt}`;
      const why = `ci ${round}/${attempt}: compile`;
      assert(next("builder", "pushed", { head }));
      assert.deepEqual(sends.at(-1), { to: "ci", input: "check", values: { head } });
      const before = sends.length;
      assert(next("ci", "failed", { why }));
      if (attempt <= 3) {
        assert.deepEqual(sends.slice(before), [
          { to: "builder", input: "fix", values: { notes: why } },
        ]);
      } else assert.equal(sends.length, before);
    }
  }
  console.log(name + (ciOnly ? " (no review refill)" : ""));
  if (ciOnly) {
    failures(0, 4);
    assert.equal(ending, "stopped");
    assert.equal(sends.filter((one) => one.to === "builder").length, 3);
    assert.deepEqual(counts(), [3, 0]);
    console.log("  uninterrupted 4th failure stopped, counts", counts());
    return;
  }
  if (name.startsWith("ask_builder")) {
    const stuck = edge("builder", "stuck");
    const allCounts = () => [...counts(), used.get(stuck.id)];
    let previous: string | undefined;

    function askOn(site: string, notes: string, before: number) {
      assert(open);
      assert.equal(open.site, site);
      const id = open.id;
      // Both sites advertise the same route and fields. Only the live question ID distinguishes a reply.
      const question = graph.questions.find((one) => one.id === site)!;
      const route = question.routes[0]!;
      assert.equal(route.name, "fix");
      assert.deepEqual(Object.keys(route.fields), ["notes"]);
      assert.equal(sends.length, before);
      if (previous) {
        assert(!reply(previous, route.name, { notes: "stale" }));
        assert.equal(open.id, id);
        assert.equal(sends.length, before);
        console.log("    refused stale", previous, "while waiting on", id);
      }
      assert(reply(id, route.name, { notes }));
      assert(!reply(id, route.name, { notes: "duplicate" }));
      assert.deepEqual(sends.slice(before), [{ to: "builder", input: "fix", values: { notes } }]);
      console.log("    answered", id, "once,", notes, "counts CI/review/stuck", allCounts());
      previous = id;
    }

    function stuckTurn(round: number) {
      const before = sends.length;
      const eventId = "builder/stuck/" + round;
      const values = { why: "cannot complete turn " + round };
      assert(emit("builder", "stuck", values, eventId));
      assert(!emit("builder", "stuck", values, eventId));
      assert.equal(sends.length, before);
      console.log(
        "    accepted",
        eventId,
        "duplicate refused, zero new sends",
        ...(open ? [open.id] : []),
      );
      if (ending) {
        assert.equal(ending, "stopped");
        assert.equal(open, undefined);
        console.log("    stopped on stuck", round, "no send, counts CI/review/stuck", allCounts());
        return;
      }
      askOn(stuck.id, "human builder " + round, before);
      assert(!emit("builder", "stuck", values, eventId));
      assert.equal(sends.length, before + 1);
      console.log("    duplicate reply and event after answer refused");
    }

    stuckTurn(1);
    stuckTurn(2);
    if (stuck.cap) {
      if (stuck.cap.max === 2) stuckTurn(3);
      assert.equal(ending, "stopped");
      assert.deepEqual(allCounts(), [0, 0, stuck.cap.max]);
      assert.equal(sends.length, stuck.cap.max);
      return;
    }

    assert.deepEqual(allCounts(), [0, 0, 0]);
    for (let round = 1; round <= 3; round++) {
      const head = "builder-review-" + round;
      assert(next("builder", "pushed", { head }));
      assert.deepEqual(sends.at(-1), { to: "ci", input: "check", values: { head } });
      assert(next("ci", "passed", { head }));
      assert.deepEqual(sends.at(-1), { to: "reviewer", input: "check", values: { head } });
      const before = sends.length;
      const notes = "review notes " + round;
      assert(next("reviewer", "changes", { head, notes }));
      assert.deepEqual(allCounts(), [0, Math.min(round, 2), 0]);
      if (round <= 2) {
        assert.equal(open, undefined);
        assert.deepEqual(sends.slice(before), [{ to: "builder", input: "fix", values: { notes } }]);
        console.log("    automatic review fix", round, "counts CI/review/stuck", allCounts());
      } else askOn(review.id + ":then", "human reviewer 3", before);
    }
    stuckTurn(3);
    assert.deepEqual(allCounts(), [0, 2, 0]);
    const head = "builder-landed-final";
    assert(next("builder", "pushed", { head }));
    assert(next("ci", "passed", { head }));
    assert(next("reviewer", "approved", { head }));
    assert.deepEqual(sends.at(-1), { to: "merger", input: "ready", values: { head } });
    assert(next("merger", "landed", { head }));
    assert.equal(ending, "done");
    assert.deepEqual(result, { head });
    assert.deepEqual(
      sends.filter((one) => one.to === "builder").map((one) => one.values.notes),
      [
        "human builder 1",
        "human builder 2",
        "review notes 1",
        "review notes 2",
        "human reviewer 3",
        "human builder 3",
      ],
    );
    console.log("    done", result, "six fixes, counts CI/review/stuck", allCounts());
    return;
  }

  let stale: string | undefined;
  let staleAction: string | undefined;
  let firstSite: string | undefined;
  for (let round = 1; round <= 4; round++) {
    if (ending) {
      assert.equal(outcomes[round - 1], "ended");
      continue;
    }
    failures(round, 3);
    assert.equal(counts()[0], 3);
    const head = `r${round}-review`;
    assert(next("builder", "pushed", { head }));
    assert(next("ci", "passed", { head }));
    assert.deepEqual(sends.at(-1), { to: "reviewer", input: "check", values: { head } });
    const before = sends.length;
    const values = { head, notes: `review ${round}: change the flag` };
    const id = "review/" + round;
    assert(emit("reviewer", "changes", values, id));
    const outcome = ending ? "stop" : open ? "ask" : "auto";
    assert.equal(outcome, outcomes[round - 1]);
    assert.deepEqual(counts(), [0, review.cap ? Math.min(round, review.cap.max) : 0]);
    console.log(
      "  review",
      round,
      head,
      "CI 3→0, review used",
      counts()[1],
      outcome,
      ...(open ? [open.site] : []),
    );
    if (open) {
      assert.equal(sends.length, before);
      const question = graph.questions.find((one) => one.id === open!.site)!;
      const route = question.routes[0]!;
      const field = Object.keys(route.fields)[0]!;
      const notes = `human ${round}: keep old flags working`;
      const current = open.id;
      firstSite ??= open.site;
      assert(!reply(current, route.name, { [field]: 3 }));
      if (stale && staleAction) {
        assert(!reply(stale, staleAction, { [field]: "stale" }));
        console.log("    refused stale reply", stale, "while waiting on", current);
      }
      assert.equal(sends.length, before);
      assert(reply(current, route.name, { [field]: notes }));
      assert(!reply(current, route.name, { [field]: "duplicate" }));
      assert.deepEqual(sends.slice(before), [{ to: "builder", input: "fix", values: { notes } }]);
      console.log("    refused malformed and duplicate replies, sent", notes);
      stale = current;
      staleAction = route.name;
    } else if (!ending) {
      assert.deepEqual(sends.slice(before), [
        { to: "builder", input: "fix", values: { notes: values.notes } },
      ]);
    } else assert.equal(sends.length, before);
    const after = sends.length;
    assert(!emit("reviewer", "changes", values, id));
    assert.equal(sends.length, after);
  }
  if (name === "ask_twice") assert.equal(firstSite, review.id);
  if (!ending) {
    const head = "landed-final";
    next("builder", "pushed", { head });
    next("ci", "passed", { head });
    next("reviewer", "approved", { head });
    assert.deepEqual(sends.at(-1), { to: "merger", input: "ready", values: { head } });
    next("merger", "landed", { head });
    assert.equal(ending, "done");
    assert.deepEqual(result, { head });
  }
  assert.deepEqual(counts(), [0, review.cap ? 2 : 0]);
  const fixes = sends.filter((one) => one.to === "builder").length;
  assert.equal(fixes, outcomes.includes("stop") ? 11 : 16);
  console.log("  ", ending, ...(result ? [result] : []), "builder fixes", fixes);
  return { sends, ending, result };
}

const guide = simulate("land", ["auto", "auto", "ask", "ask"]);
assert.deepEqual(guide, simulate("explicit_after", ["auto", "auto", "ask", "ask"]));
const direct = simulate("ask_first", ["ask", "ask", "ask", "ask"]);
assert.deepEqual(direct, simulate("ask_twice", ["ask", "ask", "ask", "ask"]));
simulate("ask_stop", ["ask", "ask", "stop", "ended"]);
simulate("land", [], true);
console.log("PASS full landing graph comparisons");

simulate("ask_builder", []);
simulate("ask_builder_once", []);
simulate("ask_builder_twice", []);
console.log("PASS mixed builder/reviewer questions");
