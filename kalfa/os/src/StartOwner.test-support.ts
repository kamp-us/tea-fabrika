import { expect } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import type { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect } from "effect";

/**
 * Every start on the project's ledger, ended ones too, oldest first. Each has its root or an earlier start as its parent, so a project that
 * opens again never leaves one of its own alone.
 */
export const underRoot = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  owner: { readonly place: typeof Process.Place.Type; readonly root: typeof Process.Id.Type },
) {
  const histories = yield* ProcessLedger.registrationsOn(ledger);
  const starts = histories
    .flatMap((history) => history.starts)
    .toSorted((a, b) => a.position - b.position)
    .map(({ start }) => start);
  const known = new Map<string | undefined, string>([[owner.root, "root"]]);
  for (const { process, id, parent, place } of starts) {
    expect(place, process).toBe(owner.place);
    expect(known.get(parent?.id), process + " has a parent").toBe(parent?.process ?? "a parent");
    known.set(id, process);
  }
  expect(ProcessLedger.foreignStarts(histories, owner)).toEqual(new Set());
  return starts;
});
