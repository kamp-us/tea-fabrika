// PROTOTYPE, throwaway. The illegal case: a hand-off whose answer the program does not list must not compile.
import { Effect, Schema } from "effect";
import { Process, type Program } from "../src/index.ts";

type Timeout = (typeof Process.Timeout)["Type"];
import * as Face from "./entity.ts";

const Fix = Schema.TaggedStruct("fix", { notes: Schema.Array(Schema.String) });

const Lonely = Face.make("lonely", { args: Schema.Struct({}), inputs: [Fix], outputs: {} });

// A hand-off whose answer is a timer's `Timeout`, as `Process.startTimer` gives; `Timeout` is not among the inputs.
declare const handOff: Effect.Effect<void, never, Program.Listed<Timeout>>;

export const caught = Lonely.toProgram(Effect.succeed(Lonely.of({ fix: () => handOff })));

// `caught` is not a program: { error: "a hand-off answers with a message this program does not list"; missing: ... }
export const isError: typeof caught extends { readonly error: string } ? true : false = true;

// The same hand-off in a program that lists `Timeout` is a program.
const Listening = Face.make("listening", { args: Schema.Struct({}), inputs: [Fix, Process.Timeout], outputs: {} });
export const fine = Listening.toProgram(Effect.succeed(Listening.of({ fix: () => handOff, timeout: () => Effect.void })));
export const isProgram: typeof fine extends { readonly error: string } ? false : true = true;
