import { Program } from "@kalfa/program";

import { privately } from "../lib.ts";
import {
  ci as c,
  cr,
  Event,
  ended,
  Found,
  Kept,
  latest,
  look,
  Observation,
  type Ports,
  type Report,
  rt,
  Saved,
  ToldTo,
} from "./shared.ts";

// --- ci
const ciPrivate = privately(
  Program.gen(function* () {
    const report = (answer: Report) =>
      Program.gen(function* () {
        const { result } = answer;
        if (result._tag === "success")
          yield* Observation.match(result.value, {
            passed: ({ commit }) => Program.emit(c.declaration, "passed", { commit }),
            failed: ({ why }) => Program.emit(c.declaration, "failed", { why }),
            canceled: ({ account }) => Program.emit(c.declaration, "canceled", { account }),
            unchecked: ({ commit }) => Program.emit(c.declaration, "unchecked", { commit }),
          });
      });
    return { report };
  }),
);
export const ci = Program.implement(c.declaration, {
  inputs: {
    observe: ({ commit }) =>
      Program.gen(function* () {
        yield* c.observed({ commit, id: (yield* Program.Step).id });
      }),
    check: ({ commit }) =>
      Program.gen(function* () {
        yield* c.checked({ commit, id: (yield* Program.Step).id });
      }),
    "@checked": (answer) =>
      Program.gen(function* () {
        yield* (yield* ciPrivate).report(answer);
      }),
    "@observed": (answer) =>
      Program.gen(function* () {
        yield* (yield* ciPrivate).report(answer);
      }),
  },
});

// --- read_ticket
const rtPrivate = privately(
  Program.gen(function* () {
    const host = yield* rt.ReadTicket;
    return { host };
  }),
);
export const read_ticket = Program.implement(rt.declaration, {
  inputs: {
    "@wake": (_, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const { host } = yield* rtPrivate;
        const result = yield* Program.ask(() => host.call({ args, id, metadata }));
        yield* latest.set(result);
        yield* Found.match(result, {
          found: ({ brief }) => Program.emit(rt.declaration, "found", { brief }),
          missing: ({ why }) => Program.emit(rt.declaration, "missing", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});

// --- changerequest
const crPrivate = privately(
  Program.gen(function* () {
    const ports: Ports = {
      publish: cr.published,
      found: () => look({}),
      outcome: (request) => ended({ request }),
      emit: (event) =>
        Event.match(event, {
          pushed: ({ _tag, ...body }) => Program.emit(cr.declaration, "pushed", body),
          refused: ({ _tag, ...body }) => Program.emit(cr.declaration, "refused", body),
          moved: ({ _tag, ...body }) => Program.emit(cr.declaration, "moved", body),
        }),
    };
    const run = (args: cr.Args, msg: cr.Msg | cr.Woken) =>
      Program.gen(function* () {
        const state = { writer: yield* Saved, kept: yield* Kept, told: yield* ToldTo };
        const { writer, kept, told } = yield* cr.turn(ports, args, state, msg);
        yield* Saved.set(writer);
        yield* Kept.set(kept);
        yield* ToldTo.set(told);
      });
    const ask = (args: cr.Args, message: cr.Message) =>
      Program.gen(function* () {
        yield* run(args, { _tag: "Asked", request: (yield* Program.Step).id, message });
      });
    return { run, ask };
  }),
);
export const changerequest = Program.implement(cr.declaration, {
  inputs: {
    propose: (data, { args }) =>
      Program.gen(function* () {
        yield* (yield* crPrivate).ask(args, { _tag: "propose", data });
      }),
    push: (data, { args }) =>
      Program.gen(function* () {
        yield* (yield* crPrivate).ask(args, { _tag: "push", data });
      }),
    "@published": ({ result }, { args }) =>
      Program.gen(function* () {
        if (result._tag === "success")
          yield* (yield* crPrivate).run(args, { _tag: "Answered", ...result.value });
      }),
    "@wake": (_empty, { args }) =>
      Program.gen(function* () {
        yield* (yield* crPrivate).run(args, { _tag: "Woken" });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return yield* Saved;
    }),
});
