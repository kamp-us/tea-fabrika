/**
 * Can a crash separate the places that `parts/` put back by hand? For each model with more than one place on disk, one
 * save is killed at storage call 1, 2, 3 and on, until a whole save fits before the kill. The dead folder is then read
 * straight from disk, with nothing opened, and each place is asked: do you know of this save?
 *
 * The answers of one kill are one line, such as `10000`: the first place knows, the others do not. A model whose places
 * cannot be separated by these kills gives only `00000` and `11111`.
 */
import { appendFileSync, cpSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { describe, expect, it, vi } from "vitest";

import { drivers } from "../c7/drivers.ts";

vi.setConfig({ testTimeout: 170_000 });
const host = { changes: async () => [] };
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const within = async (work: Promise<unknown>, ms: number) => {
  let ok = false;
  await Promise.race([
    work.then(
      () => (ok = true),
      () => undefined,
    ),
    pause(ms),
  ]);
  return ok;
};

/** A place, and the SQL that says 1 when it knows of the second save. */
type Places = Record<string, string>;
const cases: Record<
  string,
  { file: string; places: Places; big?: number; seen: ReadonlyArray<string> }
> = {
  sql: {
    file: "notes-a.db",
    places: {
      "handled mark": "SELECT count(*) FROM kalfa_inbox WHERE id = 'in-two' AND state = 'handled'",
      note: "SELECT count(*) FROM note WHERE text LIKE 'two%'",
      sequence: "SELECT count(*) FROM sequence WHERE last = 2",
      undo_log: "SELECT count(*) FROM undo_log WHERE after LIKE '%two%'",
      outbox: "SELECT count(*) FROM kalfa_outbox WHERE payload LIKE '%two%'",
    },
    seen: ["00000", "11111"],
  },
  cluster: {
    file: "kalfa.sqlite",
    places: {
      reply:
        "SELECT count(*) FROM cluster_replies r JOIN cluster_messages m ON m.id = r.request_id WHERE m.message_id = 'Notes/notes-a/save/in-two'",
      notes:
        "SELECT count(*) FROM kalfa_state WHERE id LIKE 'Notes/notes-a/%notes' AND CAST(value AS TEXT) LIKE '%two%'",
      undo: "SELECT count(*) FROM kalfa_state WHERE id = 'Notes/notes-a/undo/stacks' AND CAST(value AS TEXT) LIKE '%two%'",
    },
    seen: ["000", "111"],
  },
  workflow: {
    file: "db.sqlite",
    places: {
      "step's reply":
        "SELECT count(*) FROM cluster_replies r JOIN cluster_messages m ON m.id = r.request_id WHERE m.tag = 'activity' AND r.payload LIKE '%two%'",
      notes: "SELECT count(*) FROM kalfa_state WHERE name = 'notes' AND value LIKE '%two%'",
      undo: "SELECT count(*) FROM kalfa_state WHERE name = 'undo/journal' AND value LIKE '%two%'",
      "run's reply":
        "SELECT count(*) FROM cluster_replies r JOIN cluster_messages m ON m.id = r.request_id WHERE m.tag = 'run' AND r.payload LIKE '%two%'",
    },
    seen: ["0000", "1110", "1111"],
  },
  ledger: {
    file: "ledger.db",
    places: {
      inbox: "SELECT count(*) FROM ledger_entries WHERE stream = 'inbox/notes-a' AND id = 'in-two'",
      step: "SELECT count(*) FROM ledger_entries WHERE stream = 'steps/notes-a' AND id = 'step:2'",
    },
    seen: ["00", "10", "11"],
  },
  today: {
    file: "ledger.db",
    places: {
      inbox: "SELECT count(*) FROM ledger_entries WHERE stream = 'inbox/notes-a' AND id = 'in-two'",
      step_ok:
        "SELECT count(*) FROM ledger_entries WHERE stream LIKE 'journal/notes-a#%' AND type = 'message' AND body LIKE '%step_ok%' AND body LIKE '%\"id\":\"in-two\"%'",
      state:
        "SELECT count(*) FROM ledger_entries WHERE stream LIKE 'journal/notes-a#%' AND type = 'applied' AND json_extract(body, '$.record.state.states.notes') LIKE '%two%'",
      receipt:
        "SELECT max(0, count(*) - 1) FROM ledger_entries WHERE stream LIKE 'journal/notes-a#%' AND type = 'confirmed'",
    },
    seen: ["0000", "1000", "1100", "1110", "1111"],
  },
  "record, a snapshot every 3 lines": {
    file: "kalfa.db",
    places: {
      record: "SELECT count(*) FROM kalfa_record WHERE journal = 'notes-a' AND id = 'in-two'",
      snapshot:
        "SELECT count(*) FROM kalfa_snapshot WHERE journal = 'notes-a' AND json_extract(text, '$.cells') LIKE '%two%'",
    },
    seen: ["00", "10", "11"],
  },
  component: {
    file: "",
    big: 20_000,
    places: {
      step: "SELECT count(*) FROM steps WHERE process = 'notes-a' AND id = 'in-two'",
      snapshot: "SELECT count(*) FROM snapshots WHERE process = 'notes-a' AND body LIKE '%two%'",
    },
    seen: ["00", "11"],
  },
};

const look = (from: string, { file, places }: { file: string; places: Places }) => {
  // A copy, since a killed adapter refuses every reader of its own folder.
  const dir = mkdtempSync(join(tmpdir(), "crash-look-"));
  cpSync(from, dir, { recursive: true });
  const name =
    file ||
    readdirSync(dir).find(
      (each) => !/-(wal|shm|journal)$/.test(each) && statSync(join(dir, each)).size > 0,
    )!;
  const db = new DatabaseSync(join(dir, name));
  try {
    return Object.values(places)
      .map((sql) => (Number(Object.values(db.prepare(sql).get() as object)[0]) > 0 ? 1 : 0))
      .join("");
  } finally {
    db.close();
  }
};

describe("kills inside one save, and what each place on disk knows", () => {
  it.concurrent.each(Object.keys(cases).filter((name) => drivers[name] !== undefined))(
    "%s",
    async (name) => {
      const one = cases[name]!;
      const driver = await drivers[name]!();
      const base = mkdtempSync(join(tmpdir(), "crash-"));
      const first = await driver.start(base, host);
      // Two lines before it, so that the record candidate's third line, and its snapshot, is this save.
      await first.send("notes-a", { id: "in-one", tag: "save", data: { text: "one" } });
      if (name.startsWith("record"))
        await first.send("notes-a", { id: "in-find", tag: "find", data: { text: "one" } });
      await first.settle();
      await first.kill();
      await pause(50);
      const text = `two${one.big === undefined ? "" : ` ${"x".repeat(one.big)}`}`;
      const kill = async (at: number) => {
        const dir = mkdtempSync(join(tmpdir(), "crash-"));
        cpSync(base, dir, { recursive: true });
        const running = await driver.start(dir, host);
        await pause(100); // What the start itself still writes is not counted.
        running.killAtStorageCall!(at);
        const sent = await within(
          running.send("notes-a", { id: "in-two", tag: "save", data: { text } }),
          3000,
        );
        const whole = sent && (await within(running.settle(), 3000));
        await running.kill().catch(() => undefined);
        await pause(30);
        return { at, knows: look(dir, one), whole };
      };
      const seen = new Map<string, Array<number>>();
      for (let at = 1, whole = 0; at <= 80 && whole < 4; at += 4) {
        for (const each of await Promise.all([0, 1, 2, 3].map((more) => kill(at + more)))) {
          seen.set(each.knows, [...(seen.get(each.knows) ?? []), each.at]);
          whole = each.whole ? whole + 1 : 0;
        }
      }
      if (process.env.OUT)
        appendFileSync(
          process.env.OUT,
          `${name}: ${Object.keys(one.places).join(", ")}\n${[...seen].map(([knows, at]) => `  ${knows} after a kill at call ${at.join(", ")}\n`).join("")}`,
        );
      expect([...seen.keys()].sort()).toEqual(one.seen);
    },
  );
});
