// What the laws of a fetch behind the app's Permissions guard share (ticket 2108): a test app's model and its two permission classes, the
// seven classes of input the plan draws, a world that runs a fetch over a spy store and the memory relationship store, and the app's
// "check, record, provide" shape. The model is made up here, since Permissions names no app (decision 1793). Only the `Guard*` files may
// import `@kalfa/permissions`: they are a layer of their own in `layer-rules.json`, so the core of Secrets never can.
import { Model, Permission, Relation, type Relationship } from "@kalfa/permissions";
import * as PermissionsMemory from "@kalfa/permissions/memory";
import { Arbitrary, Effect, Layer } from "effect";

import { nameAt, settings, spyStore } from "./Fetch.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Recorder from "./Recorder.ts";
import * as Secret from "./Secret.ts";
import { nameTexture } from "./Secrets.test-support.ts";
import * as Secrets from "./Secrets.ts";

// ---- the test app's model and its permission classes

/** The test app's model: a person reads a secret, or only lists it. */
const vault = Model.make("vault")
  .type("person", {})
  .type("secret", {
    relations: { reader: Relation.many(["person"]), lister: Relation.many(["person"]) },
    permissions: { fetch: (r) => r.union("reader"), list: (r) => r.union("lister") },
  });

/** The permission to fetch a secret: the proof key a secret of this app is declared with. */
export class MayFetchSecret extends Permission<MayFetchSecret>()(
  "@kalfa/secrets/test/MayFetchSecret",
  {
    model: vault,
    on: "secret",
    permission: "fetch",
  },
) {}

/** The permission to list a secret: another class on the same type, whose proof fits no fetch. */
export class MayListSecret extends Permission<MayListSecret>()(
  "@kalfa/secrets/test/MayListSecret",
  {
    model: vault,
    on: "secret",
    permission: "list",
  },
) {}

type Vault = typeof vault extends Model.Model<infer T> ? T : never;

/** One relationship the memory relationship store keeps for the test app. */
export type Held = Relationship<Vault>;

/** A secret of the test app, declared from a drawn name. `Secret.make` takes a name written in code, so a drawn one steps over that check. */
const declare = (name: string) =>
  // @ts-expect-error a drawn name is plain text, and `Secret.make` takes a name written in code
  Secret.make(name, { fetch: MayFetchSecret });

export type Declared = ReturnType<typeof declare>;

// ---- the shared log

/** One line of the shared log: the app's decision, or a fact Secrets' recorder took. Their order is the law. */
export type Line =
  | {
      readonly _tag: "decision";
      readonly subject: string;
      readonly permission: string;
      readonly object: string;
      readonly result: "allowed" | "refused";
    }
  | { readonly _tag: "fact"; readonly fact: Recorder.Fact };

/** The facts of a log, in order. */
export const factsOf = (log: ReadonlyArray<Line>): ReadonlyArray<Recorder.Fact> =>
  log.flatMap((line) => (line._tag === "fact" ? [line.fact] : []));

/** A recorder that writes each fact into `log`. */
const recorderInto = (log: Array<Line>): Layer.Layer<Recorder.Recorder> =>
  Layer.succeed(Recorder.Recorder, {
    record: (fact) => Effect.sync(() => void log.push({ _tag: "fact", fact })),
  });

// ---- the app's two doors

/**
 * The app's recorded fetch: check, record, provide, as Permissions' README writes it, recording each decision into `log`. A store that
 * cannot answer is no decision, so it records nothing.
 */
export const recordedFetch =
  (log: Array<Line>, subject: `person:${string}`, object: `secret:${string}`) =>
  <A, E, R>(step: Effect.Effect<A, E, R>) =>
    MayFetchSecret.check(subject, object).pipe(
      Effect.tap(({ subject: who, permission, object: what }) =>
        Effect.sync(() => {
          log.push({ _tag: "decision", subject: who, permission, object: what, result: "allowed" });
        }),
      ),
      Effect.tapErrorTag("Denied", ({ subject: who, permission, object: what }) =>
        Effect.sync(() => {
          log.push({ _tag: "decision", subject: who, permission, object: what, result: "refused" });
        }),
      ),
      Effect.flatMap((proof) => step.pipe(MayFetchSecret.provide(proof))),
    );

/** The two ways an app opens a fetch with no record of its own: the one-line guard, and a check whose proof it then provides. */
export const DOORS = {
  guard: (secret: Declared, subject: `person:${string}`, object: `secret:${string}`) =>
    secret.pipe(MayFetchSecret.guard(subject, object)),
  "check, then provide": (
    secret: Declared,
    subject: `person:${string}`,
    object: `secret:${string}`,
  ) =>
    MayFetchSecret.check(subject, object).pipe(
      Effect.flatMap((proof) => secret.pipe(MayFetchSecret.provide(proof))),
    ),
} as const;

// ---- the world a fetch runs in

/** The id of the spy store every guarded secret is routed to. */
export const SPY = "spy";

/**
 * Secrets over a spy store, with each declared secret routed to the item of its own name, a recorder that writes into `log`, and the memory
 * relationship store over `relationships`. `asked` is every item the store was asked to read.
 */
export const world = (
  log: Array<Line>,
  declared: ReadonlyArray<Declared>,
  relationships: ReadonlyArray<Held>,
) => {
  const spy = spyStore(SPY);

  const secrets = Secrets.layer({
    stores: [spy.store],
    declared,
    settings: settings(
      declared.map((secret) => ({ name: secret.name, store: SPY, item: secret.name })),
    ),
  }).pipe(Layer.provide(Layer.mergeAll(recorderInto(log), MemoryStore.publicKeys)), Layer.orDie);

  return {
    layer: Layer.mergeAll(secrets, PermissionsMemory.layer(vault, relationships)),
    asked: spy.asked,
  };
};

// ---- the classes of input

/** One draw: the secret names, and the words two people's ids are made from. */
export const guardDrawn = Arbitrary.all({
  texture: nameTexture,
  asker: nameTexture,
  other: nameTexture,
});

type Drawn = typeof guardDrawn extends Arbitrary.Arbitrary<infer A> ? A : never;

/** A refused class: what the store holds, for an ask by `asker` to fetch `target`. */
interface Refused {
  readonly id:
    | "b: nothing held"
    | "c: another secret"
    | "d: another subject"
    | "e: another relation";
  readonly relationships: ReadonlyArray<Held>;
}

/** A class whose check passes for another secret: the fetch is of `target`, and the guard or check is for `held`, which the asker holds. */
interface Elsewhere {
  readonly id: string;
  readonly target: Declared;
  readonly held: Declared;
  readonly relationships: ReadonlyArray<Held>;
}

/**
 * The plan's classes from one draw: (a) allowed, (b) to (e) refused, and (f) and (g) a real proof for another secret. Every secret is
 * declared in one list, so each class passes the declared check and reaches the one it is for. In (g) one object is a prefix of the other,
 * both ways.
 */
export const classes = (drawn: Drawn) => {
  const asker: `person:${string}` = `person:${drawn.asker.word}-ask`;
  const other: `person:${string}` = `person:${drawn.other.word}-other`;
  const target = declare(nameAt(drawn.texture, 0));
  const another = declare(nameAt(drawn.texture, 9));
  const short = declare(nameAt(drawn.texture, 1));
  const long = declare(nameAt(drawn.texture, 10));

  const reads = (subject: `person:${string}`, secret: Declared): Held => ({
    subject,
    relation: "reader",
    object: secret.object,
  });

  const refused: ReadonlyArray<Refused> = [
    { id: "b: nothing held", relationships: [] },
    { id: "c: another secret", relationships: [reads(asker, another)] },
    { id: "d: another subject", relationships: [reads(other, target)] },
    {
      id: "e: another relation",
      relationships: [{ subject: asker, relation: "lister", object: target.object }],
    },
  ];

  const elsewhere: ReadonlyArray<Elsewhere> = [
    {
      id: "f: another secret's proof",
      target,
      held: another,
      relationships: [reads(asker, another)],
    },
    {
      id: "g: a proof for a longer name",
      target: short,
      held: long,
      relationships: [reads(asker, long)],
    },
    {
      id: "g: a proof for a shorter name",
      target: long,
      held: short,
      relationships: [reads(asker, short)],
    },
  ];

  return {
    asker,
    declared: [target, another, short, long],
    allowed: { target, relationships: [reads(asker, target)] },
    refused,
    elsewhere,
  };
};
