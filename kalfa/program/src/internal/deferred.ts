import { Cause, Effect, Exit, Option, Schema, SchemaAST, Tracer } from "effect";

import type { Requested } from "./machine.ts";
import type { Key } from "./tool.ts";

export const TokenId = Schema.String.check(Schema.isUUID(4)).pipe(
  Schema.brand("@kalfa/program/TokenId"),
);
export const Ticket = Schema.Struct({ tool: Schema.String, id: TokenId });
export const Reply = Schema.TaggedStruct("tool_answer", {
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
export type RetryServices<M> = M extends { readonly [services]: infer R }
  ? R
  : M extends
        | { readonly members: ReadonlyArray<infer A> }
        | { readonly schema: infer A }
        | { readonly to: infer A }
    ? RetryServices<A>
    : never;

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

export type Definitions = ReadonlyMap<string, Definition>;
const known = new WeakMap<SchemaAST.AST, Definitions>();

/** Resolve just the program's own answers, including members of nested input unions. */
export const definitionsOf = (input: Schema.Top | undefined): Definitions => {
  if (input === undefined) return new Map();
  const cached = known.get(input.ast);
  if (cached !== undefined) return cached;
  const found = new Map<string, Definition>();
  const visit = (ast: SchemaAST.AST): void => {
    if (SchemaAST.isUnion(ast)) {
      ast.types.forEach(visit);
      return;
    }
    const key = identity(ast);
    const tool = key === undefined ? undefined : bindings.get(key);
    if (tool === undefined) return;
    const other = found.get(tool.name);
    if (other !== undefined && other !== tool)
      throw new Error("two deferred tools are named " + tool.name);
    found.set(tool.name, tool);
  };
  visit(input.ast);
  known.set(input.ast, found);
  return found;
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

/** A returned hand-off either leaves work outstanding or supplies a listed failure in its wire form. */
const attempt = Effect.fnUntraced(function* (
  program: string,
  tool: Definition,
  request: Requested,
  params: unknown,
) {
  const exit = yield* Effect.suspend(() => tool.execute(params, request.key, request.token)).pipe(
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
  if (Option.isNone(error) || !Schema.is(tool.error)(error.value)) return undefined;
  return yield* Schema.encodeUnknownEffect(Schema.toCodecJson(tool.error))(error.value).pipe(
    Effect.orDie,
  );
});
