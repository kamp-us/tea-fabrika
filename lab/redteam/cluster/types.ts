// Checked by `tsc`: mistakes that a newcomer makes and that nothing catches. Every line here compiles.
import { Effect, Schema } from "effect";
import { Entity } from "effect/cluster";
import { Rpc } from "effect/rpc";
import { connect, inProcess, state } from "../../contenders/cluster/kernel.ts";
import { Note, Notes, saved } from "../../contenders/cluster/programs/notes.ts";

const seen = state("seen", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
// No `Persisted`: inputs are lost at a kill. No `WithTransaction`: a failed step leaves half its writes.
// No `primaryKey`: the same key twice is two steps. The program still compiles, and still can be connected.
export const Forgot = Entity.make("Forgot", [Rpc.make("heard", { payload: { key: Schema.String, ...Note.fields } })]);
export const ForgotLive = Forgot.toLayer(
  Forgot.of({ heard: ({ payload }) => Effect.asVoid(seen.update((all) => [...all, payload.text])) }),
).pipe(inProcess);
export const wire = connect({ from: [Notes, "mine"], event: saved, to: [Forgot, "f"], input: "heard" });
// An event that the source program never says, wired from a program that does not have it.
export const nonsense = connect({ from: [Forgot, "f"], event: saved, to: [Forgot, "f"], input: "heard" });
