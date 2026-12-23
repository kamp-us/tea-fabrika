import { expectTypeOf, it } from "@effect/vitest";
import type { pending } from "@kalfa/fabrika/tickets/pending_updates";
import type { Link, Update } from "@kalfa/fabrika/tickets/sync_log";

import type { Standing } from "./TicketSync.ts";

type Update = typeof Update.Type;
const link: typeof Link.Type = { provider: "p", id: "1", address: "a" };
const at = { id: "r", ticket: 7, revision: 1 };
const accepts = (update: Update) => update;

// Plants: give `create` an optional link; let `edit` go without one; make the opening optional.
it("S type: an update names its outside ticket, or makes it, and a criterion always has its opening", () => {
  accepts({ _tag: "create", ...at, provider: "p" });
  accepts({ _tag: "edit", ...at, link });
  accepts({ _tag: "criterion", ...at, link, criterion: 1, opening: 1 });
  // @ts-expect-error a new outside ticket has no link yet
  accepts({ _tag: "create", ...at, provider: "p", link });
  // @ts-expect-error a later change goes to the ticket's own link
  accepts({ _tag: "edit", ...at });
  // @ts-expect-error a change of a criterion says which opening
  accepts({ _tag: "criterion", ...at, link, criterion: 1 });
  // @ts-expect-error only a change of a criterion has an opening
  accepts({ _tag: "edit", ...at, link, opening: 1 });
});

// Plant: make the receipt of a confirmed change optional.
it("S type: a confirmed change has its receipt, and no other standing has one", () => {
  type Having<K extends string> = Extract<Standing, { readonly [_ in K]: unknown }>["_tag"];
  expectTypeOf<Having<"receipt">>().toEqualTypeOf<"confirmed">();
  expectTypeOf<Having<"why">>().toEqualTypeOf<"failed">();
});

// Plant: leave the opening out of one of the two declarations.
it("S type: what `pending_updates` hands out is what `sync_log` settles, though each declares it", () => {
  type Handed = (typeof pending.events.pending.Type)["update"];
  expectTypeOf<Handed>().toEqualTypeOf<Update>();
});
