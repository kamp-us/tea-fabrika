// A small runner for the checked arrows. A program publishes an event;
// a listener can see it later even if it was offline when the event was saved.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

import { makeGitHub, makeLinear } from "./adapters.mjs";
import { compare, readUpdate, readOccurrence, readAnswer } from "./evidence.ts";

const implementations = { github_issues: makeGitHub, linear_issues: makeLinear };
export const copy = (x) => JSON.parse(JSON.stringify(x));

export function startActor(id, program, saved) {
  if (saved) {
    assert.equal(id, saved.id);
    assert.equal(program, saved.program);
  }
  const port = implementations[program](saved?.native);
  const events = saved?.events ?? [];
  return {
    id,
    program,
    port,
    events,
    alive: true,
    send({ input, payload }) {
      assert.equal(this.alive, true);
      assert.equal(input, "apply");
      const event = port.apply(readUpdate(payload.update));
      events.push({ id, sequence: events.length + 1, ...event });
    },
    comment(...fields) {
      assert.equal(this.alive, true);
      const payload = port.answer(...fields);
      events.push({ id, sequence: events.length + 1, event: "answer", payload });
    },
    save() {
      return copy({ id, program, events, native: port.toJSON() });
    },
  };
}

function transfer(graph, source, event, payload) {
  const edge = graph.edges.find((e) => e.from === source && e.event === event);
  assert.ok(edge, "unhandled event " + source + " " + event);
  const { to, input, take } = edge.target;
  const fields = Object.fromEntries(
    Object.entries(take).map(([field, from]) => {
      assert.ok(Object.hasOwn(payload, from), "missing " + from);
      return [field, payload[from]];
    }),
  );
  return { to, input, payload: fields };
}

// The simulated log knows about pending work, not provider-specific representations.
// Only the current outstanding change may settle. The fixture has globally distinct
// update ids. No input reply list, per-call process or caller-specific event stream.
function record(state, { input, payload }, read) {
  const { update, receipt, why } = payload;
  const outstanding = state.pending.find((entry) => entry.id === update.id);
  if (!outstanding) return "unrelated or already settled";
  if (!isDeepStrictEqual(outstanding, update)) return "conflict";
  if (input === "confirm") {
    if (receipt?.id !== update.id) return "conflict";
    const fact = compare(update, read);
    if (fact.kind !== "observed") {
      state.log.push({ id: update.id, hold: fact.kind });
      return fact.kind;
    }
    state.pending = state.pending.filter((entry) => entry.id !== update.id);
    state.log.push(fact.record);
  } else {
    assert.equal(input, "record_failure");
    state.log.push({ id: update.id, why });
  }
  return input;
}

// Simulates one question whose permitted member has a current account link.
// The flow still decides whether the offered answer can fill that question.
function accept(state, fields) {
  const current = state.question;
  if (!current || current.ticket !== fields.ticket || current.id !== fields.question)
    return "old question";
  if (fields.member !== current.allowed) return "not permitted";
  state.answers.push(copy(fields));
  state.question = null;
  return "accepted";
}

export function connect(plan, run, projectActor, saved) {
  const owned = plan.binding.kind === "start";
  const id = owned ? run + "/issues/1" : plan.binding.id;
  const actor = owned ? startActor(id, plan.binding.program, saved?.owned) : projectActor;
  assert.equal(actor.id, id, "process replaced");
  assert.equal(actor.program, plan.actor.program, "different running program");
  if (saved) {
    assert.equal(saved.state.id, id, "old binding");
    assert.equal(saved.state.program, actor.program, "changed program");
    assert.ok(saved.state.cursor <= actor.events.length, "missing event history");
  }
  const state = saved?.state ?? {
    id,
    program: actor.program,
    cursor: actor.events.length,
    pending: [],
    log: [],
    answers: [],
    question: null,
    ended: false,
  };
  const valid = () => {
    if (state.ended || !actor.alive || actor.id !== state.id) throw Error("binding ended");
  };
  return {
    actor,
    state,
    ask(ticket, id, allowed) {
      valid();
      assert.equal(state.question, null);
      state.question = { ticket, id, allowed };
    },
    answerHere(fields) {
      valid();
      return accept(state, readAnswer(fields));
    },
    submit(raw) {
      valid();
      const update = readUpdate(raw);
      const old = state.pending.find((entry) => entry.id === update.id);
      if (old) assert.deepEqual(update, old);
      else state.pending.push(copy(update));
      const message = transfer(plan.graph, "updates", "pending", { update });
      assert.equal(message.to, plan.role);
      actor.send(message);
    },
    receive(entry, permitted = true) {
      valid();
      if (!permitted) {
        state.ended = true;
        return "revoked";
      }
      if (entry.id !== state.id) return "wrong source";
      if (entry.sequence <= state.cursor) return "already seen";
      if (entry.sequence !== state.cursor + 1) return "gap";
      if (!isDeepStrictEqual(entry, actor.events[entry.sequence - 1]))
        return "unverified source record";
      const { event, payload } = readOccurrence(entry);
      const message = transfer(plan.graph, plan.role, event, payload);
      assert.ok(message.to === "log" || (message.to === "answers" && message.input === "check"));
      const result =
        message.to === "answers"
          ? accept(state, message.payload)
          : record(state, message, actor.port.observe);
      state.cursor = entry.sequence;
      return result;
    },
    drain() {
      valid();
      return actor.events.slice(state.cursor).map((entry) => this.receive(entry));
    },
    save() {
      return copy({ state, owned: owned ? actor.save() : undefined });
    },
    stop() {
      state.ended = true;
      if (owned) actor.alive = false;
    },
  };
}
