// What the laws of generate and rotate share (ticket 2101): the proof key of a rotation and a generated key a test app declares, the memory world they
// run in over the stand-in `Signer`, the plan's classes of what an item holds at a generate (g) and at a rotate (r), stores whose third port answers,
// fails, throws, counts or waits, and slots that log, fail or refuse. They live apart from `Sign.test-support.ts`, which is near its size.
import { AdmissionRefused } from "@kalfa/ledger";
import { Context, Effect, Layer, Redacted, Schema } from "effect";

import * as Errors from "./Errors.ts";
import { ITEM, memoryRoute, type Route, settings } from "./Fetch.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import { quoting } from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";
import { MaySign } from "./Sign.test-support.ts";
import * as Signature from "./Signature.ts";
import { standIn } from "./Signer.test-support.ts";
import type * as Signer from "./Signer.ts";
import * as SigningKey from "./SigningKey.ts";
import * as Store from "./Store.ts";

// ---- the app's side: the proof key of a rotation, and a generated key

/** The proof key of a test app's permission to generate and rotate, as `MayManageKeys` is the real app's. */
export class MayRotate extends Context.Service<MayRotate, { readonly object: string }>()(
  "@kalfa/secrets/test/MayRotate",
) {}

/** A generated signing key of the algorithm, accepting `place`, declared from a drawn name, the one place the literal check is stepped over. */
export const declareGenerated = (
  name: string,
  algorithm: Signature.Algorithm = Signature.ed25519,
  place: Store.Place = "memory",
) =>
  // @ts-expect-error a drawn name is plain text, and `SigningKey.make` takes a name written in code
  SigningKey.make(name, { algorithm, sign: MaySign, rotate: MayRotate, place });

type Generated = ReturnType<typeof declareGenerated>;

/** A generate of `key` with a proof for `object`: what the app's guard does, with the object it is given. */
export const generateAs = (key: Generated, object: string) =>
  key.generate.pipe(Effect.provideService(MayRotate, { object }));

/** A rotate of `key` with a proof for `object`. */
export const rotateAs = (key: Generated, object: string) =>
  key.rotate.pipe(Effect.provideService(MayRotate, { object }));

/** A generate or a rotate of a key with a proof for an object, as one type, so a law can run both the same way. */
export type Make = (
  key: Generated,
  object: string,
) => Effect.Effect<
  typeof PublicKeys.PublicKey.Type,
  | Errors.NameTaken
  | Errors.SecretMissing
  | Errors.StoreCannot
  | Errors.SecretsUnavailable
  | Errors.SecretsRefused,
  Secrets.Secrets
>;

/** The two calls, by name. */
export const MAKES: ReadonlyArray<readonly ["generate" | "rotate", Make]> = [
  ["generate", generateAs],
  ["rotate", rotateAs],
];

/** A sign of `key` with its own proof. */
export const signOwn = (key: Generated, bytes: Uint8Array) =>
  key.sign(bytes).pipe(Effect.provideService(MaySign, { object: key.object }));

// ---- starting

/** What an app declares in these laws. */
type Declared = Parameters<typeof Secrets.layer>[0]["declared"];

/** `Secrets.layer` over the stores, declarations and routes, its needs given by `deps` and kept for the law to read. */
export const generateEnvironment = <ROut>(
  stores: ReadonlyArray<Store.Any>,
  declared: Declared,
  routes: ReadonlyArray<Route>,
  deps: Layer.Layer<ROut>,
) => Secrets.layer({ stores, declared, settings: settings(routes) }).pipe(Layer.provideMerge(deps));

/** The memory store's contents, a stand-in `Signer`, and slots that log: the world of one run of a law. */
export const memoryWorld = (log: Array<string> = [], fault: Fault = {}) => {
  const stand = standIn();

  return {
    stand,
    deps: Layer.mergeAll(MemoryStore.layer(), stand.layer, loggedSlots(log, fault)),
  };
};

/** The route of each key to the memory store's item `ITEM`, or to `item`. */
export const routesOf = (keys: ReadonlyArray<{ readonly name: string }>, item: string = ITEM) =>
  keys.map((key) => memoryRoute(key.name, item));

// ---- slots that log and fail

/** How the slots fail: the recorder fails or refuses each `Generated` and `Rotated`, and a keep fails its first time. */
interface Fault {
  readonly record?: "fail" | "refuse";
  readonly keepOnce?: boolean;
}

/**
 * The recorder and the kept public keys, each writing its calls to `log` (`record:<tag>`, `keep:<version>`, `read`), and failing as `fault` says. The recorder
 * keeps the facts it took, and `Recorded` reads them.
 */
const loggedSlots = (
  log: Array<string>,
  fault: Fault = {},
): Layer.Layer<Recorder.Recorder | MemoryStore.Recorded | PublicKeys.PublicKeys> =>
  Layer.effectContext(
    Effect.sync(() => {
      const facts: Array<Recorder.Fact> = [];
      const kept = new Map<string, Array<typeof PublicKeys.PublicKey.Type>>();
      let keepFails = fault.keepOnce === true;

      return Context.make(Recorder.Recorder, {
        record: (fact) =>
          Effect.suspend((): Effect.Effect<void, Errors.RecordFailed | AdmissionRefused> => {
            log.push(`record:${fact._tag}`);

            if (fact._tag === "Generated" || fact._tag === "Rotated") {
              if (fault.record === "fail") {
                return Effect.fail(
                  new Errors.RecordFailed({ cause: Redacted.make(quoting("the recorder")) }),
                );
              }

              if (fault.record === "refuse") {
                return Effect.fail(new AdmissionRefused({ admission: "no-keys", reason: "no" }));
              }
            }

            return Effect.sync(() => void facts.push(fact));
          }),
      }).pipe(
        Context.add(MemoryStore.Recorded, { facts: Effect.sync(() => [...facts]) }),
        Context.add(PublicKeys.PublicKeys, {
          keep: (name, _store, key) =>
            Effect.suspend(() => {
              log.push(`keep:${key.version}`);

              if (keepFails) {
                keepFails = false;

                return Effect.fail(
                  new Errors.RecordFailed({ cause: Redacted.make(quoting("the keep")) }),
                );
              }

              const list = kept.get(name) ?? [];

              if (!list.some((each) => each.version === key.version)) {
                kept.set(name, [...list, key]);
              }

              return Effect.void;
            }),
          read: (name) =>
            Effect.sync(() => {
              log.push("read");

              return [...(kept.get(name) ?? [])];
            }),
        }),
      );
    }),
  );

/** The facts recorded so far. */
export const facts = MemoryStore.Recorded.use((recorded) => recorded.facts);

/** The public keys kept so far for `name`. */
export const keptFor = (name: string) =>
  PublicKeys.PublicKeys.use((slot) => slot.read(Name.SecretName.make(name))).pipe(Effect.orDie);

/** A fact as a law compares it: its tag, name, store and version. */
export const brief = (fact: Recorder.Fact) => ({
  tag: fact._tag,
  name: fact.name,
  store: fact.store,
  version: fact.version,
});

// ---- the classes of what the routed item holds

/** One class of what the routed item holds before a generate or a rotate, and how it got there. */
interface Holding {
  readonly id: string;
  /** Fills `ITEM` for `key`, whose algorithm is `algorithm`; `other` is the other algorithm, and `second` a key of it routed to the same item. */
  readonly fill: (
    context: FillContext,
  ) => Effect.Effect<void, never, MemoryStore.Contents | Signer.Signer | Secrets.Secrets>;
}

/** What a fill reaches: the key, its algorithm and the other, the stand-in that makes keys put by hand, and the second key's generate. */
export interface FillContext {
  readonly key: Generated;
  readonly algorithm: Signature.Algorithm;
  readonly other: Signature.Algorithm;
  readonly stand: ReturnType<typeof standIn>;
  readonly seed: string;
  readonly second: Generated;
}

const contents = <A>(
  use: (held: MemoryStore.Contents["Service"]) => Effect.Effect<A, never, Signer.Signer>,
) => MemoryStore.Contents.use(use);

/** A key the memory store makes at `ITEM` by its own port, as a person's earlier command would have. */
const made = (context: FillContext, algorithm: Signature.Algorithm) =>
  contents((held) => held.generate(ITEM, Name.SecretName.make(context.key.name), algorithm)).pipe(
    Effect.asVoid,
  );

const putKey = (context: FillContext, algorithm: Signature.Algorithm, suffix: string) =>
  contents((held) => held.putKey(ITEM, context.stand.key(algorithm, `${context.seed}-${suffix}`)));

const putValue = (context: FillContext, suffix: string) =>
  contents((held) => held.put(ITEM, `${context.seed}-${suffix}-a-value`));

const remove = contents((held) => held.remove(ITEM));

/** The classes (g): what the item holds at a generate. The first two hold nothing; the rest hold something. */
export const generateClasses: ReadonlyArray<Holding & { readonly free: boolean }> = [
  { id: "g1 never put", free: true, fill: () => Effect.void },
  {
    id: "g2 put and taken out",
    free: true,
    fill: (context) => Effect.andThen(putKey(context, context.algorithm, "g2"), remove),
  },
  { id: "g3 a value", free: false, fill: (context) => putValue(context, "g3") },
  {
    id: "g4 a key put by hand, the same algorithm",
    free: false,
    fill: (context) => putKey(context, context.algorithm, "g4"),
  },
  {
    id: "g5 a key put by hand, the other algorithm",
    free: false,
    fill: (context) => putKey(context, context.other, "g5"),
  },
  {
    id: "g6 a made key, the same algorithm",
    free: false,
    fill: (context) => made(context, context.algorithm),
  },
  {
    id: "g7 a made key, the other algorithm",
    free: false,
    fill: (context) => made(context, context.other),
  },
];

/** The classes (r): what the item holds at a rotate, and the reason a rotate is refused, or none for the one that rotates. */
export const rotateClasses: ReadonlyArray<
  Holding & { readonly refused: Store.Missing["reason"] | undefined }
> = [
  { id: "r1 never put", refused: "absent", fill: () => Effect.void },
  {
    id: "r2 a made key taken out",
    refused: "absent",
    fill: (context) => Effect.andThen(made(context, context.algorithm), remove),
  },
  { id: "r3 a value", refused: "kind", fill: (context) => putValue(context, "r3") },
  {
    id: "r4 a key put by hand, the same algorithm",
    refused: "kind",
    fill: (context) => putKey(context, context.algorithm, "r4"),
  },
  {
    id: "r5 a key put by hand, the other algorithm",
    refused: "kind",
    fill: (context) => putKey(context, context.other, "r5"),
  },
  {
    id: "r6 a made key of this algorithm",
    refused: undefined,
    fill: (context) =>
      generateAs(context.key, context.key.object).pipe(Effect.orDie, Effect.asVoid),
  },
  {
    id: "r7 a made key of the other algorithm, made under a second name routed to the same item",
    refused: "algorithm",
    fill: (context) =>
      generateAs(context.second, context.second.object).pipe(Effect.orDie, Effect.asVoid),
  },
  {
    id: "r8 a made key, then a key put by hand over it",
    refused: "kind",
    fill: (context) =>
      Effect.andThen(made(context, context.algorithm), putKey(context, context.algorithm, "r8")),
  },
  {
    id: "r9 a made key, then a value put over it",
    refused: "kind",
    fill: (context) => Effect.andThen(made(context, context.algorithm), putValue(context, "r9")),
  },
];

// ---- stores whose third port answers, fails, throws, counts or waits

/** The memory store's ports, or a plain failure: the laws reach them through the memory store, which has all three. */
const memoryPorts = () => {
  const { holds, signs, generates } = MemoryStore.store;

  if (holds === undefined || signs === undefined || generates === undefined) {
    throw new Error("the memory store has lost a port");
  }

  return { holds, signs, generates };
};

type PublicKey = typeof PublicKeys.PublicKey.Type;

type Answer = Effect.Effect<
  Store.Found<PublicKey> | Store.Taken | Store.Missing | Store.Cannot,
  Errors.StoreFailed,
  MemoryStore.Contents | Signer.Signer
>;

/**
 * The memory store under its own id `memory`, with its third port's answers made by `wrap`: given which call it is and the memory store's own answer,
 * it gives the answer the law wants. Its `holds` and `signs` are the memory store's.
 */
export const wrappedMemory = (
  wrap: (call: "generate" | "rotate", inner: Answer) => Answer,
): Store.Store<"memory", string, MemoryStore.Contents | Signer.Signer> => {
  const { holds, signs, generates } = memoryPorts();

  return Store.make({
    id: "memory",
    item: Schema.NonEmptyString,
    place: "memory",
    holds,
    signs,
    generates: {
      generate: (item: string, name, algorithm) =>
        wrap("generate", generates.generate(item, name, algorithm)).pipe(
          Effect.flatMap((answer) =>
            answer instanceof Store.Missing
              ? Effect.die("a generate answered Missing")
              : Effect.succeed(answer),
          ),
        ),
      rotate: (item: string, name, algorithm) =>
        wrap("rotate", generates.rotate(item, name, algorithm)).pipe(
          Effect.flatMap((answer) =>
            answer instanceof Store.Taken
              ? Effect.die("a rotate answered Taken")
              : Effect.succeed(answer),
          ),
        ),
    },
  });
};

/** The faults of (f) a store can give: its port fails, throws in one of three ways, or answers `Cannot`. */
type StoreFault =
  | "fails"
  | "throws inside the Effect"
  | "throws as a defect"
  | "throws when called"
  | "cannot login"
  | "cannot algorithm";

/** A store whose every generate and rotate gives the fault, with an error that quotes `text`, and counts how often it was asked. */
export const faultyMemory = (fault: StoreFault, text: string) => {
  const asked: Array<string> = [];

  const answer = (call: string): Answer => {
    asked.push(call);

    switch (fault) {
      case "fails":
        return Effect.fail(new Errors.StoreFailed({ cause: Redacted.make(quoting(text)) }));
      case "throws inside the Effect":
        return Effect.sync(() => {
          throw quoting(text);
        });
      case "throws as a defect":
        return Effect.die(quoting(text));
      case "throws when called":
        throw quoting(text);
      case "cannot login":
        return Effect.succeed(new Store.Cannot({ reason: "login" }));
      case "cannot algorithm":
        return Effect.succeed(new Store.Cannot({ reason: "algorithm" }));
    }
  };

  return { asked, store: wrappedMemory((call) => answer(call)) };
};

/** The memory store with a count of each call of its third port, and the memory store's answers. */
export const countingMemory = () => {
  const asked: Array<string> = [];

  return {
    asked,
    store: wrappedMemory((call, inner) =>
      Effect.andThen(
        Effect.sync(() => asked.push(call)),
        inner,
      ),
    ),
  };
};

/** The memory store whose third port makes a span of its own, `memory.generates`, around its answer. */
export const tracedMemory = wrappedMemory((_call, inner) =>
  inner.pipe(Effect.withSpan("memory.generates")),
);
