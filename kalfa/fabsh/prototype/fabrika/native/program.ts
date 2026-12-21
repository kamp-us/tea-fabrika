// Research model of the new API. The real runtime supplies durable input IDs and services.
import { Schema, SchemaAST } from "effect";

type Plain = Schema.Codec<unknown, unknown, never, never>;
type Fields = Readonly<Record<string, Plain>>;
type Message = Plain & { readonly fields: Fields };
type Messages = Readonly<Record<string, Message>>;
type Maps = {
  args: Fields;
  inputs: Messages;
  events: Messages;
  outputs: Messages;
};

export type Event<D extends Maps, K extends keyof D["events"] = keyof D["events"]> = {
  [N in K]: { readonly event: N; readonly data: D["events"][N]["Type"] };
}[K];

export type Failure = {
  readonly error: { readonly kind: "refused" | "unavailable"; readonly why: string };
};
type Handlers<D extends Maps> = {
  [K in keyof D["inputs"]]: (data: D["inputs"][K]["Type"], inputId: string) => Event<D> | Failure;
};

const make = <const N extends string, const D extends Maps>(name: N, maps: D) => ({
  name,
  ...maps,
});

// The existing trial checker reads plain names for schema identities. This projection
// reads the declaration's Effect schemas alone and supports the trial's struct bodies.
function identity(schema: Plain) {
  const identifier = SchemaAST.resolveIdentifier(schema.ast);
  if (!identifier) throw new Error("Schema needs an identifier in this trial");
  return identifier;
}

function describeFields(fields: Fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([name, schema]) => [name, identity(schema)]),
  );
}

function describeMessages(messages: Messages) {
  return Object.fromEntries(
    Object.entries(messages).map(([name, schema]) => [name, describeFields(schema.fields)]),
  );
}

export function describe(declaration: Maps & { name: string }) {
  return {
    name: declaration.name,
    args: describeFields(declaration.args),
    inputs: describeMessages(declaration.inputs),
    events: describeMessages(declaration.events),
    outputs: describeMessages(declaration.outputs),
  };
}

const implement = <D extends Maps, S>(
  declaration: D,
  setup: (services: S) => Handlers<NoInfer<D>>,
) => ({ declaration, start: setup });

// Static installation pairs the declaration with its exact implementation.
export function bind<D extends Maps, S>(
  declaration: D,
  candidate: { declaration: NoInfer<D>; start: (services: S) => Handlers<NoInfer<D>> } | undefined,
) {
  if (
    !candidate ||
    candidate.declaration !== declaration ||
    typeof candidate.start !== "function"
  ) {
    throw new Error("Missing matching implementation");
  }
  return (services: S) => {
    const handlers = candidate.start(services);
    const expected = Object.keys(declaration.inputs);
    const actual = Object.keys(handlers);
    if (
      expected.length !== actual.length ||
      expected.some((name) => typeof handlers[name] !== "function")
    ) {
      throw new Error("Implementation has different input handlers");
    }
    // Decode a message from the JavaScript host and check the returned event before exposing it.
    return Object.fromEntries(
      expected.map((name) => [
        name,
        (data: unknown, inputId: string) => {
          const decoded = Schema.decodeUnknownSync(declaration.inputs[name], {
            onExcessProperty: "error",
          })(data);
          const result = handlers[name](decoded, inputId);
          if (!("error" in result)) {
            const schema = declaration.events[String(result.event)];
            if (!schema || !Schema.is(schema)(result.data)) throw new Error("Invalid native event");
          }
          return result;
        },
      ]),
    ) as Handlers<D>;
  };
}

export const Program = { make, implement };
