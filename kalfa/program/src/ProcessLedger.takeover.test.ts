// O14 and F14: a takeover as the facts on the ledger tell it. A child whose journal another place opened ends here with the exit reason
// `taken_over`, and its place writes one `taken_over` fact for that pid on `processes/<name>`, never an `exited`: the name reads as no longer
// live, so `whereis` answers none, a send fails `NoProcess` and the inbox admission refuses an entry nobody would read, and a later start of
// the name is a fresh start. Each law runs in memory on every pull request, on an admitting memory ledger, with the child's journal on the
// memory journal or on the ledger; the second place is a second open of the child's journal key on that journal.
import { expect, it } from "@effect/vitest";
import { AdmissionRefused } from "@kalfa/ledger";
import { Context, Effect, Option, Schema } from "effect";

import {
  appSend,
  check,
  entriesOf,
  errorOf,
  heardOf,
  hearer,
  plain,
  press,
  startHearer,
  untilHeard,
  world,
} from "./InboxLedger.test-support.ts";
import { Journal, Process } from "./index.ts";
import { InboxLedger, ProcessLedger } from "./ledger.ts";
import {
  between,
  nameOf,
  notesOf,
  open,
  pick,
  Poke,
  registryOf,
  settle,
  until,
} from "./Process.test-support.ts";

const decodeFact = Schema.decodeUnknownSync(Schema.toCodecJson(ProcessLedger.Fact));

/** The facts on a name's stream, with each entry's id and type. */
const factsOf = (ledger: Parameters<typeof entriesOf>[0], name: string) =>
  Effect.map(entriesOf(ledger, ProcessLedger.streamOf(nameOf(name))), (entries) =>
    entries
      .filter((e) => e.type !== "starting")
      .map((entry) => ({ id: entry.id, type: entry.type, fact: decodeFact(entry.body) })),
  );

// O14. Plant: skip the `taken_over` fact, and the name still reads live: `whereis` answers the old pid and the send is kept: red. Plant:
// write it only for a pid whose `started` was sent, and the restart case keeps the name owed: the send answers ok: red. F14. Plant: write
// it as an `exited`, and the no-exited line is red; give it another id, and the id line is red.
it.effect.prop(
  "O14 property: a taken-over name is not live on the ledger: for every journal, memory or ledger, a plain or supervised child, 1 to 3 messages it heard first, and where the takeover lands, on a save of a live life or on the boot of a restart owed after its step died, once a second open of its journal took it over, whereis answers none on the ledger, a send fails NoProcess, a direct append to its inbox is refused by the live-name admission with reason no process, and a later start of the name is a fresh start that hears the next message; F14: the place wrote one taken_over fact for the pid the name last read, under the id taken_over:<pid>, of type taken_over, and no exited fact for a live life",
  {
    journal: pick(["memory", "ledger"] as const),
    supervised: pick([false, true]),
    before: between(1, 3),
    at: pick(["save", "restart"] as const),
  },
  ({ journal, supervised, before, at }) =>
    Effect.gen(function* () {
      // A takeover on a restart's boot needs a restart: an unsupervised child takes it on a save.
      const restart = supervised && at === "restart";
      const w = yield* world({ journal });
      const name = "tracker";

      yield* startHearer(
        w,
        name,
        restart ? { key: name, dieOn: "x", holdOn: "x" } : plain(name),
        supervised,
      );

      for (let index = 0; index < before; index += 1) {
        yield* appSend(w, name, Poke.make({ label: `a${index}` }), `s-a${index}`);
      }

      yield* untilHeard(w.lab, name, before);

      const started = (yield* factsOf(w.raw, name)).flatMap(({ fact }) =>
        fact._tag === "started" ? [fact] : [],
      );
      const first = started.at(-1);

      if (first === undefined) {
        return yield* Effect.die(new Error("the child wrote no started fact"));
      }

      if (restart) {
        // The step holds on x; the second place opens the journal; the step dies, and the restart owed boots on a journal it no longer owns.
        yield* appSend(w, name, Poke.make({ label: "x" }), "s-x");
        yield* until(
          () => notesOf(w.lab.bench, `${name}/entered`).length === 1,
          "the step holds",
          5_000,
        );
        yield* Context.get(w.built, Journal).open(first.journal);
        yield* open(w.lab.bench, `${name}/hold`);
      } else {
        // The second place: another open of the child's own journal key, on the same journal.
        yield* Context.get(w.built, Journal).open(first.journal);
        // Its next save is refused: the message is kept by the live name, then lost with the copy, until the new place reads it.
        yield* appSend(w, name, Poke.make({ label: "b" }), "s-b");
      }

      yield* until(
        () => registryOf(w.process)?.lastExit(nameOf(name))?._tag === "taken_over",
        "the child's life ended taken over",
        5_000,
      );
      yield* settle();

      expect(
        Option.isNone(
          yield* w.run(Effect.flatMap(Process, (process) => process.whereis(nameOf(name)))),
        ),
        "whereis answers none on the ledger",
      ).toBe(true);

      const facts = yield* factsOf(w.raw, name);
      const mine = facts.filter(({ fact }) => fact.pid === first.pid);

      expect(
        mine.map(({ id, type }) => [id, type]),
        "F14: started, then one taken_over fact under taken_over:<pid>, and no exited for a live life",
      ).toEqual(
        restart
          ? [
              [`started:${first.pid}`, "started"],
              [`exited:${first.pid}`, "exited"],
              [`owed:${first.pid}`, "owed"],
              [`taken_over:${first.pid}`, "taken_over"],
            ]
          : [
              [`started:${first.pid}`, "started"],
              [`taken_over:${first.pid}`, "taken_over"],
            ],
      );
      expect(
        facts.filter(({ fact }) => fact.pid !== first.pid).map(({ type }) => type),
        "no other pid of the name has a fact",
      ).toEqual([]);

      const sent = yield* Effect.exit(appSend(w, name, Poke.make({ label: "c" }), "s-c"));

      expect(errorOf(sent), "a send fails NoProcess").toEqual(
        new Process.NoProcess({ process: nameOf(name) }),
      );

      const pressed = yield* Effect.exit(press(w.raw, name, "p"));

      expect(errorOf(pressed), "a direct append to its inbox is refused").toEqual(
        new AdmissionRefused({
          admission: InboxLedger.LiveNameAdmission.key,
          reason: "no process",
        }),
      );

      const again = yield* w.run(
        w.process.startChild(
          { name: nameOf(name), program: hearer, args: plain(name) },
          { id: "start-again" },
        ),
      );

      expect(again._tag, "a later start of the name is a fresh start").toBe("started");

      yield* appSend(w, name, Poke.make({ label: "d" }), "s-d");
      // The restart may note x before its save is refused, so the fresh start's step is found by its label.
      yield* until(
        () => heardOf(w.lab, name).some((heard) => heard.label === "d"),
        `${name} heard d`,
        5_000,
      );

      expect(heardOf(w.lab, name).at(-1)?.label, "and it hears the next message").toBe("d");
    }).pipe(Effect.scoped),
  check(30),
);
