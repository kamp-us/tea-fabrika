import { EntryId } from "@kalfa/ledger";
import { Schema } from "effect";

const answer = /[\da-f]{32}\.[\da-f]{16}/u.source;
/** A script's question: which one, then the facts that its person was shown. */
const AnswerId = Schema.String.check(Schema.isPattern(new RegExp(`^${answer}$`, "u")));
/** A failure that waits for a restart: the process, then the life that failed. The Ledger puts a colon between a name and what it is a child of. */
const RestartId = EntryId.check(Schema.isPattern(/:/u));

/** What a typed line answers. The two shapes share no id, and an id with neither shape answers nothing. */
export const answered = (id: string) =>
  Schema.is(AnswerId)(id)
    ? ({ _tag: "script", id } as const)
    : Schema.is(RestartId)(id)
      ? ({ _tag: "restart", id } as const)
      : ({ _tag: "nothing" } as const);

/** One line outside a prompt has no Tab to choose with. There the last word of a typed input can be the id of a question it answers. */
export const chosen = (line: string) =>
  line.startsWith("@") ? line.split(new RegExp(` --answer (?=${answer}$)`, "u")) : [line];
