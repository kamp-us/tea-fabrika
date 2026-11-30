// What a program that holds a value can reach of it: every key of the value and of each prototype up to `Object.prototype`, symbols
// included, and what each call of a function among them gives. The forge laws (F1 to F3) read a write and an adapter service's value
// through these, as a program that forged its way to the value would.
import { Context, Effect, type Option } from "effect";
import { Comments, Commits } from "./internal/write.ts";

/** One key a program reaches on a value: where it sits, its label, and what reading it gives. */
interface Reached {
  readonly depth: number;
  readonly label: string;
  readonly value: unknown;
}

/** Whether a program could read keys on `value`: an object or a function. */
const isObject = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

/** The label of a key: its name, or a symbol's description. */
const labelOf = (key: PropertyKey): string => (typeof key === "symbol" ? key.toString() : String(key));

/** What reading `key` on `value` gives, a getter run on the value itself; a getter that throws gives its error. */
const readOf = (value: object, key: PropertyKey): unknown => {
  try {
    return Reflect.get(value, key, value);
  } catch (error) {
    return error;
  }
};

/** Every key of `value` and of each prototype up to `Object.prototype`, symbols included, with what reading it on `value` gives. */
const reachable = (value: unknown): ReadonlyArray<Reached> => {
  const found: Array<Reached> = [];

  if (!isObject(value)) {
    return found;
  }

  let at: object | null = value;
  let depth = 0;

  while (at !== null && at !== Object.prototype) {
    for (const key of Reflect.ownKeys(at)) {
      found.push({ depth, label: labelOf(key), value: readOf(value, key) });
    }

    at = Reflect.getPrototypeOf(at);
    depth += 1;
  }

  return found;
};

/** The labels a program reaches on `value`, sorted. */
export const labels = (value: unknown): ReadonlyArray<string> =>
  reachable(value)
    .map((each) => each.label)
    .toSorted();

/**
 * Whether a reached value is an Effect, typed as one that needs nothing: the probe runs it in the law's own context, so a requirement that
 * context lacks dies, and `Effect.exit` keeps that as the run's end like any failure.
 */
const isRunnable = (value: unknown): value is Effect.Effect<unknown, unknown> => Effect.isEffect(value);

/** What a program gets of a reached value: a function's call with `args`, or the value itself. A call that throws gives nothing to run. */
const given = (value: unknown, held: unknown, args: ReadonlyArray<unknown>): unknown => {
  if (typeof held !== "function") {
    return held;
  }

  try {
    return Reflect.apply(held, value, args);
  } catch {
    return undefined;
  }
};

/**
 * Calls every function `value` reaches but `constructor` with `args`, and runs each Effect a call gives and each Effect a key holds, to
 * its end. Answers the labels of the keys that gave an Effect: a key that gives none is no way to a host.
 */
export const probe = (value: unknown, args: ReadonlyArray<unknown>): Effect.Effect<ReadonlyArray<string>> =>
  Effect.gen(function* () {
    const ran: Array<string> = [];

    for (const each of reachable(value)) {
      if (each.label === "constructor") {
        continue;
      }

      const got = given(value, each.value, args);

      if (isRunnable(got)) {
        yield* Effect.exit(got);
        ran.push(each.label);
      }
    }

    return ran.toSorted();
  });

// ---------------------------------------------------------------------------------------------------------
// A forger: services it declared by hand under the package's key strings, and the whole context
// ---------------------------------------------------------------------------------------------------------

/** A service a forger declared by hand under the key of the commit's adapter service, with none of the package's classes. */
class ForgedCommits extends Context.Service<ForgedCommits, unknown>()("@kalfa/codehost/Commits") {}

/** The same, under the key of the comment's. */
class ForgedComments extends Context.Service<ForgedComments, unknown>()("@kalfa/codehost/Comments") {}

/** What a forger finds, beside what the package's own keys find in the same context. */
interface Forged {
  readonly commits: Option.Option<unknown>;
  readonly comments: Option.Option<unknown>;
  readonly ownCommits: Option.Option<unknown>;
  readonly ownComments: Option.Option<unknown>;
  /** Every value of the context that is not in `before` and whose key is not in `open`, found with no key at all. */
  readonly added: ReadonlyArray<readonly [key: string, value: unknown]>;
}

/** The keys of the context the caller runs in now. */
export const contextKeys: Effect.Effect<ReadonlySet<string>> = Effect.map(
  Effect.context<never>(),
  (context) => new Set(context.mapUnsafe.keys()),
);

/** What a forger finds: by the two key strings, and with no key, every value the layer added but the services `open` names. */
export const forge = (before: ReadonlySet<string>, open: ReadonlyArray<string>): Effect.Effect<Forged> =>
  Effect.gen(function* () {
    const context = yield* Effect.context<never>();

    return {
      commits: yield* Effect.serviceOption(ForgedCommits),
      comments: yield* Effect.serviceOption(ForgedComments),
      ownCommits: yield* Effect.serviceOption(Commits),
      ownComments: yield* Effect.serviceOption(Comments),
      added: [...context.mapUnsafe].filter(([key]) => !before.has(key) && !open.includes(key)),
    };
  });
