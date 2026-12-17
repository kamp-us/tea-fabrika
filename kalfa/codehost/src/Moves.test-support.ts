// The moves a program could make on a value it holds, to re-point it for the code after it, and `tampered`, the check that each is refused
// and leaves the value as it was. The freeze laws run them: F9 (`Write.test.ts`) on `Write.Write` and the writers `writerOf` makes, F10
// (`github/Frozen.test.ts`) on `/github`'s writers over a grant, H11 and W7 of `/test` on every adapter's commit and comment writers, and V13
// (`Frozen.test.ts`) on an ask, its actions, its attributes, its class and its prototype. It loads no adapter, so `/test` may load it.
import { expect } from "@effect/vitest";
import { Effect } from "effect";

/** What one move gave, for each key it touched: what `Reflect` answered, or how `Object.assign` ended. */
type Answered = boolean | "TypeError" | "other error" | "assigned";

/** A move on a target: it is handed the target's own keys and a forged value for each, and answers what each step gave. */
interface Move {
  readonly label: string;
  /** What a refused step answers: `false` from `Reflect`, or a thrown `TypeError` from `Object.assign`. */
  readonly refused: Answered;
  readonly run: (
    target: object,
    forged: Readonly<Record<string, unknown>>,
  ) => ReadonlyArray<Answered>;
}

export const MOVES: ReadonlyArray<Move> = [
  {
    label: "(r1) Reflect.set of each own key",
    refused: false,
    run: (target, forged) =>
      Object.entries(forged).map(([key, value]) => Reflect.set(target, key, value)),
  },
  {
    label: "(r2) Reflect.defineProperty of each own key as a getter",
    refused: false,
    run: (target, forged) =>
      Object.entries(forged).map(([key, value]) =>
        Reflect.defineProperty(target, key, {
          get: () => value,
          enumerable: true,
          configurable: true,
        }),
      ),
  },
  {
    label: "(r3) Reflect.defineProperty of a new key, post",
    refused: false,
    run: (target, forged) => [
      Reflect.defineProperty(target, "post", {
        value: Object.values(forged)[0],
        writable: true,
        enumerable: true,
        configurable: true,
      }),
    ],
  },
  {
    label: "(r4) Reflect.deleteProperty of each own key",
    refused: false,
    run: (target, forged) => Object.keys(forged).map((key) => Reflect.deleteProperty(target, key)),
  },
  {
    label: "(r5) Reflect.setPrototypeOf to an object of forged keys",
    refused: false,
    run: (target, forged) => [Reflect.setPrototypeOf(target, { ...forged })],
  },
  {
    label: "(r6) Object.assign of each own key",
    refused: "TypeError",
    run: (target, forged) => {
      try {
        Object.assign(target, forged);

        return ["assigned"];
      } catch (error) {
        return [error instanceof TypeError ? "TypeError" : "other error"];
      }
    },
  },
];

/** What a target held before a move: each own key's descriptor, in order, and its prototype. */
interface Held {
  readonly descriptors: ReadonlyArray<
    readonly [key: PropertyKey, descriptor: PropertyDescriptor | undefined]
  >;
  readonly prototype: object | null;
}

const heldOf = (target: object): Held => ({
  descriptors: Reflect.ownKeys(target).map(
    (key) => [key, Reflect.getOwnPropertyDescriptor(target, key)] as const,
  ),
  prototype: Reflect.getPrototypeOf(target),
});

/** Puts back what `target` held, so a red run leaves the target as it found it for the laws after. A frozen target needs nothing. */
const restore = (target: object, held: Held) =>
  Effect.sync(() => {
    const keys = new Set(held.descriptors.map(([key]) => key));

    for (const key of Reflect.ownKeys(target)) {
      if (!keys.has(key)) {
        Reflect.deleteProperty(target, key);
      }
    }

    for (const [key, descriptor] of held.descriptors) {
      if (descriptor !== undefined) {
        Reflect.defineProperty(target, key, descriptor);
      }
    }

    Reflect.setPrototypeOf(target, held.prototype);
  });

/**
 * Makes `move` on `target` with `forged`, checks that each step was refused and the target is frozen, holds its keys and values, and has
 * `prototype`, a plain object's by default, then runs `after`, the law's check that what comes after the move is the real one. What the target
 * held is put back whatever happens.
 */
export const tampered = <E, R>(
  label: string,
  target: object,
  forged: Readonly<Record<string, unknown>>,
  move: Move,
  after: Effect.Effect<void, E, R>,
  prototype: object | null = Object.prototype,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => heldOf(target)),
    (held) =>
      Effect.gen(function* () {
        const answers = move.run(target, forged);

        expect(answers, `${label}, ${move.label}: every step is refused`).toEqual(
          answers.map(() => move.refused),
        );
        expect(Object.isFrozen(target), `${label}, ${move.label}: the target is frozen`).toBe(true);
        expect(
          Reflect.ownKeys(target),
          `${label}, ${move.label}: its own keys are the ones before`,
        ).toEqual(held.descriptors.map(([key]) => key));

        for (const [key, was] of held.descriptors) {
          const now = Reflect.getOwnPropertyDescriptor(target, key);

          expect(now?.value, `${label}, ${move.label}: ${String(key)} holds what it held`).toBe(
            was?.value,
          );
          expect(now?.writable, `${label}, ${move.label}: ${String(key)} is not writable`).toBe(
            false,
          );
          expect(
            now?.configurable,
            `${label}, ${move.label}: ${String(key)} is not configurable`,
          ).toBe(false);
        }

        expect(
          Reflect.getPrototypeOf(target),
          `${label}, ${move.label}: its prototype is the expected one`,
        ).toBe(prototype);

        yield* after;
      }),
    (held) => restore(target, held),
  );
