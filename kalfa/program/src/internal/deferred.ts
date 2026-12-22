import { Cause, Effect, Exit, Option, Schema, SchemaAST, Tracer } from "effect";

import { Guard } from "./guard.ts";
import type { Requested } from "./machine.ts";
import type { Parts } from "./parts.ts";
import type { Key } from "./tool.ts";
import { isUnavailable, retryDelay } from "./waiting.ts";

export const TokenId = Schema.String.check(Schema.isUUID(4)).pipe(
  Schema.brand("@kalfa/program/TokenId"),
);
export const Ticket = Schema.Struct({ tool: Schema.String, id: TokenId });
const Reply = Schema.TaggedStruct("tool_answer", {
  token: Ticket,
  result: Schema.Struct({ _tag: Schema.Literals(["success", "failure"]) }),
});

declare const services: unique symbol;

/** Keep the host's retry service through annotate and check. Encoding and decoding stay service-free. */
export interface AnswerSchema<A, R> extends Schema.Codec<A, unknown> {
  readonly [services]: R;
  readonly Rebuild: AnswerSchema<A, R>;
}

/** Follow input union members and the decoded side of schema wrappers, as definitionsOf does at boot. */
type Answers<M> = M extends { readonly [services]: infer R; readonly Type: infer A }
  ? { readonly services: R; readonly message: A }
  : M extends
        | { readonly members: ReadonlyArray<infer A> }
        | { readonly schema: infer A }
        | { readonly to: infer A }
    ? Answers<A>
    : never;

export type RetryServices<M> = Answers<M>["services"];
export type ListedAnswers<M> = Answers<M>["message"];

/** The declaration behind an answer schema. Its public types connect execute with the parameters and token. */
export interface Definition {
  readonly name: string;
  readonly parameters: Schema.Codec<unknown, unknown>;
  readonly error: Schema.Codec<unknown, unknown>;
  readonly answer: Schema.Codec<unknown, unknown>;
  execute(
    params: unknown,
    key: Key,
    token: typeof Ticket.Type,
  ): Effect.Effect<void, unknown, unknown>;
}

const annotation = "@kalfa/program/deferred";
const bindings = new WeakMap<object, Definition>();
const identity = SchemaAST.resolveAt<object>(annotation);

/** Only an opaque identity goes in the annotations. No function or service travels with the schema. */
export const bind = (
  tool: Omit<Definition, "answer">,
  schema: Definition["answer"],
): Definition => {
  const key = {};
  const answer = schema.annotate({ [annotation]: key });
  const bound = { ...tool, answer };
  bindings.set(key, bound);
  return bound;
};

interface Binding {
  readonly tool: Definition;
  /** The input name on a declaration. A callable takes the answer itself. */
  readonly input: string | undefined;
}

export type Definitions = ReadonlyMap<string, Binding>;
const known = new WeakMap<SchemaAST.AST, Definitions>();

/** Look up each original payload schema before a named case wraps it in data. */
export const definitionsOf = ({ input, inputFields }: Parts): Definitions => {
  if (input === undefined) return new Map();
  const cached = known.get(input.ast);
  if (cached !== undefined) return cached;
  const found = new Map<string, Binding>();
  const visit = (ast: SchemaAST.AST, name: string | undefined): void => {
    if (SchemaAST.isUnion(ast)) {
      for (const member of ast.types) visit(member, name);
      return;
    }
    const key = identity(ast);
    const tool = key === undefined ? undefined : bindings.get(key);
    if (tool === undefined) return;
    const other = found.get(tool.name);
    if (other !== undefined && (other.tool !== tool || other.input !== name))
      throw new Error("two deferred tools are named " + tool.name);
    found.set(tool.name, { tool, input: name });
  };
  if (inputFields === undefined) visit(input.ast, undefined);
  else for (const [name, schema] of Object.entries(inputFields)) visit(schema.ast, name);
  known.set(input.ast, found);
  return found;
};

const Named = Schema.Struct({ _tag: Schema.String, data: Reply });

/** An ordinary input may carry the very same data as a deferred answer. */
export const replyOf = (definitions: Definitions, json: Schema.Json) => {
  if (definitions.size === 0) return undefined;
  if (Schema.is(Reply)(json)) {
    const binding = definitions.get(json.token.tool);
    if (binding !== undefined && binding.input === undefined)
      return { payload: json, tool: binding.tool };
  }
  if (!Schema.is(Named)(json)) return undefined;
  const binding = definitions.get(json.data.token.tool);
  return binding?.input === json._tag ? { payload: json.data, tool: binding.tool } : undefined;
};

/** A locally listed failure enters through the same input as an outside answer. */
export const failureOf = (
  definitions: Definitions,
  token: typeof Ticket.Type,
  error: Schema.Json,
) => {
  const data = { _tag: "tool_answer", token, result: { _tag: "failure", error } };
  const name = definitions.get(token.tool)?.input;
  return name === undefined ? data : { _tag: name, data };
};

/** Decode first so boot can validate every pending request before calling any outside service. */
export const prepare = Effect.fnUntraced(function* (
  program: string,
  tool: Definition,
  request: Requested,
) {
  const params = yield* Schema.decodeUnknownEffect(Schema.toCodecJson(tool.parameters))(
    request.params,
  ).pipe(Effect.orDie);
  return attempt(program, tool, request, params);
});

/** Before each new ask a host's guard waits out a pause, then says whether the sender may still use the job. */
const mayRetry = (guard: Guard, source: Requested["source"]) =>
  source === undefined ? Effect.succeed(false) : guard.retry(source);

/**
 * A returned hand-off either leaves work outstanding or supplies a listed failure in its wire form. While its provider is away
 * no hand-off was made, so it asks again with the same key and token, unless the tool lists that failure as an answer.
 */
const attempt = Effect.fnUntraced(function* (
  program: string,
  tool: Definition,
  request: Requested,
  params: unknown,
) {
  const listed = Schema.is(tool.error);
  const guard = yield* Guard;
  let first = true;
  const ask = Effect.suspend(() => {
    const check = first || !guard ? Effect.succeed(true) : mayRetry(guard, request.source);
    first = false;
    // A sender who lost access gets no more calls. The hand-off stays outstanding, as one a later life may not send again.
    return Effect.flatMap(check, (allowed) =>
      allowed ? tool.execute(params, request.key, request.token) : Effect.void,
    );
  });
  const exit = yield* ask.pipe(
    Effect.retry({ while: (e) => isUnavailable(e) && !listed(e), schedule: retryDelay }),
    Effect.withSpan(tool.name, {
      ...(request.link === undefined ? {} : { parent: Tracer.externalSpan(request.link) }),
      attributes: {
        "kalfa.program.name": program,
        "kalfa.program.tool": tool.name,
        "kalfa.program.delivery": request.id,
        "kalfa.program.key": request.key,
      },
    }),
    Effect.exit,
  );
  if (Exit.isSuccess(exit)) return undefined;
  if (Cause.hasDies(exit.cause) || Cause.hasInterrupts(exit.cause)) {
    return yield* Effect.orDie(Effect.failCause(exit.cause));
  }
  const error = Cause.findErrorOption(exit.cause);
  if (Option.isNone(error) || !listed(error.value)) return undefined;
  return yield* Schema.encodeUnknownEffect(Schema.toCodecJson(tool.error))(error.value).pipe(
    Effect.orDie,
  );
});
