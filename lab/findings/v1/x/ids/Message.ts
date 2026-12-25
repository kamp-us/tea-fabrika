/** What the patched kernel copy gives a step: the id of the message it handles and the step's number. */
import { Context } from "effect";

export class CurrentMessage extends Context.Service<
  CurrentMessage,
  { readonly id: string; readonly at: number }
>()("@kalfa/lab/x-ids/CurrentMessage") {}
