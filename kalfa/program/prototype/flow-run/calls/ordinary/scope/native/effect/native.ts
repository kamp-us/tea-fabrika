// A research adapter for one outgoing request per input. The authored Effect
// gets request makers. Only the enclosing Program step can send saved mail.
import { Process, Program } from "@kalfa/program";
import { Context, Effect, Layer, Schema } from "effect";

export interface Actor<Role extends string, Operation extends string, Protocol extends string> {
  readonly actorUse: readonly [Role, Operation, Protocol];
}

type Fields = Schema.Codec<unknown, unknown, never, never>;
type Protocol = {
  readonly id: string;
  readonly operation: string;
  readonly input: Fields;
  readonly event: string;
  readonly result: Fields;
  readonly continuing: boolean;
};

// This object carries no destination, IO service or stable identity. Its issuing
// call holds the corresponding request in a private table until this step returns.
class Letter {
  readonly _tag = "Letter";
}

export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {
    reason: Schema.Literals([
      "another invocation",
      "invalid fields",
      "unknown requirements",
      "missing listener",
      "incompatible listener",
      "unbound operation",
    ]),
  },
) {}

type Stamp = (key: string, body: unknown) => Letter;

export function actor<const Role extends string, const P extends Protocol>(
  role: Role,
  protocol: P,
) {
  type Body = P["input"]["Type"];
  const key = JSON.stringify(["native", role, protocol.operation, protocol.id]);
  const service = Context.Service<Actor<Role, P["operation"], P["id"]>, (body: Body) => Letter>(
    key,
  );

  const exact = { onExcessProperty: "error" } as const;
  const requirement = {
    role,
    operation: protocol.operation,
    protocol: protocol.id,
    input: Schema.toJsonSchemaDocument(protocol.input, exact),
    event: protocol.event,
    result: Schema.toJsonSchemaDocument(protocol.result),
    continuing: protocol.continuing,
  };
  const call = (body: Body) => service.useSync((issue) => issue(body));
  const install = (stamp: Stamp) => Layer.succeed(service)((body) => stamp(key, body));
  const check = Schema.decodeUnknownEffect(protocol.input, exact);
  return Object.assign(call, { key, service, requirement, install, check });
}

type Use = Pick<ReturnType<typeof actor>, "requirement" | "key" | "check"> & {
  readonly install: (stamp: Stamp) => Layer.Layer<never>;
};
type Services<Uses extends readonly Use[]> = Layer.Success<ReturnType<Uses[number]["install"]>>;

export function needs<const Uses extends readonly Use[]>(...uses: Uses) {
  const byKey = new Map(uses.map((use) => [use.key, use]));
  if (byKey.size !== uses.length) throw new Error("duplicate actor requirement");
  const manifest = uses.map((use) => use.requirement);

  // Build a fresh layer per delivery. A cached or privately supplied service
  // can make a Letter, but the host only recognizes one it issued in this call.
  const collect = <E>(action: Effect.Effect<Letter, E, Services<Uses>>) =>
    Effect.suspend(() => {
      const pending = new WeakMap<Letter, { key: string; body: unknown }>();
      const stamp: Stamp = (key, body) => {
        const letter = new Letter();
        pending.set(letter, { key, body });
        return letter;
      };
      // Array.map loses the union of individual layer outputs. Each member
      // installs its own tag and no keys repeat. No cast at author call sites.
      const layer = Layer.mergeAll(
        Layer.empty,
        ...uses.map((u) => u.install(stamp)),
      ) as Layer.Layer<Services<Uses>>;
      return Effect.gen(function* () {
        const current = yield* Layer.build(layer);
        const result = yield* Effect.setContext(action, current);
        const item = pending.get(result);
        const use = item && byKey.get(item.key);
        if (!item || !use) return yield* new Refused({ reason: "another invocation" });
        const body = yield* use
          .check(item.body)
          .pipe(Effect.mapError(() => new Refused({ reason: "invalid fields" })));
        return {
          role: use.requirement.role,
          operation: use.requirement.operation,
          protocol: use.requirement.protocol,
          body,
        };
      }).pipe(Effect.scoped);
    });

  return { manifest, collect };
}

// The real Program inherits the typed requirement for a host that can deliver
// this program's mail. Construction of this Layer belongs to the runner alone.
export interface Outbox<Name extends string, R> {
  readonly program: Name;
  readonly accepts: R;
}

interface Request {
  readonly role: string;
  readonly operation: string;
  readonly protocol: string;
  readonly body: unknown;
}

type Mailer = (
  request: Request,
) => Effect.Effect<void, typeof Process.NoProcess.Type | Refused, Process>;

export function native<
  const Name extends string,
  I extends Schema.Top,
  const Uses extends readonly Use[],
>(name: Name, input: I, ...uses: Uses) {
  const { manifest, collect } = needs(...uses);
  const outbox = Context.Service<Outbox<Name, Services<Uses>>, Mailer>(
    JSON.stringify(["native/outbox", name, ...uses.map((u) => u.key)]),
  );
  const handle = <E>(handler: (input: I["Type"]) => Effect.Effect<Letter, E, Services<Uses>>) =>
    Program.make(name).pipe(
      Program.inputs(input, function* (body) {
        const request = yield* collect(Effect.suspend(() => handler(body)));
        yield* outbox.use((deliver) => deliver(request));
      }),
    );
  return { manifest, handle, outbox, collect };
}
