import { Cause, Effect, Exit, Option, Predicate, Redacted, Schema, Tracer } from "effect";

import { Attribute, FailureDetail, Scalar } from "../FinishedSpan.ts";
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
    if (
      typeof length !== "number" ||
      !Number.isInteger(length) ||
      length < 0 ||
      length > 0xffffffff
    )
      return undefined;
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

const keepAttributes = (entries: Iterable<readonly [string, unknown]>, omittedKey?: string) => {
  const kept: Array<readonly [string, typeof Attribute.Type]> = [];
  for (const [key, value] of entries) {
    if (key === omittedKey) continue;
    const attribute = keepAttribute(value);
    if (attribute !== undefined) kept.push([key, attribute]);
  }
  return Object.fromEntries(kept);
};

function* recordEntries(
  record: Readonly<Record<string, unknown>>,
): Generator<readonly [string, unknown]> {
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

const keepRecord = (record: Readonly<Record<string, unknown>>) =>
  keepAttributes(recordEntries(record));

const spanRef = ({ traceId, spanId, sampled }: Tracer.AnySpan) => ({ traceId, spanId, sampled });

const errorType = (error: unknown): string => {
  if (!Predicate.isObjectKeyword(error)) return typeof error;
  try {
    // Recognize Error without an unguarded instanceof walk through proxies.
    const owners = new Set<object>();
    let owner: object | null = Object.getPrototypeOf(error);
    while (owner !== null && !owners.has(owner)) {
      owners.add(owner);
      if (owner === Error.prototype) {
        for (const prototype of owners) {
          const name = Object.getOwnPropertyDescriptor(prototype, "name");
          if (name !== undefined)
            return Object.hasOwn(name, "value") && typeof name.value === "string"
              ? name.value
              : "Error";
        }
        return "Error";
      }
      owner = Object.getPrototypeOf(owner);
    }
  } catch {
    return typeof error;
  }
  return typeof error;
};

export interface FailureDetailRule {
  readonly span: string;
  readonly prototype: object;
  /** Reviewed static text and facts from the source contract. Shape checks cannot prove provenance. */
  readonly detail: typeof FailureDetail.Type;
}

const ownData = (owner: object, key: PropertyKey): unknown => {
  const slot = Object.getOwnPropertyDescriptor(owner, key);
  return slot && Object.hasOwn(slot, "value") ? slot.value : undefined;
};
const isFailureDetail = Schema.is(FailureDetail);

const snapshotRules = (
  rules: ReadonlyArray<FailureDetailRule>,
): ReadonlyArray<FailureDetailRule> => {
  const snapshot: Array<FailureDetailRule> = [];
  try {
    const length = ownData(rules, "length");
    if (
      typeof length !== "number" ||
      !Number.isInteger(length) ||
      length < 0 ||
      length > 0xffffffff
    )
      return snapshot;
    for (let index = 0; index < length; index++) {
      try {
        const rule = ownData(rules, index);
        if (!Predicate.isObjectKeyword(rule)) continue;
        const span = ownData(rule, "span");
        const prototype = ownData(rule, "prototype");
        const source = ownData(rule, "detail");
        if (
          typeof span !== "string" ||
          !Predicate.isObjectKeyword(prototype) ||
          !Predicate.isObjectKeyword(source)
        )
          continue;
        const detail: Record<string, unknown> = {};
        for (const key of ["reason", "explanation", "retryable"]) {
          const slot = Object.getOwnPropertyDescriptor(source, key);
          if (slot !== undefined)
            detail[key] = Object.hasOwn(slot, "value") ? slot.value : undefined;
        }
        if (isFailureDetail(detail)) snapshot.push({ span, prototype, detail });
      } catch {
        continue;
      }
    }
  } catch {
    return snapshot;
  }
  return snapshot;
};

const detailOf = (
  rules: ReadonlyArray<FailureDetailRule>,
  span: string,
  cause: Cause.Cause<unknown>,
) => {
  if (rules.length === 0 || cause.reasons.length !== 1) return;
  const [reason] = cause.reasons;
  if (reason === undefined || !Cause.isFailReason(reason)) return;
  if (!Predicate.isObjectKeyword(reason.error)) return;
  try {
    const prototype: unknown = Object.getPrototypeOf(reason.error);
    return rules.find((rule) => rule.span === span && rule.prototype === prototype)?.detail;
  } catch {
    return undefined;
  }
};

const outcomeOf = (
  exit: Exit.Exit<unknown, unknown>,
  attributes: Record<string, typeof Attribute.Type>,
  span: string,
  rules: ReadonlyArray<FailureDetailRule>,
): FinishedSpan["outcome"] => {
  if (Exit.isSuccess(exit)) return { _tag: "success" };
  if (Cause.hasInterruptsOnly(exit.cause)) return { _tag: "interruption" };
  attributes["error.type"] = errorType(Cause.squash(exit.cause));
  const detail = detailOf(rules, span, exit.cause);
  return detail === undefined ? { _tag: "failure" } : { _tag: "failure", detail: { ...detail } };
};

class CaptureSpan extends Tracer.NativeSpan {
  readonly #write: (span: FinishedSpan) => void;
  readonly #rules: ReadonlyArray<FailureDetailRule>;

  constructor(
    options: Parameters<Tracer.Tracer["span"]>[0],
    write: (span: FinishedSpan) => void,
    rules: ReadonlyArray<FailureDetailRule>,
  ) {
    super(options);
    this.#write = write;
    this.#rules = rules;
  }

  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    if (this.status._tag === "Ended") return;
    super.end(endTime, exit);
    const attributes = keepAttributes(this.attributes, "error.type");
    this.#write({
      ...spanRef(this),
      name: this.name,
      parent: Option.isSome(this.parent) ? spanRef(this.parent.value) : null,
      kind: this.kind,
      startTimeUnixNano: this.startTime,
      endTimeUnixNano: endTime,
      attributes,
      links: this.links.map(({ span, attributes }) => ({
        ...spanRef(span),
        attributes: keepRecord(attributes),
      })),
      events: this.events.map(([name, timeUnixNano, attributes]) => ({
        name,
        timeUnixNano,
        attributes: keepRecord(attributes),
      })),
      outcome: outcomeOf(exit, attributes, this.name, this.#rules),
    });
  }
}

export const tracer = (
  store: Store,
  rules: ReadonlyArray<FailureDetailRule> = [],
): Tracer.Tracer => {
  const snapshot = snapshotRules(rules);
  const write = (finished: FinishedSpan) => {
    // The write's defect is not the exit of the span's program.
    void Effect.runSyncExit(
      Effect.suspend(() => store.write(finished)).pipe(
        Effect.withTracerEnabled(false),
        Effect.withTracer(active),
      ),
    );
  };
  const active = Tracer.make({ span: (options) => new CaptureSpan(options, write, snapshot) });
  return active;
};
