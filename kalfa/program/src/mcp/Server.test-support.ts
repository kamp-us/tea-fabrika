import { expect } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { McpProtocol, type McpSchema, McpTest } from "effect/ai";

import { Process, Program } from "../index.ts";
import * as ProgramMcp from "./index.ts";

const word = Schema.String.check(Schema.isPattern(/^[a-z][a-z_0-9-]{1,10}$/u));
const moves = Schema.Literals([
  "list",
  "note",
  "repeat",
  "read",
  "malformed",
  "revoke",
  "restore",
  "hide",
  "show",
  "replace",
  "disappear",
]);
export const draws = Arbitrary.schema(
  Schema.Struct({
    name: word,
    tag: word,
    tags: Schema.Array(word).check(Schema.isMaxLength(4)),
    line: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999 })),
    text: Schema.String,
    moves: Schema.Array(moves).check(Schema.isMaxLength(12)),
  }),
);
type Draw = typeof draws extends Arbitrary.Arbitrary<infer A> ? A : never;
export const runs = { arbitrary: { runs: 20 } };

export const base = {
  args: { initial: Schema.String },
  events: { changed: Schema.Int },
  startup: { actions: ["load"] },
  needs: [],
  outputs: {},
};
export const described = { actions: [], description: " Record a line. " };
export const note = Schema.Struct({ line: Schema.NumberFromString }).annotate(described);
export const outputs = { count: Schema.NumberFromString };
export const review = (name: string) => Program.make(name, { ...base, inputs: { note }, outputs });

export const connect = (server: ProgramMcp.Server) =>
  McpTest.makeClient(server.registrations, {
    name: server.name,
    protocols: [McpProtocol.v2025_11_25],
  });

export const taken = { _tag: "taken" };
export const refused = (reason: "bad_input" | "not_allowed" | "no_process") => ({
  _tag: "refused",
  reason,
});
export const answer = (reply: McpSchema.CallToolResult, expected: unknown) => {
  expect(reply.isError).toBe(false);
  expect(reply.structuredContent).toEqual(expected);
  expect(reply.content).toHaveLength(1);
  const [content] = reply.content;
  expect(content?.type === "text" && JSON.parse(content.text)).toEqual(expected);
};

export const host = (draw: Draw) => {
  const sender = { id: "private:" + draw.name };
  const target = Process.Name.make("review:" + draw.tag);
  const calls: Array<unknown> = [];
  const state = { send: true, read: true, live: true, count: draw.line };
  const missing = new Process.NoProcess({ process: target });
  const caller = {
    sender,
    check: (from: typeof sender, action: { readonly _tag: "send" | "read" }) =>
      Effect.sync(() => {
        calls.push(["check", target, from, action]);
        return state[action._tag];
      }),
    send: (from: typeof sender, message: unknown, trace: unknown) =>
      Effect.suspend(() => {
        calls.push(["send", target, from, message, trace]);
        return state.live ? Effect.void : Effect.fail(missing);
      }),
    read: (from: typeof sender) =>
      Effect.suspend(() => {
        calls.push(["read", target, from]);
        return state.live
          ? Effect.succeed({ count: state.count, secret: sender.id })
          : Effect.fail(missing);
      }),
  };
  return { caller, calls, state, target, sender };
};
