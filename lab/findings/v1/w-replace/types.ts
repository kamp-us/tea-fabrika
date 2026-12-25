/**
 * Experiment 5, the types. One contract value, two programs made from it under two names. Can one caller hold either?
 * This file is checked by `npx tsc --noEmit -p findings/v1`. Each `@ts-expect-error` is a finding.
 */
import type { Rpc, RpcGroup } from "effect/rpc";

import type { Process } from "../../../candidates/joined/kalfa/index.ts";
import { Program } from "../candidate2/kalfa.ts";
import { Notes } from "../candidate2/pages.ts";

/** The contract, as a value with no name and no code in it. */
export const Notebook = {
  inputs: Notes.declaration.inputs,
  reads: Notes.declaration.reads!,
  events: Notes.declaration.events,
  outputs: Notes.declaration.outputs,
};
export const Paper = Program.make("paper", Notebook);
export const Slate = Program.make("slate", Notebook);

type Held<P extends { readonly program: any }> = Process.Process<P["program"]>;
declare const paper: Held<typeof Paper>;
/**
 * FINDING: this compiles, and it should not. The stand-in's page erases the program's type, so the process a caller
 * holds takes any input name. A typed caller cannot be shown through `Process` in this lab.
 */
export const loose = () => paper.send("shred", {});

/** What a caller CAN hold with types: the contract's own groups, which are upstream values. */
type In = RpcGroup.Rpcs<typeof Notebook.inputs>;
type Of<Tag extends In["_tag"]> = Extract<In, { readonly _tag: Tag }>;
/** A notebook, any notebook: something that takes the contract's inputs. No program is named. */
export interface AnyNotebook {
  readonly send: <const Tag extends In["_tag"]>(
    input: Tag,
    payload: Rpc.Payload<Of<Tag>>,
  ) => Promise<Rpc.Success<Of<Tag>>>;
}
export const caller = async (book: AnyNotebook) => {
  const note = await book.send("save", { text: "buy milk" });
  const word: "undone" | "changed" | "blocked" = await book.send("undo", { edit: "e" });
  // @ts-expect-error "shred" is no input of the contract
  await book.send("shred", {});
  // @ts-expect-error `save` wants a text
  await book.send("save", { id: 1 });
  return [note.id, word] as const;
};
/** Either program fills the role, by one cast at the host, since `Process` is loose (above). */
export const fill = (
  held: Held<typeof Paper> | Held<typeof Slate>,
  run: (e: any) => Promise<any>,
) => ({ send: (input, payload) => run(held.send(input, payload as never)) }) as AnyNotebook;
