// PROTOTYPE, throwaway. The illegal case, in each variant: a hand-off whose answer the program does not list must not
// give a program. Each `isError` line only compiles when the layer gave the error type; each `isProgram` line only
// compiles when listing the answer fixed it.
import { Effect, Schema } from "effect";
import { Process, type Program } from "../src/index.ts";
import * as Input from "./input.ts";
import * as ProgramA from "./variant-a-program.ts";
import * as P from "./variant-b-pipe.ts";
import * as C from "./variant-c-class.ts";

type Timeout = (typeof Process.Timeout)["Type"];
type NotAProgram<T> = T extends { readonly error: string } ? true : false;

const Fix = Input.make("fix", { notes: Schema.Array(Schema.String) });

// A hand-off whose answer is a timer's `Timeout`, as `Process.startTimer` gives.
declare const handOff: Effect.Effect<void, never, Program.Listed<Timeout>>;
const args = Schema.Struct({});

// ── A ──
const LonelyA = ProgramA.make("lonely", { args, inputs: [Fix], outputs: {} });
export const caughtA = LonelyA.toLayer(Effect.succeed(LonelyA.of({ fix: () => handOff })));
export const isErrorA: NotAProgram<typeof caughtA> = true;

const ListeningA = ProgramA.make("listening", { args, inputs: [Fix, Process.Timeout], outputs: {} });
export const fineA = ListeningA.toLayer(Effect.succeed(ListeningA.of({ fix: () => handOff, timeout: () => Effect.void })));
export const isProgramA: NotAProgram<typeof fineA> = false;

// ── B ──
export const caughtB = P.make("lonely", { args }).pipe(
  P.input(Fix, () => handOff),
  P.outputs({}),
);
export const isErrorB: NotAProgram<typeof caughtB> = true;

export const fineB = P.make("listening", { args }).pipe(
  P.input(Fix, () => handOff),
  P.input(Process.Timeout, () => Effect.void),
  P.outputs({}),
);
export const isProgramB: NotAProgram<typeof fineB> = false;

// ── C ──
export class LonelyC extends C.Class<LonelyC>()("lonely", { args, inputs: [Fix], outputs: {} }, () => ({
  fix: () => handOff,
})) {}
export const isErrorC: NotAProgram<typeof LonelyC.program> = true;

export class ListeningC extends C.Class<ListeningC>()(
  "listening",
  { args, inputs: [Fix, Process.Timeout], outputs: {} },
  () => ({ fix: () => handOff, timeout: () => Effect.void }),
) {}
export const isProgramC: NotAProgram<typeof ListeningC.program> = false;

// ── a missing handler ──
// @ts-expect-error A: `of` wants one handler per input, and `fix`'s is missing
LonelyA.of({});
// @ts-expect-error C: the class wants one handler per input, and `fix`'s is missing
export class MissingC extends C.Class<MissingC>()("missing", { args, inputs: [Fix], outputs: {} }, () => ({})) {}
