// Throwaway. An untyped caller of the patched library that skips the pack loader. `node forged.ts` in a patched checkout.
import { Journal, Program } from "@kalfa/program";
import { Cause, Effect as E, Exit, Result, Schema, Stream } from "effect";
const calls: Array<string> = [];
const text = Schema.Struct({ text: Schema.String }).annotate({ actions: ["demo"] } as any);
const declaration: any = Program.make("demo", { args: {}, inputs: { first: text, second: text }, events: {}, outputs: {}, startup: { actions: [] }, needs: [] } as any);
const implementation = (Program.implement as any)(declaration, Program.gen(function* () { calls.push("setup"); return declaration.of({ first: () => E.void }); }));
const bind = (receipt?: object): any => (Program.bind as any)({ declaration, implementation }, { name: "/demo", receipt });
const say = (what: string, bound: any) => console.log(what + ": " + (Result.isSuccess(bound) ? "ACCEPTED" : "refused, " + (bound.failure as any).reason + " " + (bound.failure as any).path.join(".")) + ", calls " + calls.length);
say("no receipt", bind());
say("a made-up object as the receipt", bind({ handlers: ["first", "second"] }));
say("a true receipt, `second` is missing", bind((Program as any).receipt(["first"])));
const forged = bind((Program as any).receipt(["first", "second"]));
say("a receipt that lies about `second`", forged);
const end: any = await E.runPromiseExit(Stream.empty.pipe(forged.success(), Stream.runDrain, E.provide(Journal.layerMemory)) as any);
const died: any = Exit.isFailure(end) ? Cause.squash(end.cause) : undefined;
console.log("  then: " + calls.join(", ") + (died ? " | ended: " + died.reason + " " + died.path?.join(".") : " | ended ok"));
