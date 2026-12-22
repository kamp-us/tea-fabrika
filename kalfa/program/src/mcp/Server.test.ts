import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Schema } from "effect";

import { Program } from "../index.ts";
import { pick, tracing } from "../laws/support.test-support.ts";
import * as ProgramMcp from "./index.ts";
import {
  answer,
  base,
  connect,
  described,
  draws,
  host,
  note,
  outputs,
  refused,
  review,
  runs,
  taken,
} from "./Server.test-support.ts";

it.effect.prop(
  "M2 property: the program lists exactly its inputs and an output read when needed",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { caller, calls } = host(draw);
      const names = [...draw.tags, "toString", "__proto__", draw.tag].filter(
        (name) => name !== "read",
      );
      for (const tags of [[], ["read"], names, names.toReversed()]) {
        const inputs = Object.fromEntries(
          tags.map((tag) => [tag, note.annotate({ description: " " + tag + " " })]),
        );
        for (const read of Object.hasOwn(inputs, "read") ? [false] : [true, false]) {
          const declaration = Program.make(draw.name, {
            ...base,
            inputs,
            outputs: read ? outputs : {},
          });
          const server = yield* ProgramMcp.server(declaration, caller);
          expect(server.name).toBe(draw.name);
          const client = yield* connect(server);
          const { tools } = yield* client.listTools();
          expect(tools.map((tool) => tool.name).sort()).toEqual(
            [...Object.keys(inputs), ...(read ? ["read"] : [])].sort(),
          );
          for (const tool of tools) {
            expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
            if (read && tool.name === "read") {
              expect(tool.description?.trim()).toBeTruthy();
              expect(tool.inputSchema.properties ?? {}).toEqual({});
            } else {
              expect(tool.description).toBe(" " + tool.name + " ");
              expect(tool.inputSchema).toMatchObject({
                required: ["data"],
                properties: {
                  data: {
                    type: "object",
                    required: ["line"],
                    properties: { line: { type: "string" } },
                    additionalProperties: false,
                  },
                },
              });
            }
          }
        }
      }
      expect(calls).toEqual([]);
    }).pipe(Effect.scoped),
  runs,
);

const rejected = (
  declaration: Program.Declaration,
  caller: ReturnType<typeof host>["caller"],
  tag: string,
  reason: ProgramMcp.NotListable["reason"],
) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(ProgramMcp.server(declaration, caller));
    expect(error).toBeInstanceOf(ProgramMcp.NotListable);
    expect(error).toMatchObject({ tag, reason });
  });

it.effect.prop(
  "M3 property: validate the whole declaration, descriptions, collisions and prefixed names",
  { draw: draws, punctuation: pick([".", "/", " ", ":", "é", "\n"]) },
  ({ draw, punctuation }) =>
    Effect.gen(function* () {
      const { caller, calls } = host(draw);
      const tag = "N" + draw.tag;
      const make = (name: string, last: string, body: Schema.Codec<unknown, unknown> = note) =>
        Program.make(name, { ...base, inputs: { first: note, [last]: body } });
      expect(
        yield* Effect.flip(ProgramMcp.server(make(draw.name, tag, Schema.String), caller)),
      ).toMatchObject({
        _tag: "InvalidProgram",
        reason: "actions",
        path: ["inputs", tag, "actions"],
      });
      for (const body of [
        Schema.String.annotate({ actions: [] }),
        note.annotate({ description: " \t\n " }),
      ])
        yield* rejected(make(draw.name, tag, body), caller, tag, "no_description");
      yield* rejected(
        Program.make(draw.name, { ...base, inputs: { first: note, read: note }, outputs }),
        caller,
        "read",
        "name_clash",
      );
      yield* rejected(make(draw.name, ""), caller, "", "bad_name");
      yield* rejected(make(draw.name, tag + punctuation), caller, tag + punctuation, "bad_name");
      yield* rejected(make(draw.name + punctuation, tag), caller, "first", "bad_name");
      yield* rejected(
        Program.make(draw.name + punctuation, { ...base, inputs: {} }),
        caller,
        "",
        "bad_name",
      );
      for (const prefix of ["claude-code-", "codex-"]) {
        const name = prefix + draw.name;
        const limit = 64 - ("mcp__" + name + "__").length;
        for (const size of [limit - 1, limit])
          yield* ProgramMcp.server(make(name, tag.padEnd(size, "_")), caller);
        const long = tag.padEnd(limit + 1, "_");
        yield* rejected(make(name, long), caller, long, "bad_name");
      }
      const longName = draw.name.padEnd(54, "x");
      yield* rejected(
        Program.make(longName, { ...base, inputs: { x: note }, outputs }),
        caller,
        "read",
        "bad_name",
      );
      expect(calls).toEqual([]);
    }),
  runs,
);

it.effect.prop(
  "M4 property: list and run closed codecs, reject open positions and conversion failures",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { caller, calls } = host(draw);
      const make = (body: Schema.Codec<unknown, unknown>) =>
        Program.make(draw.name, { ...base, inputs: { first: note, [draw.tag]: body } });
      for (const leaf of [Schema.Unknown, Schema.Any, Schema.Json]) {
        for (const body of [
          leaf,
          Schema.Struct({ valid: Schema.Int, bad: Schema.optionalKey(leaf) }),
          Schema.Array(leaf),
          Schema.Record(Schema.String, leaf),
          Schema.StructWithRest(Schema.Struct({ label: Schema.String }), [
            Schema.Record(Schema.String, leaf),
          ]),
          Schema.Tuple([Schema.Int, leaf]),
          Schema.Union([Schema.String, leaf]),
          Schema.Struct({
            nested: Schema.Array(
              Schema.Struct({ [draw.tag]: leaf }).annotate({ identifier: "Nested" }),
            ),
          }),
        ])
          yield* rejected(make(body.annotate(described)), caller, draw.tag, "open_schema");
      }
      yield* rejected(
        make(Schema.Struct({ [Symbol()]: Schema.String }).annotate(described)),
        caller,
        draw.tag,
        "no_json_schema",
      );
      for (const malformed of [
        { $ref: "#/$defs/missing" },
        { $ref: "#/$defs/%" },
        { type: "not-a-type" },
      ]) {
        const invalid = Schema.String.check(
          Schema.makeFilter(() => true, { toJsonSchema: () => malformed }),
        );
        yield* rejected(make(invalid.annotate(described)), caller, draw.tag, "no_json_schema");
      }
      interface Tree {
        readonly id: number;
        readonly children: ReadonlyArray<Tree>;
      }
      const tree: Schema.Codec<Tree> = Schema.Struct({
        id: Schema.Int,
        children: Schema.Array(Schema.suspend(() => tree)),
      }).annotate({ identifier: "Tree", ...described });
      const inputs = {
        tree,
        tuple: Schema.Tuple([Schema.String, Schema.NumberFromString]).annotate(described),
        choice: Schema.Union([Schema.String, Schema.Int]).annotate(described),
        record: Schema.Record(Schema.String, Schema.Int).annotate({ ...described, examples: [{}] }),
        labeled: Schema.StructWithRest(Schema.Struct({ label: Schema.String }), [
          Schema.Record(Schema.String, Schema.String),
        ]).annotate(described),
        scalar: Schema.Int.check(Schema.isGreaterThan(0)).annotate(described),
        empty: Schema.Struct({}).annotate(described),
        nested: Schema.Struct({ children: Schema.Array(Schema.Struct({})) }).annotate(described),
      };
      const declaration = Program.make(draw.name, { ...base, inputs });
      const client = yield* connect(yield* ProgramMcp.server(declaration, caller));
      const { tools } = yield* client.listTools();
      expect(tools.find((t) => t.name === "tree")?.inputSchema).toMatchObject({
        properties: { data: { $ref: "#/$defs/Tree" } },
        $defs: { Tree: { type: "object" } },
      });
      for (const [name, data] of Object.entries({
        tree: { id: draw.line, children: [{ id: draw.line, children: [] }] },
        tuple: [draw.text, String(draw.line)],
        choice: draw.text,
        record: { [draw.tag]: draw.line },
        labeled: { label: draw.name, ["extra_" + draw.tag]: draw.text },
        scalar: draw.line,
        empty: {},
        nested: { children: [{}] },
      })) {
        answer(yield* client.callTool({ name, arguments: { data } }), taken);
        expect(calls.at(-1)).toEqual([
          "send",
          expect.anything(),
          caller.sender,
          {
            _tag: name,
            data: name === "tuple" ? [draw.text, draw.line] : data,
          },
          {},
        ]);
      }
      answer(
        yield* client.callTool({
          name: "labeled",
          arguments: { data: { label: draw.name, extra: draw.line } },
        }),
        refused("bad_input"),
      );
      for (const data of [draw.line, [], { [draw.tag]: true }]) {
        answer(
          yield* client.callTool({ name: "empty", arguments: { data } }),
          refused("bad_input"),
        );
        answer(
          yield* client.callTool({ name: "nested", arguments: { data: { children: [data] } } }),
          refused("bad_input"),
        );
      }
    }).pipe(Effect.scoped),
  runs,
);

it.effect.prop(
  "M4 property: malformed keyword values fail before listing a nested schema",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { caller } = host(draw);
      for (const malformed of [
        { minimum: draw.text },
        { maximum: false },
        { minLength: -draw.line },
        { multipleOf: 0 },
        { uniqueItems: draw.line },
        { required: [draw.line] },
        { properties: { nested: { exclusiveMaximum: draw.text } } },
      ]) {
        const count = Schema.Int.check(
          Schema.makeFilter(() => true, { toJsonSchema: () => malformed }),
        );
        const inputs = { [draw.tag]: Schema.Struct({ count }).annotate(described) };
        yield* rejected(
          Program.make(draw.name, { ...base, inputs }),
          caller,
          draw.tag,
          "no_json_schema",
        );
      }
    }),
  runs,
);

it.effect.prop(
  "M4 property: draft 2020-12 checks schema positions and resolves references without reading examples as schemas",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { caller } = host(draw);
      const declaration = (keywords: Record<string, unknown>) => {
        const body = Schema.String.check(
          Schema.makeFilter(() => true, { toJsonSchema: () => keywords }),
        ).annotate(described);
        return Program.make(draw.name, { ...base, inputs: { [draw.tag]: body } });
      };
      for (const malformed of [
        { $dynamicRef: 7 },
        { deprecated: "yes" },
        { examples: 42 },
        { $dynamicRef: "#missing" },
        { $ref: "invalid ref" },
        { $ref: "#/properties/nope" },
        { $id: "entry#fragment" },
        { $id: "bad%escape" },
        { $schema: "relative" },
        { $vocabulary: { relative: true } },
        { $vocabulary: { "urn:test": draw.line } },
        { $anchor: "7" + draw.name },
        { $dynamicAnchor: "bad/name" },
        { $comment: draw.line },
        { title: false },
        { allOf: [{ description: draw.line }] },
        { readOnly: draw.text },
        { writeOnly: {} },
        { contentMediaType: false },
        { contentEncoding: draw.line },
        { contentSchema: { examples: false } },
        { format: draw.line },
        { pattern: "[" },
        { patternProperties: { "[": true } },
        { type: ["string", "string"] },
        { unevaluatedProperties: { default: true, title: draw.line } },
        { definitions: { old: { $recursiveRef: false } } },
        { dependencies: { a: [draw.line] } },
        { $recursiveAnchor: false },
        ...["if", "then", "else", "not"].map((keyword) => ({
          [keyword]: { deprecated: draw.line },
        })),
      ]) {
        yield* rejected(declaration(malformed), caller, draw.tag, "no_json_schema");
      }
      const valid = declaration({
        $schema: "https://json-schema.org/draft/2020-12/schema",
        $id: "input.json",
        $vocabulary: { "urn:example:terms": false },
        $defs: {
          "name/part": { type: "string", $anchor: "word", $dynamicAnchor: "label" },
          embedded: { $id: "./types/item.json", type: "string" },
        },
        allOf: [
          { $dynamicRef: "#label" },
          { $ref: "#word" },
          { $ref: "#wo%72d" },
          { $ref: "#/%24defs/name~1part" },
          { $ref: "types/item.json" },
          { type: ["string", "null"] },
        ],
        examples: [{ $dynamicRef: 7 }, draw.text],
        default: { deprecated: "yes" },
        deprecated: false,
        writeOnly: true,
        readOnly: false,
        title: draw.text,
        contentEncoding: "base64",
        contentMediaType: "text/plain",
      });
      const client = yield* connect(yield* ProgramMcp.server(valid, caller));
      expect((yield* client.listTools()).tools.map((t) => t.name)).toEqual([draw.tag]);
      answer(yield* client.callTool({ name: draw.tag, arguments: { data: draw.text } }), taken);
    }).pipe(Effect.scoped),
  runs,
);

it.effect.prop(
  "M5 property: hand off the decoded message and only the two optional trace ids",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { caller, calls, target, sender } = host(draw);
      const declaration = Program.make(draw.name, { ...base, inputs: { read: note, note } });
      const client = yield* connect(yield* ProgramMcp.server(declaration, caller));
      const data = { line: String(draw.line) };
      const ids = { callId: draw.tag, "claudecode/toolUseId": draw.text };
      for (const name of ["read", "note"]) {
        for (const [_meta, trace] of [
          [undefined, {}],
          [{ ...ids, sender: "fake", extra: draw.name }, ids],
          [{ ...ids, callId: 1 }, { "claudecode/toolUseId": draw.text }],
          [{ ...ids, "claudecode/toolUseId": null }, { callId: draw.tag }],
        ] as const) {
          answer(yield* client.callTool({ name, arguments: { data }, _meta }), taken);
          expect(calls.splice(0)).toEqual([
            ["check", target, sender, { _tag: "send", tag: name }],
            ["send", target, sender, { _tag: name, data: { line: draw.line } }, trace],
          ]);
        }
        for (const args of [
          {},
          { data: {} },
          { data: { line: draw.line } },
          { data: { ...data, extra: draw.text } },
          { data, sender: "fake" },
          { data, _tag: "fake" },
          { data, extra: draw.text },
        ]) {
          answer(yield* client.callTool({ name, arguments: args }), refused("bad_input"));
          expect(calls.splice(0)).toEqual([["check", target, sender, { _tag: "send", tag: name }]]);
        }
      }
    }).pipe(Effect.scoped),
  runs,
);

it.effect.prop(
  "M6 property: recheck live authority before every send, read and malformed call",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { caller, calls, state, target, sender } = host(draw);
      const client = yield* connect(yield* ProgramMcp.server(review(draw.name), caller));
      for (const move of [
        "note",
        "list",
        "revoke",
        "note",
        "malformed",
        "read",
        "hide",
        "read",
        "restore",
        "note",
        "revoke",
        "note",
        "show",
        "read",
        ...draw.moves,
        "restore",
        "show",
        "read",
        "repeat",
      ]) {
        switch (move) {
          case "list":
            yield* client.listTools();
            break;
          case "revoke":
            state.send = false;
            break;
          case "restore":
            state.send = true;
            break;
          case "hide":
            state.read = false;
            break;
          case "show":
            state.read = true;
            break;
          case "disappear":
            state.live = false;
            break;
          case "replace":
            state.count++;
            break;
          default: {
            const read = move === "read";
            const action = read ? { _tag: "read" } : { _tag: "send", tag: "note" };
            const allowed = read ? state.read : state.send;
            const valid = move !== "malformed";
            const expected: Array<unknown> = [["check", target, sender, action]];
            if (allowed && valid)
              expected.push(
                read
                  ? ["read", target, sender]
                  : ["send", target, sender, { _tag: "note", data: { line: draw.line } }, {}],
              );
            const reply = yield* client.callTool({
              name: read ? "read" : "note",
              arguments: read || !valid ? {} : { data: { line: String(draw.line) } },
            });
            answer(
              reply,
              !allowed
                ? refused("not_allowed")
                : !valid
                  ? refused("bad_input")
                  : !state.live
                    ? refused("no_process")
                    : read
                      ? { ...taken, output: { count: String(state.count) } }
                      : taken,
            );
            expect(calls.splice(0)).toEqual(expected);
          }
        }
        expect(calls).toEqual([]);
      }
    }).pipe(Effect.scoped),
  runs,
);

it.effect.prop(
  "M6 property: final admission can still deny a send or a read after the first check permits it",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { caller, calls, target, sender } = host(draw);
      const deny = () => Effect.fail<"not_allowed">("not_allowed");
      const client = yield* connect(
        yield* ProgramMcp.server(review(draw.name), { ...caller, send: deny, read: deny }),
      );
      const send = yield* client.callTool({
        name: "note",
        arguments: { data: { line: String(draw.line) } },
      });
      const read = yield* client.callTool({ name: "read", arguments: {} });
      expect(calls).toEqual([
        ["check", target, sender, { _tag: "send", tag: "note" }],
        ["check", target, sender, { _tag: "read" }],
      ]);
      answer(send, refused("not_allowed"));
      answer(read, refused("not_allowed"));
    }).pipe(Effect.scoped),
  runs,
);

it.effect.prop(
  "M7 property: await admission alone, admit repeats and project fresh output until the target ends",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { caller, calls, state } = host(draw);
      const entered = yield* Deferred.make<void>();
      const admit = yield* Deferred.make<void>();
      const step = yield* Deferred.make<void>();
      const scope = yield* Effect.scope;
      const client = yield* connect(
        yield* ProgramMcp.server(review(draw.name), {
          ...caller,
          send: (...args) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(entered, undefined);
              yield* Deferred.await(admit);
              yield* caller.send(...args);
              yield* Effect.forkIn(Deferred.await(step), scope);
            }),
        }),
      );
      const send = client.callTool({
        name: "note",
        arguments: { data: { line: String(draw.line) } },
        _meta: { callId: draw.tag },
      });
      const first = yield* Effect.forkChild(send);
      yield* Deferred.await(entered);
      expect(first.pollUnsafe()).toBeUndefined();
      yield* Deferred.succeed(admit, undefined);
      answer(yield* Fiber.join(first), taken);
      answer(yield* send, taken);
      expect(calls.filter((call) => Array.isArray(call) && call[0] === "send")).toHaveLength(2);
      expect(yield* Deferred.isDone(step)).toBe(false);
      yield* Deferred.succeed(step, undefined);
      const read = client.callTool({ name: "read", arguments: {} });
      for (const count of [draw.line, draw.line + 1]) {
        state.count = count;
        answer(yield* read, { ...taken, output: { count: String(count) } });
      }
      calls.length = 0;
      answer(
        yield* client.callTool({ name: "read", arguments: { extra: draw.text } }),
        refused("bad_input"),
      );
      expect(calls).toHaveLength(1);
      state.live = false;
      answer(yield* read, refused("no_process"));
      answer(yield* send, refused("no_process"));
    }).pipe(Effect.scoped),
  runs,
);

it.effect.prop(
  "M8 property: builds and calls trace successes and refusals without private values",
  { draw: draws },
  ({ draw }) => {
    const { tracer, spans } = tracing();
    return Effect.gen(function* () {
      const { caller, state, sender } = host(draw);
      yield* Effect.flip(ProgramMcp.server(review(draw.name + "!"), caller));
      const declaration = Program.make(draw.name, {
        ...base,
        inputs: { note: Schema.String.annotate(described) },
        outputs: { value: Schema.String },
      });
      const server = yield* ProgramMcp.server(declaration, {
        ...caller,
        read: () => Effect.succeed({ value: sender.id }),
      });
      const client = yield* connect(server);
      for (const allowed of [true, false]) {
        state.send = state.read = allowed;
        yield* client.callTool({
          name: "note",
          arguments: { data: sender.id },
          _meta: { callId: sender.id },
        });
        yield* client.callTool({ name: "read", arguments: {} });
      }
      const own = spans().filter((s) => s.name.startsWith("program.mcp."));
      expect(own.map((s) => s.name)).toEqual([
        "program.mcp.server",
        "program.mcp.server",
        "program.mcp.call",
        "program.mcp.call",
        "program.mcp.call",
        "program.mcp.call",
      ]);
      expect(JSON.stringify(own.map((s) => [...s.attributes]))).not.toContain(sender.id);
    }).pipe(Effect.scoped, Effect.withTracer(tracer));
  },
  runs,
);

it.effect.prop(
  "A session operation cannot replace a declaration or take caller input",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const { caller } = host(draw);
      const declaration = review(draw.name);
      let count = 0;
      const tool = {
        name: "pickup",
        description: "Receive a private answer.",
        run: Effect.sync(() => ({ accepted: ++count })),
      };
      for (const name of ["note", "read"])
        expect(
          yield* Effect.flip(ProgramMcp.server(declaration, caller, { ...tool, name })),
        ).toMatchObject({ reason: "name_clash" });
      const client = yield* connect(yield* ProgramMcp.server(declaration, caller, tool));
      expect(
        (yield* client.callTool({ name: "pickup", arguments: { reference: draw.text } }))
          .structuredContent,
      ).toMatchObject(refused("bad_input"));
      expect((yield* client.callTool({ name: "pickup", arguments: {} })).structuredContent).toEqual(
        { accepted: 1 },
      );
    }).pipe(Effect.scoped),
  runs,
);
