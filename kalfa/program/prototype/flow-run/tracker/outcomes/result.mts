// Throwaway TypeScript analogy for the two drafts. Only the successful return types are in this exercise.
import { Schema } from "effect";

const Ticket = Schema.String.pipe(Schema.brand("tracker.ticket"));
const Closure = Schema.String.pipe(Schema.brand("tracker.closure"));
const Closed = Schema.TaggedStruct("closed", { closure: Closure });
const Remaining = Schema.TaggedStruct("remaining", { ticket: Ticket, count: Schema.Finite });

type Land = typeof Closed.Type | typeof Remaining.Type;
type Meteor = typeof Closed.Type;

declare function publish(id: typeof Closure.Type): void;
declare function land(): Promise<Land>;
declare function meteor(): Promise<Meteor>;

export async function afterMerge() {
  const result = await land();
  switch (result._tag) {
    case "closed":
      return publish(result.closure);
    case "remaining":
      return result.count;
    default:
      return result satisfies never;
  }
}

export async function afterPrint() {
  publish((await meteor()).closure);
}
