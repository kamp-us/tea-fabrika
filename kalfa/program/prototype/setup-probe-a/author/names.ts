import { Program } from "@kalfa/program";

import { implementNames } from "../lib.ts";
import {
  ChangeRequest,
  Ci,
  ReadTicket,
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
export const ci = implementNames(
  Ci,
  { inputs: ["observe", "check", "@checked", "@observed"] },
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
    return Ci.of({
      inputs: {
        observe: ({ commit }) =>
          Program.gen(function* () {
            yield* c.observed({ commit, id: (yield* Program.Step).id });
          }),
        check: ({ commit }) =>
          Program.gen(function* () {
            yield* c.checked({ commit, id: (yield* Program.Step).id });
          }),
        "@checked": report,
        "@observed": report,
      },
    });
  }),
);

// --- read_ticket
export const read_ticket = implementNames(
  ReadTicket,
  { inputs: ["@wake"], rest: ["outputs"] },
  Program.gen(function* () {
    const host = yield* rt.ReadTicket;
    return ReadTicket.of({
      inputs: {
        "@wake": (_, { args }) =>
          Program.gen(function* () {
            const { id, metadata } = yield* Program.Step;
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
  }),
);

// --- changerequest
export const changerequest = implementNames(
  ChangeRequest,
  { inputs: ["propose", "push", "@published", "@wake"], rest: ["outputs"] },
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
    return ChangeRequest.of({
      inputs: {
        propose: (data, { args }) => ask(args, { _tag: "propose", data }),
        push: (data, { args }) => ask(args, { _tag: "push", data }),
        "@published": ({ result }, { args }) =>
          Program.gen(function* () {
            if (result._tag === "success") yield* run(args, { _tag: "Answered", ...result.value });
          }),
        "@wake": (_empty, { args }) => run(args, { _tag: "Woken" }),
      },
      outputs: () =>
        Program.gen(function* () {
          return yield* Saved;
        }),
    });
  }),
);
