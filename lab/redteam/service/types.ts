/**
 * What the types catch because a state is its own requirement, and what they would catch without it.
 * `npx tsc --noEmit -p redteam/service` fails if a line marked `@ts-expect-error` starts to compile, or if a line that
 * is said to compile stops. `bash redteam/service/compile-errors.sh` prints the errors.
 */
import { Context, Effect, Schema, type Types } from "effect";

import { Process, Program, State } from "../../contenders/service/kernel/index.ts";
import { ids, notes } from "../../contenders/service/programs/notes.ts";
import * as Recorded from "./lib/Recorded.ts";

const Empty = Schema.Struct({});
const Go = Program.make("go", { inputs: { go: Empty }, events: { said: Schema.String } });

// ---- 1. The two mistakes the builder's tests catch need no per-state type. Two plain markers catch both.
interface InStep {
  readonly inStep: unique symbol;
}
interface MayWrite {
  readonly mayWrite: unique symbol;
}
declare const plain: {
  readonly get: Effect.Effect<number, never, InStep>;
  readonly set: (n: number) => Effect.Effect<void, never, InStep | MayWrite>;
};
declare const readOnly: <A, E>(effect: Effect.Effect<A, E, InStep>) => Effect.Effect<A, E>;
readOnly(plain.get);
// @ts-expect-error read-only code that writes
readOnly(plain.set(1));
// @ts-expect-error a state outside a step
export const outside: Effect.Effect<void> = plain.set(1);

// ---- 2. One name, two types. Today's product refuses this at compile time, because the requirement holds the name and
// the type (`StateClash`, kalfa/program/src/Program.ts). The prototype dropped that check, so here it compiles.
const asNumber = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
const asText = State.make("count", { schema: Schema.String, defaultValue: () => "" });
const clashing = () => Effect.andThen(asNumber.set(1), asText.set("x"));
export const compilesHere = Program.implement(Go, { inputs: { go: clashing } });

// The product's check, copied, on the prototype's own requirement types. It costs these 8 lines.
type StateNames<R> = R extends State.State<infer N, any> ? N : never;
type Clashes<R> = { [N in StateNames<R>]: Types.IsUnion<Extract<R, State.State<N, any>>> extends true ? N : never }[StateNames<R>];
type Clash<H> = H extends { readonly go: () => Effect.Effect<any, any, infer R> } ? Clashes<R> : never;
declare const implementChecked: <H extends Program.Handlers<typeof Go>>(
  inputs: H & ([Clash<H>] extends [never] ? unknown : `two states are named ${Clash<H>}`),
) => void;
implementChecked({ go: () => asNumber.set(1) });
// @ts-expect-error two states are named count
implementChecked({ go: clashing });
// One name and one type are one requirement, so no type can see this. The product stops it at run time, by object identity.
const twin = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
implementChecked({ go: () => Effect.andThen(asNumber.set(1), twin.set(2)) });

// ---- 3. A signature can say which states a piece of code may touch. Only a per-state requirement can hold it to that.
export const touchesNotes = (body: Effect.Effect<void, never, typeof notes | State.Write>) => body;
touchesNotes(notes.set([]));
// @ts-expect-error it touches the sequence as well
touchesNotes(Effect.asVoid(Effect.andThen(notes.set([]), ids.next)));

// ---- 4. Mistakes that compile here, each with its failure at run time in edges.test.ts.
export const stateInBackground = Process.make(Program.implement(Go, { inputs: { go: () => Effect.void }, background: asNumber.set(1) }), "p");
export const selfInHandler = Process.make(
  Program.implement(Go, { inputs: { go: () => Effect.orDie(Process.Self.use((self) => self.run(asNumber.set(1)))) } }),
  "p",
);

// ---- 5. Outside work that is not recorded.
class Mailer extends Context.Service<Mailer, { readonly send: (to: string) => Effect.Effect<string> }>()("rt/Mailer") {}
const send = Mailer.use((mailer) => mailer.send("a"));
export const forgottenCompiles = Program.implement(Go, { inputs: { go: () => Effect.asVoid(send) } });
export const recorded = Recorded.implement(Go, { inputs: { go: () => Effect.asVoid(Recorded.once("mail", Schema.String, send)) } });
export const forgotten = Recorded.implement(Go, {
  inputs: {
    // @ts-expect-error the mail is sent again after a crash
    go: () => Effect.asVoid(send),
  },
});
// The mailer is still something the process needs.
// @ts-expect-error Mailer is missing
export const stillNeeded: Program.Implementation<typeof Go, never> = recorded;
// The limit: work that names no service is invisible. Nothing in the requirements says `fetch`.
export const hidden = Recorded.implement(Go, { inputs: { go: () => Effect.asVoid(Effect.promise(() => fetch("https://example.invalid"))) } });
