import { expect, expectTypeOf, it } from "@effect/vitest";
import { pending } from "@kalfa/fabrika/tickets/pending_updates";
import { type ApplyLocal, Candidate, local } from "@kalfa/fabrika/tickets/providers/local";
import { Link, log, Receipt, Update, Why } from "@kalfa/fabrika/tickets/sync_log";
import { type Effect, Schema } from "effect";

import { bindLocal } from "./LocalBoard.ts";
import type { MayPublish, Standing } from "./TicketSync.ts";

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

// Plants: leave the opening, the receipt's revision or one reason out of the provider's declaration.
it("S type: what `local` takes and tells is what the two sync programs hand out and settle, though each declares it", () => {
  type Told = typeof local.events;
  type Settled = typeof log.input.Type.answer;
  type Without<A> = { readonly [K in keyof A as K extends "_tag" ? never : K]: A[K] };
  expectTypeOf<(typeof local.input.Type)["update"]>().toEqualTypeOf<Update>();
  expectTypeOf<Told["synced"]["Type"]>().toEqualTypeOf<
    Without<Extract<Settled, { _tag: "confirm" }>>
  >();
  expectTypeOf<Told["failed"]["Type"]>().toEqualTypeOf<
    Without<Extract<Settled, { _tag: "record_failure" }>>
  >();
});

// Plant: give `mayPublish` a default.
it("L type: a provider can't be made without the question whether it may publish", () => {
  type Args = Parameters<typeof bindLocal>;
  expectTypeOf<Args["length"]>().toEqualTypeOf<4>();
  expectTypeOf<Args[3]>().toEqualTypeOf<MayPublish>();
  const bind = (...[sync, board, origin, mayPublish]: Args) => {
    // @ts-expect-error nobody said whether this program may publish
    void bindLocal(sync, board, origin);
    return bindLocal(sync, board, origin, mayPublish);
  };
  expectTypeOf<Effect.Success<ReturnType<typeof bind>>>().toEqualTypeOf<ApplyLocal["Service"]>();
});

// The one shape that https://github.com/kamp-us/tea-fabrika/issues/3836 builds on.
it("format: a candidate names its question, the outside ticket, the message and its author, and brings no rule of its own", () => {
  const candidate = {
    question: "q",
    value: "yes",
    link,
    source: { message: "m", address: "a" },
    author: { site: "s", account: "p" },
  };
  expectTypeOf<typeof Candidate.Type>().toEqualTypeOf<
    Readonly<{
      question: string;
      value: string;
      link: typeof Link.Type;
      source: Readonly<{ message: string; address: string }>;
      author: Readonly<{ site: string; account: string }>;
    }>
  >();
  const decode = Schema.decodeUnknownSync(local.events.answer, { onExcessProperty: "error" });
  expect(decode({ candidate })).toEqual({ candidate });
  for (const key of Object.keys(candidate))
    expect(() => decode({ candidate: { ...candidate, [key]: undefined } }), key).toThrow();
  expect(() => decode({ candidate: { ...candidate, cost: 1 } })).toThrow();
});

// Plants: take any string as an id, or any integer as a revision, in one of them.
it("S type: all declarations check the same things, not only the same fields", () => {
  const { confirm, record_failure } = log.input.fields.answer.cases;
  const { synced, failed } = local.events;
  const { applied, missed } = local.answer.cases;
  // The checks a compiler can't see are in the document.
  const same = (wanted: Schema.Top, seen: RegExp, copies: readonly Schema.Top[]) => {
    const document = Schema.toJsonSchemaDocument(wanted);
    expect(JSON.stringify(document)).toMatch(seen);
    for (const copy of copies) expect(Schema.toJsonSchemaDocument(copy)).toEqual(document);
  };
  same(Update, /minLength.*exclusiveMinimum/, [
    pending.events.pending.fields.update,
    confirm.fields.update,
    record_failure.fields.update,
    local.input.fields.update,
    synced.fields.update,
    failed.fields.update,
  ]);
  same(Receipt, /minLength.*exclusiveMinimum/, [
    confirm.fields.receipt,
    synced.fields.receipt,
    applied.fields.receipt,
  ]);
  same(Why, /denied.*unavailable.*invalid/, [
    record_failure.fields.why,
    failed.fields.why,
    missed.fields.why,
  ]);
  same(Link, /minLength/, [Candidate.fields.link]);
});
