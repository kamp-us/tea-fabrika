import { EntryId, RemoteLedger } from "@kalfa/ledger";
import { Deferred, Effect, Layer, Option, Schema } from "effect";

import { Journal, Process, Program } from "./index.ts";
import { nameOf, Poke, untilEffect } from "./Process.test-support.ts";
import { entriesOf, placeOn, serviceOf } from "./ProcessLedger.test-support.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

export const signals = "signals/program";
export const services = Layer.merge(Journal.layerMemory, SupervisorMemory.layer);
export type Ledger = RemoteLedger["Service"];
export type Name = typeof Process.Name.Type;

export const names = (base: string) => ({
  watch: nameOf(base + "/watch"),
  target: nameOf(base + "/target"),
  peer: nameOf(base + "/peer"),
});

export const ready = (answer: typeof Process.StartAnswer.Type) => {
  if (answer._tag !== "started" || answer.id === undefined)
    throw new Error("expected a ready process");
  return { pid: answer.pid, id: answer.id };
};

export const say = (a: Process["Service"], name: Name, label: string) =>
  a.send(name, Poke.make({ label }), { id: label });
export const rows = (ledger: Ledger, name: Name) => entriesOf(ledger, "processes/" + name);
export const ends = (ledger: Ledger, name: Name) =>
  rows(ledger, name).pipe(
    Effect.map((entries) => entries.filter((e) => e.type === "exited").map((e) => e.body)),
  );
export const waitFor = (ledger: Ledger, name: Name, type: string) =>
  untilEffect(
    rows(ledger, name),
    (entries) => entries.some((e) => e.type === type),
    name + " " + type,
  );
export const live = (a: Process["Service"], name: Name) =>
  a.whereis(name).pipe(Effect.map(Option.getOrThrow));
export const plain = Program.make("plain").pipe(Program.inputs(Poke, () => Effect.void));

/** A blocked body, a defect once, or an ordinary input. A nested exit schema is a trap. */
export const listener = (heard: unknown[], gate = Deferred.makeUnsafe<void>()) => {
  let first = true;
  return Program.make("listener").pipe(
    Program.inputs(
      Schema.Union([Poke, Schema.Union([Process.Down, Process.Exit])]),
      function* (message) {
        heard.push(message);
        if (message._tag !== "poke") return;
        if (message.label === "hold") yield* Deferred.await(gate);
        if (message.label === "die" && first) {
          first = false;
          return yield* Effect.die(new Error("defect"));
        }
      },
    ),
  );
};

export const listen = Effect.fnUntraced(function* (
  a: Process["Service"],
  name: Name,
  id = "listen",
) {
  const heard: unknown[] = [];
  const gate = yield* Deferred.make<void>();
  const { pid, id: registration } = ready(
    yield* a.startChild({ name, program: listener(heard, gate) }, { id }),
  );
  return { heard, gate, caller: { name, pid }, registration };
});

export const at = (ledger: Ledger, place = "a") => serviceOf(placeOn(ledger, place));

/** An older hosted life has a pid and no registration. */
export const hosted = (ledger: Ledger, process: Name, pid: string) =>
  ledger.append("processes/" + process, EntryId.make("started:" + pid), {
    type: "started",
    body: { _tag: "started", process, pid, place: "remote", program: "old", journal: "journal" },
  });

export const stamp = (ledger: Ledger, actor: string) =>
  RemoteLedger.of({
    ...ledger,
    append: (stream, id, entry, options) =>
      ledger.append(
        stream,
        id,
        { ...entry, metadata: { ...entry.metadata, identity: { actor } } },
        options,
      ),
  });
