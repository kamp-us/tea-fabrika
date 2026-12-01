import { Cause, Effect, Exit, Option, Redacted, Schema, Tracer } from "effect";
import { Attribute, Scalar } from "../FinishedSpan.ts";
import type { FinishedSpan } from "../FinishedSpan.ts";

export interface Store {
  /** The end hook runs this effect synchronously, with tracing disabled. */
  readonly write: (span: FinishedSpan) => Effect.Effect<void>;
}

const isScalar = Schema.is(Scalar);
const isAttribute = Schema.is(Attribute);

const keepAttribute = (value: unknown): typeof Attribute.Type | undefined => {
  try {
    if (Redacted.isRedacted(value)) return "<redacted>";
    if (isScalar(value)) return value;
    if (!Array.isArray(value)) return undefined;
    // Read data slots, not getters or an input array's methods.
    const length: unknown = Object.getOwnPropertyDescriptor(value, "length")?.value;
    if (typeof length !== "number" || !Number.isInteger(length) || length < 0 || length > 0xffffffff) return undefined;
    const items: Array<unknown> = [];
    for (let index = 0; index < length; index++) {
      const slot = Object.getOwnPropertyDescriptor(value, index);
      if (slot === undefined || !("value" in slot)) return undefined;
      items.push(slot.value);
    }
    return isAttribute(items) ? items : undefined;
  } catch {
    return undefined;
  }
};

const keepAttributes = (entries: Iterable<readonly [string, unknown]>) => {
  const kept: Array<readonly [string, typeof Attribute.Type]> = [];
  for (const [key, value] of entries) {
    const attribute = keepAttribute(value);
    if (attribute !== undefined) kept.push([key, attribute]);
  }
  return Object.fromEntries(kept);
};

function* recordEntries(record: Readonly<Record<string, unknown>>): Generator<readonly [string, unknown]> {
  let keys: Array<string>;
  try {
    keys = Object.getOwnPropertyNames(record);
  } catch {
    return;
  }
  for (const key of keys) {
    try {
      const slot = Object.getOwnPropertyDescriptor(record, key);
      if (slot?.enumerable && "value" in slot) yield [key, slot.value];
    } catch {
      continue;
    }
  }
}

const keepRecord = (record: Readonly<Record<string, unknown>>) => keepAttributes(recordEntries(record));

const spanRef = ({ traceId, spanId, sampled }: Tracer.AnySpan) => ({ traceId, spanId, sampled });

const errorType = (error: unknown): string => {
  try {
    if (!(error instanceof Error)) return typeof error;
    // Error subclasses can supply a name, but capture must not execute a getter.
    let owner: object | null = error;
    while (owner !== null) {
      const name = Object.getOwnPropertyDescriptor(owner, "name");
      if (name !== undefined) return typeof name.value === "string" ? name.value : "Error";
      owner = Object.getPrototypeOf(owner);
    }
    return "Error";
  } catch {
    return typeof error;
  }
};

const outcomeOf = (
  exit: Exit.Exit<unknown, unknown>,
  attributes: Record<string, typeof Attribute.Type>,
): FinishedSpan["outcome"] => {
  if (Exit.isSuccess(exit)) return { _tag: "success" };
  if (Cause.hasInterruptsOnly(exit.cause)) return { _tag: "interruption" };
  attributes["error.type"] = errorType(Cause.squash(exit.cause));
  return { _tag: "failure" };
};

class CaptureSpan extends Tracer.NativeSpan {
  readonly #write: (span: FinishedSpan) => void;

  constructor(options: Parameters<Tracer.Tracer["span"]>[0], write: (span: FinishedSpan) => void) {
    super(options);
    this.#write = write;
  }

  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    if (this.status._tag === "Ended") return;
    super.end(endTime, exit);
    const attributes = keepAttributes(this.attributes);
    this.#write({
      ...spanRef(this),
      name: this.name,
      parent: Option.isSome(this.parent) ? spanRef(this.parent.value) : null,
      kind: this.kind,
      startTimeUnixNano: this.startTime,
      endTimeUnixNano: endTime,
      attributes,
      links: this.links.map(({ span, attributes }) => ({ ...spanRef(span), attributes: keepRecord(attributes) })),
      events: this.events.map(([name, timeUnixNano, attributes]) => ({
        name,
        timeUnixNano,
        attributes: keepRecord(attributes),
      })),
      outcome: outcomeOf(exit, attributes),
    });
  }
}

export const tracer = (store: Store): Tracer.Tracer => {
  const active = Tracer.make({
    span: (options) =>
      new CaptureSpan(options, (finished) => {
        // The write's defect is not the exit of the span's program.
        void Effect.runSyncExit(
          Effect.suspend(() => store.write(finished)).pipe(Effect.withTracerEnabled(false), Effect.withTracer(active)),
        );
      }),
  });
  return active;
};
