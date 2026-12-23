import type { Entry, Revision, Transaction } from "@kalfa/ledger";
import { Brand, Option, Result } from "effect";

import * as facts from "./facts.ts";
import type { Id, Name, StartAnswer } from "./schemas.ts";
import { PROCESSES } from "./streams.ts";
import { walk } from "./walk.ts";

/** Fold the process stream once for ownership and the first answer to each start. */
export const factsIn = (
  entries: Iterable<Pick<Entry, "body" | "revision" | "type" | "position">>,
  process: Name,
  stream: string,
  known?: Id,
) => {
  let original: facts.Starting | undefined;
  let released: facts.Starting | undefined;
  const read: Array<facts.RegisteredFact> = [];
  const starts: Array<{ start: facts.Starting; position: number; revision: number }> = [];
  const selections = new Map<
    string,
    { fact: typeof facts.Selected.Type; position: number; revision: number }
  >();
  const answers = new Map<string, StartAnswer>();
  let life = facts.empty;
  let first: number | undefined;
  let claimed = 0;
  let exhausted = false;
  let resumedAfterEnd = false;
  // Where the last life began that a saved approval gave this job.
  let approved: number | undefined;
  const retries: { position: number; decision?: facts.LocalDecision }[] = [];
  for (const entry of entries) {
    const fact = Option.getOrUndefined(facts.decode(entry.body));
    if (
      fact === undefined ||
      fact._tag !== entry.type ||
      !facts.accepts(life, fact, process) ||
      ("request" in fact && answers.has(fact.request))
    )
      return Result.fail(`the facts stream ${stream} holds an invalid entry at ${entry.revision}`);
    const { holder, approval } = life;
    life = facts.advance(life, fact);
    switch (fact._tag) {
      case "selected":
        if (selections.has(fact.change)) return Result.fail("duplicate selection");
        selections.set(fact.change, { fact, position: entry.position, revision: entry.revision });
        break;
      case "starting":
        starts.push({ start: fact, position: entry.position, revision: entry.revision });
        if (fact.id === known) original = fact;
        first = undefined;
        retries.length = 0;
        resumedAfterEnd = false;
        approved = undefined;
        claimed = entry.position;
        exhausted = false;
        break;
      case "exited":
        if (fact.local) retries.push({ position: entry.position, decision: fact.local });
        else if (
          fact.down &&
          holder?.role === "root" &&
          !holder.restart &&
          fact.pid === life.started?.pid
        )
          retries.push({ position: entry.position });
        read.push(fact);
        break;
      case "owed":
        // An older writer could lose the exit and still save its decision.
        if (
          holder?.role === "root" &&
          !holder.restart &&
          !holder.waits &&
          fact.pid === life.started?.pid &&
          life.fate._tag === "live"
        )
          retries.push({ position: entry.position });
        read.push(fact);
        break;
      case "ended":
        if (fact.pid === life.started?.pid) exhausted = true;
        read.push(fact);
        break;
      case "answered":
        answers.set(fact.request, fact.answer);
        break;
      case "stopping":
        break;
      case "closing":
      case "released":
        if (holder?.id === fact.id) {
          read.length = 0;
          if (fact._tag === "released") {
            if (fact.id === known) released = holder;
            first = undefined;
          }
        }
        break;
      case "started":
        resumedAfterEnd ||= exhausted && !approval;
        if (approval) approved = entry.position;
        first ??= entry.position;
        exhausted = false;
        if (holder !== undefined && !answers.has(holder.request))
          answers.set(holder.request, { _tag: "started", id: holder.id, pid: fact.pid });
        read.push(fact);
        break;
      default:
        read.push(fact);
    }
  }
  return Result.succeed({
    facts: life.closing ? [] : read,
    holder: life.holder,
    original,
    released,
    starts,
    selections,
    effective: (start: facts.Starting) => {
      let current = start;
      for (const { fact } of selections.values())
        if (fact.id === start.id)
          current = { ...current, version: fact.version, waits: fact.waits };
      return current;
    },
    answers,
    life,
    first,
    claimed,
    exhausted,
    resumedAfterEnd,
    approved,
    retries,
  });
};

const zero = Brand.nominal<Revision>()(0);

/** Fold every page in the same step that decides a send or exit. */
export function registration(tx: Pick<Transaction, "read">, name: Name, known?: Id) {
  const stream = PROCESSES + name;
  return factsIn(
    walk(zero, (after) => tx.read(stream, after)),
    name,
    stream,
    known,
  );
}
