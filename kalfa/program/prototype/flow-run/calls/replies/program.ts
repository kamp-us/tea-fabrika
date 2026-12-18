// Throwaway stand-in for the proposed Program API. The four maps remain plain schemas.
import { Schema } from "effect";

type Schemas = Readonly<Record<string, Schema.Top>>;
const declaredReplies = Symbol("declaredReplies");

declare module "effect/Schema" {
  namespace Annotations {
    interface Annotations {
      readonly programReplies?: ReadonlyArray<string>;
    }
  }
}

export const replies =
  <const Names extends readonly [string, ...string[]]>(...names: Names) =>
  <S extends Schema.Top>(schema: S) =>
    Object.assign(schema.annotate({ programReplies: names }), { [declaredReplies]: names });

export const replyNames = (schema: Schema.Top): ReadonlyArray<string> =>
  Schema.resolveAnnotations(schema)?.programReplies ?? [];

type NamesOf<S> = S extends { readonly [declaredReplies]: ReadonlyArray<infer N> } ? N : never;
type Reply<Events extends Schemas, Names extends keyof Events> = {
  [Name in Names]: { readonly _tag: Name } & Events[Name]["Type"];
}[Names];

type Handlers<Inputs extends Schemas, Events extends Schemas> = {
  readonly [K in keyof Inputs]: (
    fields: Inputs[K]["Type"],
  ) => [NamesOf<Inputs[K]>] extends [never]
    ? void
    : Reply<Events, Extract<NamesOf<Inputs[K]>, keyof Events>>;
} & { readonly started: () => Reply<Events, keyof Events> | void };

export type Args<P extends { args: Schemas }> = {
  readonly [K in keyof P["args"]]: P["args"][K]["Type"];
};
export type ReplyFor<
  P extends { inputs: Schemas; events: Schemas },
  K extends keyof P["inputs"],
> = ReturnType<Handlers<P["inputs"], P["events"]>[K]>;

export const make = <
  const Name extends string,
  const Args extends Schemas,
  const Inputs extends Schemas,
  const Events extends Schemas,
  const Outputs extends Schemas,
>(
  name: Name,
  parts: {
    readonly args: Args;
    readonly inputs: Inputs & {
      readonly [K in keyof Inputs]: Exclude<NamesOf<Inputs[K]>, keyof Events> extends never
        ? Inputs[K]
        : never;
    };
    readonly events: Events;
    readonly outputs: Outputs;
  },
) => {
  for (const [input, schema] of Object.entries(parts.inputs)) {
    for (const reply of replyNames(schema)) {
      if (!Object.hasOwn(parts.events, reply))
        throw new Error(`${name}.${input}: unknown reply ${reply}`);
    }
  }
  return {
    name,
    ...parts,
    of: (handlers: Handlers<Inputs, Events>) => handlers,
  };
};
