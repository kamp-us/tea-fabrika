/** Offer a program's ordinary inputs as MCP tools under the same permissions as a person. */
import { Effect, Layer, Result, Schema } from "effect";
import { McpSchema, McpServer, Tool, Toolkit } from "effect/ai";

import { type Process, Program } from "../index.ts";
import { NotListable, parameters } from "./schemas.ts";

export { NotListable };

const Answer = Schema.Union([
  Schema.TaggedStruct("taken", { output: Schema.optionalKey(Schema.Json) }),
  Schema.TaggedStruct("refused", {
    reason: Schema.Literals(["bad_input", "not_allowed", "no_process"]),
  }),
]);
type Answer = typeof Answer.Type;
type Message<D extends Program.Declaration> = {
  [K in keyof D["inputs"] & string]: { readonly _tag: K; readonly data: D["inputs"][K]["Type"] };
}[keyof D["inputs"] & string];
type Output<D extends Program.Declaration> = {
  readonly [K in keyof D["outputs"]]: D["outputs"][K]["Type"];
};
type Action = { readonly _tag: "send"; readonly tag: string } | { readonly _tag: "read" };
type Trace = Readonly<Partial<Record<"callId" | "claudecode/toolUseId", string>>>;
type AdmissionFailure = typeof Process.NoProcess.Type | "not_allowed";
const refused = (failure: AdmissionFailure): Answer => ({
  _tag: "refused",
  reason: failure === "not_allowed" ? "not_allowed" : "no_process",
});
type Caller<D extends Program.Declaration, S> = {
  readonly sender: S;
  readonly check: (sender: S, action: Action) => Effect.Effect<boolean>;
  readonly send: (
    sender: S,
    message: Message<D>,
    trace: Trace,
  ) => Effect.Effect<void, AdmissionFailure>;
} & (keyof D["outputs"] extends never
  ? {}
  : {
      readonly read: (sender: S) => Effect.Effect<Output<D>, AdmissionFailure>;
    });

/** Pass both fields to the Effect MCP transport for this program. */
export interface Server {
  readonly name: string;
  readonly registrations: Layer.Layer<never, never, McpServer.McpServer>;
}

const trace = McpSchema.McpRequestContext.useSync(({ requestMetadata }) => {
  const callId = requestMetadata?.callId;
  const toolId = requestMetadata?.["claudecode/toolUseId"];
  return {
    ...(typeof callId === "string" ? { callId } : {}),
    ...(typeof toolId === "string" ? { "claudecode/toolUseId": toolId } : {}),
  };
});

const valid = /^[a-zA-Z0-9_-]+$/u;

const entry = Effect.fnUntraced(function* <S>(
  name: string,
  tag: string,
  body: Schema.Codec<unknown, unknown> | undefined,
  caller: Caller<Program.Declaration, S>,
  outputs: Program.Declaration["outputs"],
) {
  // The model sees the server prefix too. Never shorten a tag into the name of a different input.
  if (!valid.test(tag) || `mcp__${name}__${tag}`.length > 64)
    return yield* new NotListable({ tag, reason: "bad_name" });
  const description =
    body === undefined ? "Read the latest output." : Schema.resolveAnnotations(body)?.description;
  if (typeof description !== "string" || !description.trim())
    return yield* new NotListable({ tag, reason: "no_description" });
  const { json, decode } = yield* parameters(tag, body);
  const tool = Tool.dynamic(tag, { description, parameters: json, success: Answer }).addDependency(
    McpSchema.McpRequestContext,
  );
  const action: Action = body === undefined ? { _tag: "read" } : { _tag: "send", tag };
  const { sender, check, send, read } = caller;
  const encode =
    body === undefined
      ? Schema.encodeEffect(Schema.toCodecJson(Schema.Struct(outputs)))
      : undefined;
  const handler = Effect.fn("program.mcp.call")(function* (
    input: unknown,
  ): Effect.fn.Return<Answer, never, McpSchema.McpRequestContext> {
    if (!(yield* check(sender, action))) return { _tag: "refused", reason: "not_allowed" };
    const args = yield* Effect.result(decode(input));
    if (Result.isFailure(args)) return { _tag: "refused", reason: "bad_input" };
    if (encode) {
      const latest = yield* Effect.result(read(sender));
      if (Result.isFailure(latest)) return refused(latest.failure);
      const output = yield* encode(latest.success).pipe(Effect.orDie);
      return { _tag: "taken", output };
    }
    const accepted = yield* Effect.result(
      send(sender, { _tag: tag, data: args.success }, yield* trace),
    );
    return Result.isSuccess(accepted) ? { _tag: "taken" } : refused(accepted.failure);
  });
  return { tool, handler };
});

// A private, no-argument operation owned by this transport session.
// It never becomes an ordinary input or a published program output.
interface SessionTool {
  readonly name: string;
  readonly description: string;
  readonly run: Effect.Effect<Schema.JsonObject>;
}

/** Build every registration before the session opens. The host checks current authority on the bound target at each call. */
export function server<const D extends Program.Declaration, S>(
  declaration: D,
  caller: Caller<NoInfer<D>, S>,
  session?: SessionTool,
): Effect.Effect<Server, NotListable | Program.InvalidProgram>;
export function server<S>(
  declaration: Program.Declaration,
  caller: Caller<Program.Declaration, S>,
  session?: SessionTool,
): Effect.Effect<Server, NotListable | Program.InvalidProgram> {
  return Effect.gen(function* () {
    const checked = Program.inspect(declaration);
    if (Result.isFailure(checked)) return yield* checked.failure;
    const { name, inputs, outputs } = declaration;
    const hasOutputs = Object.keys(outputs).length > 0;
    if (!valid.test(name)) {
      const tag = Object.keys(inputs)[0] ?? (hasOutputs ? "read" : "");
      return yield* new NotListable({ tag, reason: "bad_name" });
    }
    const entries = [];
    for (const [tag, body] of Object.entries(inputs)) {
      entries.push(yield* entry(name, tag, body, caller, outputs));
    }
    if (hasOutputs) {
      if (Object.hasOwn(inputs, "read"))
        return yield* new NotListable({ tag: "read", reason: "name_clash" });
      entries.push(yield* entry(name, "read", undefined, caller, outputs));
    }
    if (session) {
      const { name: tag, description, run } = session;
      if (!valid.test(tag) || `mcp__${name}__${tag}`.length > 64)
        return yield* new NotListable({ tag, reason: "bad_name" });
      if (!description.trim()) return yield* new NotListable({ tag, reason: "no_description" });
      if (entries.some(({ tool }) => tool.name === tag))
        return yield* new NotListable({ tag, reason: "name_clash" });
      const { json, decode } = yield* parameters(tag);
      const tool = Tool.dynamic(tag, { description, parameters: json, success: Schema.JsonObject });
      const handler = Effect.fnUntraced(function* (input: unknown) {
        if (!(yield* Effect.isSuccess(decode(input))))
          return { _tag: "refused", reason: "bad_input" };
        return yield* run;
      }, Effect.withTracerEnabled(false));
      entries.push({ tool, handler });
    }
    const kit = Toolkit.make(...entries.map((item) => item.tool));
    const handlers = Object.fromEntries(entries.map(({ tool, handler }) => [tool.name, handler]));
    return {
      name,
      registrations: McpServer.toolkit(kit).pipe(Layer.provide(kit.toLayer(handlers))),
    };
  }).pipe(Effect.withSpan("program.mcp.server"));
}
