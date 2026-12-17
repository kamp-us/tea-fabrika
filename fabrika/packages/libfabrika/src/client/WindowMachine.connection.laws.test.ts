// P14 slice 2's laws on the window parent (ticket 828): L8 connection, L9 records. The harness is WindowMachine.test-support.ts and its neighbors.
import { applyCell } from "@demlik/tea";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Function from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as fc from "fast-check";

import { ClientRecord } from "../transport/ClientRows.ts";
import { PAGE } from "../transport/Wire.ts";
import {
  choice,
  type Cmd,
  EMPTY,
  type Event,
  fold,
  isWord,
  isWrite,
  linkDial,
  listEdit,
  ListView,
  NAMES,
  opts,
  recordIn,
  type Row,
  socketDial,
  step,
  Tag,
  tileFor,
  walks,
  writes,
} from "./WindowMachine.test-support.ts";
import { type WindowMsg } from "./WindowMachine.ts";
import {
  follow,
  follows,
  holds,
  inboxPage,
  msgKey,
  reachIn,
  tilePage,
} from "./WindowMachineFollow.test-support.ts";

describe("L8: the window parent's connection", () => {
  // P18 slice 2 amended this law's one clause (the plan's mapping row): after a DOWN a tile must read
  // its name again on the same dial, so a second read of a tile's stream on one dial is allowed only
  // in the step of that tile's DOWN, of its wait's answer, or of its full page. It runs on slice 1's
  // walk, which now answers the new calls, and on slice 2's walk, where all three reasons happen.
  it("L8 scenario: going online reads each tile's processes/<name> once on that dial, opens each resolved pid once per dial, and reads a tile's stream again on that dial only after that tile's DOWN, its wait answer or a full page", () => {
    const seen = { online: 0, opened: 0, missing: 0 };
    const again = { DOWN: 0, wait: 0, page: 0 };

    const law = () => {
      const reads = new Map<string, number>(); // `${dial} ${stream}`
      const opens = new Map<string, number>(); // `${dial} ${pid}`
      const asks = new Map<string, number>();

      return (e: Event) => {
        const { prev, m, next, cmds } = e;

        if (prev.link._tag !== "online" && next.link._tag === "online") {
          seen.online++;
          const d = next.link.dial;
          expect(Arr.map(writes(cmds, "read"), (c) => [c.dial, c.call["stream"]]).sort()).toEqual(
            Arr.map(NAMES, (n) => [d, `processes/${n}`]).sort(),
          );
          expect(Arr.every(next.tiles, (t) => t.reach._tag === "resolving")).toBe(true);
        }

        const answer = msgKey(m);
        const page = tilePage(e);
        const downed = inboxPage(e) !== null;

        for (const t of next.tiles) {
          const stream = `processes/${t.name}`;
          const mine = Arr.filter(writes(cmds, "read"), (c) => c.call["stream"] === stream);
          expect(mine.length, `${stream} read twice in one step`).toBeLessThanOrEqual(1);

          for (const c of mine) {
            const key = `${c.dial} ${stream}`;
            reads.set(key, (reads.get(key) ?? 0) + 1);
            const was = reachIn(prev, t.id);

            // The three reasons a tile's stream is read again on the dial it was already read on.
            const reread =
              downed && holds(was)
                ? "DOWN"
                : (answer.tag === "wait_ok" || answer.tag === "wait_err") &&
                    was._tag === "ended" &&
                    was.id === answer.id
                  ? "wait"
                  : page?.tile.id === t.id && page.page.length === PAGE
                    ? "page"
                    : null;

            again[reread ?? "DOWN"] += reads.get(key)! > 1 && reread !== null ? 1 : 0;
            expect(
              reads.get(key) === 1 || reread !== null,
              `${key} read again with no DOWN, wait answer or full page`,
            ).toBe(true);
          }
        }

        for (const r of Arr.map(cmds, recordIn)) {
          if (r?._tag === "view" && r["result"] === "asked") {
            const key = `${linkDial(next)} ${String(r["pid"])}`;
            asks.set(key, (asks.get(key) ?? 0) + 1);
          }
        }

        for (const c of writes(cmds, "open")) {
          seen.opened++;
          const key = `${c.dial} ${String(c.call["pid"])}`;
          opens.set(key, (opens.get(key) ?? 0) + 1);
          expect(opens.get(key)!, `${key} opened past once and its asks`).toBeLessThanOrEqual(
            1 + (asks.get(key) ?? 0),
          );
          expect(c.dial).toBe(socketDial(next));
        }

        if (m._tag === "read_ok" && Arr.isArray(m.value) && m.value.length === 0) {
          const tile = Option.getOrUndefined(
            Arr.findFirst(prev.tiles, (t) => t.reach._tag === "resolving" && t.reach.id === m.id),
          );

          if (tile !== undefined && prev.link._tag === "online" && prev.link.dial === m.dial) {
            seen.missing++;
            expect(
              Option.getOrUndefined(Arr.findFirst(next.tiles, (t) => t.id === tile.id))?.reach._tag,
              "no live pid is missing",
            ).toBe("missing");
          }
        }
      };
    };

    fc.assert(
      fc.property(walks, (list) => {
        fold(list, law());
      }),
      opts,
    );
    fc.assert(
      fc.property(follows, (list) => {
        follow(list, law());
      }),
      opts,
    );
    expect(seen.online).toBeGreaterThan(0);
    expect(seen.opened).toBeGreaterThan(0);
    expect(seen.missing).toBeGreaterThan(0);
    expect(
      Arr.every(Rec.values(again), (n) => n > 0),
      `tiles read their name again for each of its three reasons: ${JSON.stringify(again)}`,
    ).toBe(true);
  });

  it("L8 scenario: leaving a dial drops its flights and every tile's reach, and keeps every letter", () => {
    let left = 0;
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ prev, next }) => {
          const open = socketDial(next);
          expect(
            Arr.every(next.flight, (f) => f.dial === open),
            "a flight outlived its dial",
          ).toBe(true);

          if (socketDial(prev) !== null && socketDial(prev) !== open) {
            left++;
            expect(next.flight).toEqual([]);
            expect(next.sent).toEqual([]);
            expect(Arr.every(next.tiles, (t) => t.reach._tag === "unresolved")).toBe(true);
            expect(next.client.pending, "a dial's end dropped a letter").toEqual(
              prev.client.pending,
            );
          }
        });
      }),
      opts,
    );
    expect(left).toBeGreaterThan(0);
  });

  it("L8 scenario: Ask again dials past every old dial and asks the key store to replace only the removed key", () => {
    let asked = 0;
    fc.assert(
      fc.property(walks, (list) => {
        let highest = 1;
        fold(list, ({ prev, m, next, cmds }) => {
          const asking = prev.link._tag === "removed" && m._tag === "ask_again" ? prev.link : null;
          asked += asking === null ? 0 : 1;
          expect(
            asking === null
              ? null
              : [
                  next.link._tag,
                  (linkDial(next) ?? 0) > highest,
                  Arr.filter(cmds, (c) => c._tag === "key"),
                ],
          ).toEqual(
            asking === null
              ? null
              : ["dialing", true, [{ ...Tag.cases.key.make({}), rejected: asking.fingerprint }]],
          );

          highest = Math.max(highest, linkDial(next) ?? 0);
        });
      }),
      opts,
    );
    expect(asked).toBeGreaterThan(0);
  });

  it("L8 scenario: persistence is asked once, at the first online after a fresh grant", () => {
    let grants = 0;
    fc.assert(
      fc.property(walks, (list) => {
        let due = false;
        fold(list, ({ prev, m, next, cmds }) => {
          const persists = Arr.filter(cmds, (c) => c._tag === "persist").length;

          const granted =
            m._tag === "granted" && prev.link._tag === "waiting_grant" && prev.link.dial === m.dial;
          grants += granted ? 1 : 0;
          due = due || granted;
          const first = prev.link._tag !== "online" && next.link._tag === "online" && due;
          expect(persists, `${m._tag} asked persistence`).toBe(first ? 1 : 0);
          expect(granted || first ? next.persist : null).toBe(
            granted ? "due" : first ? "asked" : null,
          );
          due = due && !first;
        });
      }),
      opts,
    );
    expect(grants).toBeGreaterThan(0);
  });

  it("L8 scenario: a write settles at hand-off: write_ok changes nothing, write_err frees its flight, and no step waits on an answer", () => {
    const seen = { ok: 0, err: 0 };
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ prev, m, next }) => {
          seen.ok += m._tag === "write_ok" ? 1 : 0;
          seen.err += m._tag === "write_err" ? 1 : 0;
          expect(
            m._tag === "write_ok" ? next : null,
            "a handed-over write moved the window",
          ).toEqual(m._tag === "write_ok" ? prev : null);
          const lost = m._tag === "write_err" ? m.cmd : null;
          expect(
            lost !== null && Arr.some(next.flight, (f) => f.id === lost.id && f.dial === lost.dial),
          ).toBe(false);
        });
      }),
      opts,
    );
    expect(seen.ok).toBeGreaterThan(0);
    expect(seen.err).toBeGreaterThan(0);
  });

  it("L8 scenario: an answer that matches no flight's id and dial does nothing", () => {
    let stale = 0;
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ prev, m, next, cmds }) => {
          if (
            !["read_ok", "read_err", "open_ok", "open_err", "send_ok", "send_err"].includes(m._tag)
          ) {
            return;
          }

          // SAFETY: the guard above lets through only read, open and send answers, and each of those
          // cases carries its write's `id` and `dial` (OnWrite in WindowMachine.ts).
          const on = m as { readonly id: number; readonly dial: number };

          if (Arr.some(prev.flight, (f) => f.id === on.id && f.dial === on.dial)) {
            return;
          }

          stale++;
          expect(next, `${m._tag} ${on.id}@${on.dial} moved the window`).toEqual(prev);
          expect(cmds).toEqual([]);
        });
      }),
      opts,
    );
    expect(stale).toBeGreaterThan(0);
  });

  it("L8 scenario: invalid recovery-open answers keep the last checked view and ask once until a valid whole arrives", () => {
    let recovered = 0;
    fc.assert(
      fc.property(walks, fc.array(choice, { minLength: 2, maxLength: 8 }), (list, failures) => {
        let checked = false;
        fold(list, ({ next }) => {
          const tile = Option.getOrUndefined(
            Arr.findFirst(next.tiles, (t) => t.reach._tag === "open"),
          );

          if (checked || next.link._tag !== "online" || tile?.reach._tag !== "open") {
            return;
          }

          checked = true;
          recovered++;
          const pid = tile.reach.pid;
          const dial = next.link.dial;
          let state = next;
          let shown = state.client.views[pid]!;

          // A checked whole ends an episode. The next bad view may ask once again.
          for (let episode = 0; episode < 2; episode++) {
            let opens = 0;

            for (const c of failures) {
              const flight = Option.getOrUndefined(
                Arr.findFirst(state.flight, (f) => f.call._tag === "open" && f.call.pid === pid),
              );

              const index = c.aux % 3;

              const view = (
                [
                  { items: null, left: 0 },
                  // SAFETY: the window decodes every view it keeps with `decode`,
                  // which is ListView's decoder here (`machine` above).
                  { ...(shown.view as ListView), left: c.word },
                  { items: [{ name: c.word, state: "invalid" }], left: 1 },
                ] satisfies readonly [Schema.Json, Schema.Json, Schema.Json]
              )[
                Match.value(index).pipe(
                  Match.when(0, (): 0 => 0),
                  Match.when(1, (): 1 => 1),
                  Match.orElse((): 2 => 2),
                )
              ];

              const value = { rev: shown.rev + 1, view };

              const m: WindowMsg =
                flight === undefined
                  ? { ...Tag.cases.view.make({}), pid, note: { type: "whole", ...value } }
                  : {
                      ...Tag.cases.open_ok.make({}),
                      id: flight.id,
                      dial: flight.dial,
                      value,
                      ms: c.ms,
                    };

              const [after, cmds] = step(state, m);
              opens += Arr.filter(writes(cmds, "open"), (c) => c.call["pid"] === pid).length;
              expect(
                after.client.views[pid],
                "an invalid recovery changed the checked view",
              ).toEqual(shown);
              expect(opens, "bad recovery answers must not start replacement opens").toBe(1);
              state = after;
            }

            // SAFETY: the window decodes every view it keeps with `decode`,
            // which is ListView's decoder here (`machine` above).
            const value = {
              rev: shown.rev + 1,
              view: listEdit(shown.view as ListView, episode, "recovered"),
            };
            const [after] = step(state, {
              ...Tag.cases.view.make({}),
              pid,
              note: { type: "whole", ...value },
            });
            expect(after.client.views[pid]).toEqual(value);
            expect(after.link).toEqual(next.link);
            expect(
              Arr.filter(
                after.flight,
                (f) => f.dial === dial && f.call._tag === "open" && f.call.pid === pid,
              ),
            ).toEqual([]);
            state = after;
            shown = state.client.views[pid]!;
          }
        });
      }),
      opts,
    );
    expect(
      recovered,
      "the walks reached checked views before the recovery failures",
    ).toBeGreaterThan(0);
  });

  it("L8 scenario: A14: a notice that installs a pid's view ends that pid's open, so its late answer is stale", () => {
    let raced = 0;
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ prev, m, next }) => {
          if (m._tag !== "view" || next.client.views[m.pid] === prev.client.views[m.pid]) {
            return;
          }

          const opening = Arr.filter(
            prev.flight,
            (f) => f.call._tag === "open" && f.call.pid === m.pid,
          );
          raced += opening.length;
          expect(
            Arr.filter(next.flight, (f) => f.call._tag === "open" && f.call.pid === m.pid),
          ).toEqual([]);

          for (const f of opening) {
            const late = step(next, {
              ...Tag.cases.open_ok.make({}),
              id: f.id,
              dial: f.dial,
              value: { rev: 0, view: EMPTY },
              ms: 1,
            });

            expect(late[0], "a late open rolled the view back").toEqual(next);
          }
        });
      }),
      opts,
    );
    expect(raced).toBeGreaterThan(0);
  });

  it("L8 scenario: a press on a tile that is not open makes no letter; an open tile's press keeps its pid", () => {
    const seen = { open: 0, closed: 0 };
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ prev, m, next, cmds }) => {
          if (m._tag !== "press") {
            return;
          }

          const reach = Option.getOrUndefined(
            Arr.findFirst(prev.tiles, (t) => t.id === m.tile),
          )?.reach;

          const open = reach?._tag === "open" ? reach : null;
          seen[open === null ? "closed" : "open"]++;
          expect(open === null ? {} : next.client.pending.at(-1)).toMatchObject(
            open === null ? {} : { _tag: "dating", pid: open.pid, n: prev.client.written },
          );
          expect(Arr.filter(cmds, (c) => c._tag === "now")).toEqual(
            open === null ? [] : [{ ...Tag.cases.now.make({}), n: prev.client.written }],
          );
          expect(open === null ? next.client : null, "a closed tile's press made a letter").toEqual(
            open === null ? prev.client : null,
          );
        });
      }),
      opts,
    );
    expect(seen.open).toBeGreaterThan(0);
    expect(seen.closed).toBeGreaterThan(0);
  });

  it("L8 scenario: a tile's own Msg steps only that tile's machine, and its press Cmd becomes exactly one Client press for that tile's pid", () => {
    const seen = { stepped: 0, pressed: 0, closed: 0 };
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ prev, m, next, cmds }) => {
          if (m._tag !== "tile") {
            return;
          }

          const before = Option.getOrThrow(Arr.findFirst(prev.tiles, (t) => t.id === m.id));
          const tileMachine = tileFor(before.name)!;

          // SAFETY: a tile Msg is stepped only by its own tile's machine, so `before.own` is that machine's
          // model and `m.msg` its Msg; a tile machine's step answers its model and a list of Cmds. The tiles' machines differ, so the step
          // reads only the update table: tea 0.40.0's CellTable would tie the machine's `identity` to one Msg type, and no tile keys one.
          const [own, out] = applyCell(
            { update: tileMachine.update },
            before.own as never,
            m.msg as never,
          ) as readonly [unknown, ReadonlyArray<Cmd>];

          seen.stepped++;
          const blockedPress =
            before.reach._tag !== "open" && Arr.some(out, (c) => c._tag === "press");
          expect(
            Option.getOrThrow(Arr.findFirst(next.tiles, (t) => t.id === m.id)).own,
            "a blocked submit keeps the draft until it can send",
          ).toEqual(blockedPress ? before.own : own);
          expect(
            Arr.map(
              Arr.filter(next.tiles, (t) => t.id !== m.id),
              (t) => t.own,
            ),
            "another tile's Model moved",
          ).toEqual(
            Arr.map(
              Arr.filter(prev.tiles, (t) => t.id !== m.id),
              (t) => t.own,
            ),
          );
          expect(
            Arr.filter(cmds, (c) => c._tag === "press"),
            "a tile machine's press left the parent as a Cmd",
          ).toEqual([]);

          const pressed = Arr.filter(out, (c) => c._tag === "press");
          const open = before.reach._tag === "open" ? before.reach : null;
          const letters = Arr.filter(next.client.pending, (p) => p.n >= prev.client.written);

          if (pressed.length === 0 || open === null) {
            seen.closed += pressed.length > 0 ? 1 : 0;
            expect(next.client, "no press, or a tile that is not open, made a letter").toEqual(
              prev.client,
            );

            return;
          }

          seen.pressed++;
          expect(letters).toEqual([
            {
              _tag: "dating",
              n: prev.client.written,
              pid: open.pid,
              m: pressed[0]!["m"],
              seen: prev.client.seen,
              viewRev: prev.client.views[open.pid]?.rev ?? 0,
            },
          ]);
          expect(Arr.filter(cmds, (c) => c._tag === "now")).toEqual([
            { ...Tag.cases.now.make({}), n: prev.client.written },
          ]);
        });
      }),
      opts,
    );
    expect(seen.stepped).toBeGreaterThan(0);
    expect(seen.pressed).toBeGreaterThan(0);
    expect(seen.closed, "some tile presses came while the tile was not open").toBeGreaterThan(0);
  });

  it("L8 scenario: a tile's refusal is set only by a refused reply to its own letter, and cleared by its next press", () => {
    const seen = { set: 0, cleared: 0, others: 0 };
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ prev, m, next, world }) => {
          const answer = m;

          const flight =
            "id" in answer && Predicate.isNumber(answer.id) && "dial" in answer
              ? Option.getOrUndefined(
                  Arr.findFirst(prev.flight, (f) => f.id === answer.id && f.dial === answer.dial),
                )
              : undefined;

          const call = flight?.call;

          const refusedLetter =
            m._tag === "send_ok" && call?._tag === "send" && m.value._tag === "refused"
              ? Option.getOrUndefined(
                  Arr.findFirst(
                    prev.client.pending,
                    (p) => p._tag === "ready" && p.letter === call["letter"],
                  ),
                )
              : undefined;

          const owner = refusedLetter === undefined ? undefined : world.from.get(refusedLetter.n);
          const made = Arr.filter(next.client.pending, (p) => p.n >= prev.client.written);

          const aimed = Match.value(m).pipe(
            Match.discriminator("_tag")("press", (press) => press.tile),
            Match.discriminator("_tag")("tile", (tile) => tile.id),
            Match.orElse(() => null),
          );

          for (const t of next.tiles) {
            const was = Option.getOrThrow(Arr.findFirst(prev.tiles, (x) => x.id === t.id)).refusal;
            const pressedHere = Arr.some(made, (p) => world.from.get(p.n) === t.id);

            const own = refusedLetter !== undefined && owner === t.id;
            seen.set += own ? 1 : 0;
            seen.others += !own && refusedLetter !== undefined ? 1 : 0;
            seen.cleared += !own && pressedHere && was !== null ? 1 : 0;

            const [allowed, label]: readonly [ReadonlyArray<unknown>, string] = own
              ? [
                  [
                    {
                      m: refusedLetter.m,
                      // SAFETY: `refusedLetter` is set only when `m` is a `send_ok` whose
                      // value is `refused`, and a refused Sent carries its reason.
                      reason: (m as { readonly value: { readonly reason: string } }).value.reason,
                    },
                  ],
                  `${t.id}'s own refused letter`,
                ]
              : pressedHere
                ? [[null], `${t.id}'s next press clears its refusal`]
                : aimed === t.id && made.length === 0
                  ? // A press that made no letter (the tile is not open) may clear the words or keep them.
                    [[was, null], `${t.id} after a press that sent nothing`]
                  : [[was], `${t.id} after ${m._tag}`];

            expect(allowed, label).toContainEqual(t.refusal);
          }
        });
      }),
      opts,
    );
    expect(seen.set).toBeGreaterThan(0);
    expect(seen.cleared, "a refusal was cleared by its tile's next press").toBeGreaterThan(0);
    expect(seen.others, "a refusal for one tile left the other tiles alone").toBeGreaterThan(0);
  });

  it("L8 scenario: the tile's own Model never leaves the tab: no record holds a draft, and no write holds one never submitted", () => {
    let typed = 0;
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ cmds, world }) => {
          typed = Math.max(typed, world.typed.size);

          for (const c of cmds) {
            const text = JSON.stringify(c);
            const drafts = Arr.filter(
              [...world.typed],
              (d) => d !== "" && Function.pipe(text, Str.includes(d)),
            );

            const recorded = c._tag === "record" ? drafts : [];
            const unsent = isWrite(c) ? Arr.filter(drafts, (d) => !world.submitted.has(d)) : [];
            expect(recorded, "a record copied typed text").toEqual([]);
            expect(unsent, "a write carried a draft nobody submitted").toEqual([]);
          }
        });
      }),
      opts,
    );
    expect(typed).toBeGreaterThan(0);
  });
});

describe("L9: the records the window emits", () => {
  it("L9 scenario: a failed record attempts one failure row and keeps the window working without retrying a failed failure row", () => {
    let failed = 0;
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ prev, m, next, cmds }) => {
          if (m._tag !== "record_err") {
            return;
          }

          failed++;
          expect(next, "a store failure changed the window").toEqual(prev);
          expect(cmds).toEqual(
            m.cmd.record._tag === "failure"
              ? []
              : [
                  {
                    ...Tag.cases.record.make({}),
                    record: { _tag: "failure", op: "record", error: "other" },
                  },
                ],
          );
        });
      }),
      opts,
    );
    expect(failed, "the walks failed record writes").toBeGreaterThan(0);
  });

  it("L9 scenario: each record Cmd carries one checked ClientRecord and nothing else", () => {
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ cmds }) => {
          for (const c of Arr.filter(cmds, (c) => c._tag === "record")) {
            expect(Rec.keys(c).sort()).toEqual(["_tag", "record"]);
            expect(Schema.is(ClientRecord)(c["record"]), JSON.stringify(c)).toBe(true);
          }
        });
      }),
      opts,
    );
  });

  it("L9 scenario: one key row per key read, one connect row per link outcome with its ms, one persist row per answer", () => {
    const seen = { key: 0, connect: 0, persist: 0 };
    fc.assert(
      fc.property(walks, (list) => {
        fold(list, ({ prev, m, next, cmds }) => {
          const rows = Arr.filter(Arr.map(cmds, recordIn), (r): r is Row => r !== null);
          const keys = Arr.filter(rows, (r) => r._tag === "key");
          const connects = Arr.filter(rows, (r) => r._tag === "connect");

          const persists = Arr.filter(
            rows,
            (r) => r._tag === "persist" || (r._tag === "failure" && r["op"] === "persist"),
          );

          seen.key += m._tag === "key_ok" ? 1 : 0;
          expect(keys).toEqual(m._tag === "key_ok" ? [{ _tag: "key", result: m.value.found }] : []);

          const outcome =
            prev.link._tag !== "online" && next.link._tag === "online"
              ? "online"
              : prev.link._tag !== "waiting_grant" && next.link._tag === "waiting_grant"
                ? "waiting"
                : prev.link._tag !== "removed" && next.link._tag === "removed"
                  ? "removed"
                  : prev.link._tag !== "retrying" && next.link._tag === "retrying"
                    ? m._tag === "closed"
                      ? "closed"
                      : "stalled"
                    : null;

          const connected =
            outcome !== null && "ms" in m && "dial" in m ? { dial: m.dial, ms: m.ms } : null;
          seen.connect += connected === null ? 0 : 1;
          expect(connects, `${m._tag}'s connect rows`).toEqual(
            connected === null
              ? []
              : [
                  {
                    _tag: "connect",
                    dial: connected.dial,
                    result: outcome,
                    ms: connected.ms,
                    // P18 L11: a closed dial's row also keeps the close code it saw.
                    ...(m._tag === "closed" ? { code: m.code } : {}),
                  },
                ],
          );
          const answered = m._tag === "persist_ok" || m._tag === "persist_err";
          seen.persist += answered ? 1 : 0;
          expect(persists).toHaveLength(answered ? 1 : 0);
        });
      }),
      opts,
    );
    expect(seen.key).toBeGreaterThan(0);
    expect(seen.connect).toBeGreaterThan(0);
    expect(seen.persist).toBeGreaterThan(0);
  });

  it("L9 scenario: a press row comes before its letter's first write, and one reply row at settlement counts every send", () => {
    const seen = { press: 0, reply: 0, resent: 0, free: 0 };
    fc.assert(
      fc.property(walks, (list) => {
        const pressed = new Set<string>();
        const sends = new Map<string, number>();
        fold(list, ({ prev, m, cmds }) => {
          // A press row comes before any send of its letter, in this step's Cmds or an earlier step's.
          const pressRows = Arr.flatMap(cmds, (c) => {
            const r = recordIn(c);

            return r?._tag === "press" ? [String(r["letter"])] : [];
          });

          seen.press += pressRows.length;
          expect(
            Arr.filter(pressRows, (l) => sends.has(l)),
            "a press row came after its letter's send",
          ).toEqual([]);

          const sent = Arr.flatMap(cmds, (c, i) =>
            isWrite(c) && c.call._tag === "send"
              ? [{ letter: String(c.call["letter"]), at: i }]
              : [],
          );

          expect(
            Arr.filter(
              sent,
              (s) =>
                !pressed.has(s.letter) &&
                !Arr.some(cmds.slice(0, s.at), (p) => recordIn(p)?.["letter"] === s.letter),
            ),
            "a letter went before its press row",
          ).toEqual([]);

          for (const l of pressRows) {
            pressed.add(l);
          }

          for (const s of sent) {
            sends.set(s.letter, (sends.get(s.letter) ?? 0) + 1);
          }

          const replies = Arr.filter(Arr.map(cmds, recordIn), (r) => r?._tag === "reply");

          if (m._tag === "send_ok") {
            const f = Option.getOrUndefined(
              Arr.findFirst(prev.flight, (x) => x.id === m.id && x.dial === m.dial),
            );

            if (f !== undefined && f.call._tag === "send") {
              seen.reply++;
              const letter = String(f.call.letter);
              seen.resent += (sends.get(letter) ?? 0) > 1 ? 1 : 0;

              const reason =
                m.value._tag === "refused"
                  ? { reason: isWord(m.value.reason) ? m.value.reason : "other" }
                  : {};

              seen.free += m.value._tag === "refused" && !isWord(m.value.reason) ? 1 : 0;
              expect(replies).toEqual([
                {
                  _tag: "reply",
                  letter,
                  result: m.value._tag,
                  attempts: sends.get(letter) ?? 0,
                  ms: m.ms,
                  ...reason,
                },
              ]);

              return;
            }
          }

          expect(replies, `${m._tag} wrote a reply row`).toEqual([]);
        });
      }),
      opts,
    );
    expect(seen.press).toBeGreaterThan(0);
    expect(seen.reply).toBeGreaterThan(0);
    expect(seen.resent, "some letters went more than once").toBeGreaterThan(0);
    expect(seen.free, "some refusals had free-text reasons").toBeGreaterThan(0);
  });

  it("L9 scenario: a whole row per whole installed, an asked row per ask, and one patch row per ended run with its count", () => {
    const seen = { whole: 0, asked: 0, run: 0 };
    fc.assert(
      fc.property(walks, (list) => {
        const run = new Map<string, number>(); // installed patches per pid since the last view row
        fold(list, ({ prev, m, next, cmds }) => {
          const rows = Arr.filter(Arr.map(cmds, recordIn), (r): r is Row => r?._tag === "view");

          const ended = new Map(
            Arr.map(
              Arr.filter(rows, (r) => r["result"] === "patch"),
              (r) => [String(r["pid"]), r["patches"]],
            ),
          );

          for (const [pid, count] of ended) {
            seen.run++;
            expect(count, `${pid}'s run`).toBe(run.get(pid));
            run.delete(pid);
          }

          for (const r of Arr.filter(rows, (r) => r["result"] !== "patch")) {
            seen[r["result"] === "whole" ? "whole" : "asked"]++;
            expect(
              run.get(String(r["pid"])) ?? 0,
              "a run did not end before its pid's next view row",
            ).toBe(0);
          }

          const changed = Arr.filter(
            Rec.keys(next.client.views),
            (pid) => next.client.views[pid] !== prev.client.views[pid],
          );

          for (const pid of changed) {
            const whole =
              // SAFETY: `m._tag === "view"` here, and a view Msg's note is an object
              // from the door's view notice; only its `type` is read.
              m._tag === "open_ok" ||
              (m._tag === "view" && (m.note as { type?: unknown }).type === "whole");

            expect(
              Arr.filter(rows, (r) => r["pid"] === pid && r["result"] === "whole"),
            ).toHaveLength(whole ? 1 : 0);

            if (!whole) {
              run.set(pid, (run.get(pid) ?? 0) + 1);
            }
          }

          if (prev.link._tag === "online" && next.link._tag !== "online") {
            expect(
              Arr.filter([...run.entries()], ([, n]) => n > 0),
              "leaving online ends every run",
            ).toEqual([]);
          }
        });
      }),
      opts,
    );
    expect(seen.whole).toBeGreaterThan(0);
    expect(seen.asked).toBeGreaterThan(0);
    expect(seen.run).toBeGreaterThan(0);
  });
});
