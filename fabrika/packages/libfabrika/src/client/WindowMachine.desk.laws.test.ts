// Desk S2a, R, S3, S9 and S4, fabrika/: a window with a desk. The harness is WindowMachine.test-support.ts and its neighbors.
import { arbMsgSequence } from "@demlik/tea/pbt";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Function from "effect/Function";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as fc from "fast-check";

import * as Layout from "../tezgah/Layout.ts";
import { type TezgahView, type Tile, type TileId, Workspace } from "../tezgah/Workspace.ts";
import { ClientRecord } from "../transport/ClientRows.ts";
import { linkTimer } from "../transport/Link.ts";
import { type TezgahClient } from "./Tezgah.ts";
import { isWrite, loose, recordIn, SEED, TAB, Tag, writes } from "./WindowMachine.test-support.ts";
import { type WindowModel, type WindowMsg } from "./WindowMachine.ts";
import {
  DESK_PERSON,
  type DeskEvent,
  deskFold,
  DeskPick,
  deskStep,
  deskTiles,
  deskWindow,
  DID_KEYS,
  drawnHere,
  fieldIn,
  focusDesk,
  focusMoves,
  focusWindow,
  type FocusWorld,
  FoldCuts,
  type Folded,
  FOLDED,
  foldWalk,
  GIVEN,
  goOnline,
  inboxParked,
  keysIn,
  msgCase,
  reads,
  stripsNow,
  TEZGAH_PID,
} from "./WindowMachineDesk.test-support.ts";

describe("Desk S2a L10: a window with a desk takes its tiles from tezgah", () => {
  it("L10: a window started with the tezgah option takes its tiles only from tezgah's view: a view change adds and removes tiles and opens each new one's process view, after a redial too", () => {
    let online = 0;
    let redials = 0;
    fc.assert(
      fc.property(
        arbMsgSequence(DeskPick, { minLength: 10, maxLength: 120, size: "max" }),
        (picks) => {
          deskFold(picks, deskWindow, true, ({ prev, m, next, cmds, w }) => {
            online +=
              m._tag === "frame" && next.link._tag === "online" && prev.link._tag !== "online"
                ? 1
                : 0;
            redials +=
              m._tag === "frame" &&
              next.link._tag === "online" &&
              prev.link._tag !== "online" &&
              next.link.dial > 1
                ? 1
                : 0;
            const want = w.shown ?? [];
            const got = Arr.map(next.tiles, (t) => ({ id: t.id, name: t.name }));
            expect(
              [...got].sort((a, b) => (a.id < b.id ? -1 : 1)),
              `L10: after ${m._tag} the window's tiles are workspace 1's in tezgah's latest view`,
            ).toEqual([...want].sort((a, b) => (a.id < b.id ? -1 : 1)));

            for (const name of Arr.map(GIVEN, (t) => t.name)) {
              expect(
                reads(cmds),
                `L10: a desk window never reads the given tile ${name}`,
              ).not.toContain(`processes/${name}`);
            }

            if (next.link._tag === "online" && prev.link._tag !== "online") {
              expect(
                Arr.filter(reads(cmds), (r) =>
                  Function.pipe(r, Str.startsWith("processes/tezgah:")),
                ),
                "L10: going online, the first time or after a redial, reads the admitted person's tezgah once",
              ).toHaveLength(1);
            }

            if (next.link._tag === "online") {
              for (const t of Arr.filter(
                next.tiles,
                (t) => !Arr.some(prev.tiles, (p) => p.id === t.id),
              )) {
                expect(
                  reads(cmds),
                  `L10: a new tile ${t.id} reads processes/${t.name} in the same step`,
                ).toContain(`processes/${t.name}`);
              }
            }

            if (m._tag === "read_ok" && m.value.length > 0) {
              const name = String(loose(loose(m.value[0]).body).name);

              if (Arr.some(next.tiles, (t) => t.name === name)) {
                expect(
                  Arr.map(writes(cmds, "open"), (c) => c.call["pid"]),
                  `L10: ${name}'s read opens its process view`,
                ).toContain(`process_of_${name}`);
              }
            }
          });
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
    expect(online, "L10: the walks go online").toBeGreaterThan(0);
    expect(
      redials,
      "L10: the walks drop the link and go online again on a later dial",
    ).toBeGreaterThan(0);
  });

  it("L10: with no tezgah option the given tiles stay, and the window never reads a tezgah stream", () => {
    let opened = 0;
    fc.assert(
      fc.property(
        arbMsgSequence(DeskPick, { minLength: 10, maxLength: 120, size: "max" }),
        (picks) => {
          deskFold(picks, deskWindow, false, ({ prev, next, cmds }) => {
            opened += Arr.filter(
              next.tiles,
              (t, i) => t.reach._tag === "open" && prev.tiles[i]?.reach._tag !== "open",
            ).length;
            expect(
              Arr.map(next.tiles, (t) => [t.id, t.name]),
              "L10: the given tiles stay",
            ).toEqual(Arr.map(GIVEN, (t) => [t.id, t.name]));
            expect(
              Arr.filter(reads(cmds), (r) => Function.pipe(r, Str.startsWith("processes/tezgah:"))),
              "L10: no desk, no tezgah read",
            ).toEqual([]);
          });
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
    expect(opened, "L10: the walks go online and open the given tiles").toBeGreaterThan(0);
  });
});

// Desk round R, fabrika/: plan amendment 11, point 2. The boot starts only the founder's tezgah, so a
// window whose person has none finds no process at `processes/tezgah:<person>`. The walk is L10's,
// started with no tezgah for the window's person; one of its moves has the brain start it later.
describe("Desk R: a window whose person has no tezgah says so, and follows tezgah once it exists", () => {
  it("R2: a read that finds no tezgah takes the window's tezgah link to missing, with no tile and nothing opened; each redial reads processes/tezgah:<person> again, and once tezgah exists the window opens it and takes its tiles", () => {
    const stream = `processes/tezgah:${Function.pipe(DESK_PERSON, Str.slice("person_".length))}`;
    const seen = { missing: 0, redialed: 0, followed: 0 };
    fc.assert(
      fc.property(
        arbMsgSequence(DeskPick, { minLength: 10, maxLength: 120, size: "max" }),
        (picks) => {
          let wasMissing = false;
          let counted = false;
          deskFold(
            picks,
            deskWindow,
            true,
            ({ prev, m, next, cmds, w }) => {
              const reach = next.tezgah?.reach._tag;

              const tezgahRead = (x: WindowModel) =>
                Arr.some(x.flight, (f) => f.call._tag === "read" && f.call.stream === stream);

              const emptied =
                m._tag === "read_ok" &&
                m.value.length === 0 &&
                tezgahRead(prev) &&
                !tezgahRead(next);
              const opened = Arr.map(writes(cmds, "open"), (c) => c.call["pid"]);
              seen.missing += emptied ? 1 : 0;
              wasMissing ||= emptied;
              expect(
                emptied ? reach : "missing",
                "R2: a read that finds no tezgah takes the link to missing",
              ).toBe("missing");
              expect(emptied ? opened : [], "R2: no tezgah, nothing opened").toEqual([]);
              expect(
                reach === "missing" ? next.tiles : [],
                "R2: a window with no tezgah shows no tile",
              ).toEqual([]);
              expect(
                reach === "missing" && opened.includes(TEZGAH_PID),
                "R2: a missing tezgah is never opened",
              ).toBe(false);

              const online = next.link._tag === "online" && prev.link._tag !== "online";
              seen.redialed += online && wasMissing ? 1 : 0;
              expect(
                online
                  ? Arr.filter(reads(cmds), (r) =>
                      Function.pipe(r, Str.startsWith("processes/tezgah:")),
                    )
                  : [stream],
                "R2: each time the window goes online it reads its own person's tezgah once",
              ).toEqual([stream]);

              const follows = wasMissing && w.up && reach === "open" && !counted;
              counted ||= follows;
              seen.followed += follows ? 1 : 0;
              const want = Arr.map(deskTiles(w.desk), (t) => t.name).sort();
              expect(
                follows ? Arr.map([...next.tiles], (t) => t.name).sort() : want,
                "R2: once tezgah exists, the window takes workspace 1's tiles from its view",
              ).toEqual(want);
            },
            false,
          );
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
    expect(seen.missing, "R2: the walks reach a window with no tezgah").toBeGreaterThan(0);
    expect(seen.redialed, "R2: the walks redial after finding no tezgah").toBeGreaterThan(0);
    expect(seen.followed, "R2: the walks follow tezgah once it exists").toBeGreaterThan(0);
  });
});

describe("Desk S3: the window's focus moves, walked through the link's life", () => {
  it("L26 (the window's half): each focus key and click is drawn on its step, resolved on the window's drawn layout, offline too; each move reaches tezgah as one letter once the link is back, and the window ends on tezgah's focus", () => {
    const seen = { offline: 0, redial: 0, moves: 0 };
    fc.assert(
      fc.property(
        fc.array(fc.record({ at: fc.nat(), down: fc.boolean() }), { minLength: 1, maxLength: 5 }),
        fc.nat(),
        arbMsgSequence(DeskPick, { minLength: 10, maxLength: 120, size: "max" }),
        (cuts, focus, picks) => {
          const view = focusDesk(cuts, focus);
          // SAFETY: this is the window's WindowCtx (no tiles, its tab, tezgah's
          // workspace 1), a type WindowMachine.ts does not export.
          const [s0, cmds0] = focusWindow.init(null, {
            tiles: [],
            tab: TAB,
            tezgah: { workspace: 1 },
          } as never);

          const w: FocusWorld = {
            s: s0,
            waiting: [...cmds0],
            desk: { rev: 1, spaces: new Map(), shows: new Map(), next: 1 },
            shown: null,
            subscribed: false,
            up: true,
            view,
            pos: 1,
            notices: [],
            moves: [],
            took: [],
            letters: 0,
          };

          /** tezgah takes a letter as the socket hands it over, in order: a move to a tile on its
           *  workspace focuses it, and its view goes to the window while it is subscribed. */
          const take = (letter: string, m: unknown) => {
            // SAFETY: `m` is the Msg of a letter sent to tezgah; only its
            // `to` is read, and it is checked below before use.
            const did = m as { readonly to?: string };
            const space = w.view.workspaces[0]!;

            if (
              w.took.includes(letter) ||
              did.to === undefined ||
              // SAFETY: `includes` only looks the value up: a string that is not a tile of the layout is not found.
              !Layout.order(space.layout).includes(did.to as TileId)
            ) {
              return;
            }

            w.took.push(letter);
            w.pos++;
            // SAFETY: the check above found `did.to` in the layout's tile order, so it is one of its TileIds.
            const to = did.to as TileId;
            w.view = {
              ...w.view,
              workspaces: [
                { ...space, focus: to, recent: [to, ...Arr.filter(space.recent, (t) => t !== to)] },
              ],
            };

            if (w.subscribed) {
              w.notices.push({ rev: w.pos, view: w.view });
            }
          };

          /** The tile each letter to tezgah named, by letter. */
          const named = new Map<string, unknown>();

          const each = ({ m, next, cmds }: DeskEvent) => {
            for (const c of Arr.filter(cmds, isWrite)) {
              if (c.call._tag === "send" && c.call["pid"] === TEZGAH_PID) {
                const letter = String(c.call["letter"]);
                take(letter, c.call["m"]);
                named.set(letter, loose(c.call["m"]).to);
                const move = Option.getOrUndefined(
                  Arr.findFirst(w.moves, (x) => x.letter === null),
                );

                if (move !== undefined && !Arr.some(w.moves, (x) => x.letter === letter)) {
                  move.letter = letter;
                }
              }
            }

            seen.offline +=
              (m._tag === "key" || m._tag === "focus") && next.link._tag !== "online" ? 1 : 0;
          };

          goOnline(w, focusWindow, each);
          const dialed = new Set([1]);

          const pump = (c: DeskPick) => {
            if (w.s.link._tag === "dialing" && !dialed.has(w.s.link.dial)) {
              dialed.add(w.s.link.dial);
              seen.redial++;
              goOnline(w, focusWindow, each, w.s.link.dial);

              return;
            }

            const options = focusMoves(w, c, each);
            options[c.move % options.length]!();
          };

          for (const c of picks) {
            const before = w.moves.length;
            pump(c);

            // A key or a click that made a move draws it at once.
            if (w.moves.length > before) {
              expect(drawnHere(w.s)?.focus, "L26: the window draws the move it made").toBe(
                w.moves.at(-1)!.to,
              );
            }
          }

          // Settle: back online, every call and Cmd answered, every view delivered. The inbox's own
          // parked `ledger.wait` is no call left to answer: the door holds it until its stream grows.
          // Any other wait is: no tile in this world ends, so a tile that waits where it should read
          // leaves the world unsettled.
          for (let guard = 0; guard < 3_000; guard++) {
            const s = w.s;
            const unanswered = Arr.filter(s.flight, (f) => !inboxParked(s, f));
            const answerable = Arr.filter(unanswered, (f) => f.call._tag !== "wait");

            if (s.link._tag === "dialing" && !dialed.has(s.link.dial)) {
              dialed.add(s.link.dial);
              goOnline(w, focusWindow, each, s.link.dial);
              continue;
            }

            const options = focusMoves(
              w,
              { ...Tag.cases.pick.make({}), move: 0, pick: 0, ms: 1 },
              each,
            );

            const quiet =
              s.link._tag === "online" &&
              unanswered.length === 0 &&
              w.notices.length === 0 &&
              !Arr.some(w.waiting, (x) =>
                ["now", "record", "persist", "write", "ping"].includes(x._tag),
              ) &&
              Arr.every(w.moves, (x) => x.letter !== null && w.took.includes(x.letter));

            // The first options are the answers; a timer when retrying; never a socket drop or a key.
            const answers =
              answerable.length +
              Arr.filter(w.waiting, (x) =>
                ["now", "record", "persist", "write", "ping"].includes(x._tag),
              ).length;

            // Online with nothing left to answer or deliver, and only a call the door holds: no move
            // of this world will ever settle it.
            const stuck =
              s.link._tag === "online" &&
              answers === 0 &&
              w.notices.length === 0 &&
              unanswered.length > 0;

            if (quiet || stuck) {
              break;
            }

            if (answers > 0) {
              options[0]!();
            } else if (s.link._tag === "retrying" && linkTimer(s.link) !== null) {
              deskStep(w, linkTimer(s.link)!.msg, focusWindow, each);
            } else if (w.notices.length > 0) {
              const n = w.notices.shift()!;
              deskStep(
                w,
                // SAFETY: the view case of Own is `{type, pid, note}` with any
                // note, and this note is tezgah's whole view.
                {
                  ...Tag.cases.view.make({}),
                  pid: TEZGAH_PID,
                  note: { pid: TEZGAH_PID, type: "whole", rev: n.rev, view: n.view },
                } as WindowMsg,
                focusWindow,
                each,
              );
            } else {
              const timer = linkTimer(s.link);

              // SAFETY: the resend case of Own is exactly `{type, dial}`, the fields this builds.
              const resend = {
                ...Tag.cases.resend.make({}),
                dial: s.link._tag === "online" ? s.link.dial : 0,
              } as WindowMsg;

              deskStep(w, s.link._tag === "online" ? resend : timer!.msg, focusWindow, each);
            }
          }

          seen.moves += w.moves.length;
          expect(
            Arr.map(
              Arr.filter(w.s.flight, (f) => !inboxParked(w.s, f)),
              (f) => f.call,
            ),
            "L26: the world settles: every call but the inbox's own parked wait is answered",
          ).toEqual([]);
          expect(
            Arr.map(
              Arr.filter(w.moves, (x) => x.letter === null || !w.took.includes(x.letter)),
              (x) => x.to,
            ),
            "L26: every move the window drew reached tezgah as one letter, after any drop of the link",
          ).toEqual([]);
          expect(
            Arr.map(w.moves, (x) => named.get(x.letter ?? "")),
            "L26: each move's letter names the tile the window drew",
          ).toEqual(Arr.map(w.moves, (x) => x.to));
          expect(w.took, "L26: tezgah took each move once, in the order they were made").toEqual(
            Arr.map(w.moves, (x) => x.letter),
          );
          expect(
            drawnHere(w.s)?.focus,
            "L26: once all is answered the window draws tezgah's focus",
          ).toBe(w.view.workspaces[0]!.focus);
          expect(w.s.tezgah?.client.pendingMutations, "L26: nothing is left pending").toEqual([]);
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
    expect(seen.moves, "the walks move focus").toBeGreaterThan(0);
    expect(seen.offline, "the walks press focus keys while the link is down").toBeGreaterThan(0);
    expect(seen.redial, "the walks drop the link and dial again").toBeGreaterThan(0);
  });
});

// P18 slice 2's fix round, fabrika/: the tile guideline's live-region row is "Program ends, unfocused
// tile | Polite | `tracker in t2 ended`". Focus at the moment of the end is known only in the window's step, on its drawn workspace,
// so the machine holds the rule: an end is a status message only for a tile that is not the drawn
// focus then. The guideline has no row for the focused tile's own end, so nothing extra is said; the
// tile shows it in its state slot and body. The walk is L26's focus world, where a tile's name read
// finds, by the pick, a live process or one that started and ended.
describe("S9: an ended tile's end is said only when the tile has no focus", () => {
  it("S9 property: on each step, a tile whose process end it has not told before tells it as one status message when it is not the drawn focus, and as none when it is; it is told once either way, and no ended message is ever for the drawn focus", () => {
    const seen = { focused: 0, unfocused: 0, again: 0 };
    fc.assert(
      fc.property(
        fc.array(fc.record({ at: fc.nat(), down: fc.boolean() }), { minLength: 1, maxLength: 5 }),
        fc.nat(),
        arbMsgSequence(DeskPick, { minLength: 10, maxLength: 120, size: "max" }),
        (cuts, focus, picks) => {
          // SAFETY: this is the window's WindowCtx (no tiles, its tab, tezgah's
          // workspace 1), a type WindowMachine.ts does not export.
          const [s0, cmds0] = focusWindow.init(null, {
            tiles: [],
            tab: TAB,
            tezgah: { workspace: 1 },
          } as never);

          const w: FocusWorld = {
            s: s0,
            waiting: [...cmds0],
            desk: { rev: 1, spaces: new Map(), shows: new Map(), next: 1 },
            shown: null,
            subscribed: false,
            up: true,
            view: focusDesk(cuts, focus),
            pos: 1,
            notices: [],
            moves: [],
            took: [],
            letters: 0,
          };

          const told = new Set<string>(); // `${tile} ${pid}`: each end the window has met

          const each = ({ prev, m, next }: DeskEvent) => {
            const here = drawnHere(next)?.focus ?? null;
            const appended = next.said.messages.slice(
              next.said.messages.length - (next.said.id - prev.said.id),
            );

            for (const x of Arr.filter(appended, (x) => x._tag === "ended")) {
              expect(x.tile, `S9: after ${m._tag}, an end was said for the drawn focus`).not.toBe(
                here,
              );
            }

            for (const t of next.tiles) {
              const before = Option.getOrUndefined(
                Arr.findFirst(prev.tiles, (p) => p.id === t.id),
              )?.reach;
              const r = t.reach;

              if (r._tag !== "ended" || (before?._tag === "ended" && before.pid === r.pid)) {
                continue;
              }

              const key = `${t.id} ${r.pid}`;
              const said = Arr.filter(
                appended,
                (x) => x._tag === "ended" && x.tile === t.id,
              ).length;
              seen.again += told.has(key) ? 1 : 0;
              const want = told.has(key) || t.id === here ? 0 : 1;
              seen.focused += !told.has(key) && t.id === here ? 1 : 0;
              seen.unfocused += !told.has(key) && t.id !== here ? 1 : 0;
              expect(
                said,
                `S9: ${t.name}'s end after ${m._tag}, ${t.id === here ? "focused" : "unfocused"}`,
              ).toBe(want);
              told.add(key);
            }
          };

          goOnline(w, focusWindow, each);
          const dialed = new Set([1]);

          for (const c of picks) {
            if (w.s.link._tag === "dialing" && !dialed.has(w.s.link.dial)) {
              dialed.add(w.s.link.dial);
              goOnline(w, focusWindow, each, w.s.link.dial);
              continue;
            }

            const options = focusMoves(w, c, each, true);
            options[c.move % options.length]!();
          }
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
    expect(seen.focused, "the walks end a focused tile's process").toBeGreaterThan(0);
    expect(seen.unfocused, "the walks end an unfocused tile's process").toBeGreaterThan(0);
    expect(seen.again, "the walks meet a told end again, after a redial").toBeGreaterThan(0);
  });
});

describe("Desk S4: a window folds at its own size, records each change of its folds, and keeps no fold", () => {
  it("fold row: on each step that changes which tiles the window draws as strips, by a size, a view or a focus move, one record fold {strips, width, height}, its count and the size it folded at; a step that changes none writes no fold row; and a pixel size is typed by its own schema, never the duration's", () => {
    // Plan amendment 13, point 7 (0212: one meaning, one way): the fold row's and the size Msg's width
    // and height are pixels, never `Ms`. A law can say only that they are not the very schema a
    // duration field uses; that they are pixels by name is typecheck's and review's to read.
    const fold = ClientRecord.cases.fold.fields;
    expect(fold.width.ast, "the fold row's width is not the duration schema").not.toBe(
      ClientRecord.cases.reply.fields.ms.ast,
    );
    expect(fold.height.ast, "the fold row's height is not the duration schema").not.toBe(
      ClientRecord.cases.reply.fields.ms.ast,
    );
    expect(msgCase("size"), "the window takes a size Msg").toBeDefined();
    expect(
      fieldIn(msgCase("size"), "width"),
      "the size Msg's width is not the duration schema",
    ).not.toBe(fieldIn(msgCase("socket_opened"), "at"));
    expect(
      fieldIn(msgCase("size"), "height"),
      "the size Msg's height is not the duration schema",
    ).not.toBe(fieldIn(msgCase("socket_opened"), "at"));
    const seen = { rows: 0, bySize: 0, byOther: 0, quiet: 0 };
    fc.assert(
      fc.property(
        FoldCuts,
        fc.nat(),
        arbMsgSequence(DeskPick, { minLength: 10, maxLength: 120, size: "max" }),
        (cuts, focus, picks) => {
          foldWalk(cuts, focus, picks, ({ prev, m, next, cmds }) => {
            const before = stripsNow(prev);
            const after = stripsNow(next);

            const rows = Arr.flatMap(cmds, (c) => {
              const r = recordIn(c);

              return r?._tag === "fold" ? [r] : [];
            });

            if (before === null || after === null) {
              return;
            }

            const changed =
              JSON.stringify([...before].sort()) !== JSON.stringify([...after].sort());
            expect(
              rows,
              changed
                ? `fold row: after ${m._tag} the strips went from ${before.length} to ${after.length}, one fold row`
                : `fold row: after ${m._tag} no strip changed, no fold row`,
            ).toEqual(
              changed
                ? [
                    {
                      _tag: "fold",
                      strips: after.length,
                      width: next.size!.width,
                      height: next.size!.height,
                    },
                  ]
                : [],
            );
            seen.rows += rows.length;
            seen.bySize += changed && m._tag === "size" ? 1 : 0;
            seen.byOther += changed && m._tag !== "size" ? 1 : 0;
            seen.quiet += !changed && m._tag === "size" ? 1 : 0;
          });
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
    expect(seen.bySize, "fold row: the walks fold and unfold by a new size").toBeGreaterThan(0);
    expect(
      seen.byOther,
      "fold row: the walks fold and unfold by a view or a focus move",
    ).toBeGreaterThan(0);
    expect(seen.quiet, "fold row: the walks say sizes that change no strip").toBeGreaterThan(0);
  });

  it("L32: a fold is never stored in the window's model nor sent to tezgah: no model or wire key names one, a size Msg changes only the model's size and writes nothing, and every letter to tezgah carries only did's keys", () => {
    // L32's type half is checked by `tsc` over this file (CI's typecheck job, 3590): a key that names a
    // fold or a strip on the window's model, its tezgah link, its tezgah child or tezgah's wire shapes
    // fails typecheck. The walk checks the same at run time, on every state.
    expectTypeOf<Extract<keyof WindowModel, Folded>>().toEqualTypeOf<never>();
    expectTypeOf<
      Extract<keyof NonNullable<WindowModel["tezgah"]>, Folded>
    >().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof TezgahClient, Folded>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof TezgahView, Folded>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof Workspace, Folded>>().toEqualTypeOf<never>();
    expectTypeOf<Extract<keyof Tile, Folded>>().toEqualTypeOf<never>();
    const seen = { sizes: 0, folded: 0, letters: 0 };
    fc.assert(
      fc.property(
        FoldCuts,
        fc.nat(),
        arbMsgSequence(DeskPick, { minLength: 10, maxLength: 120, size: "max" }),
        (cuts, focus, picks) => {
          foldWalk(cuts, focus, picks, ({ prev, m, next, cmds }) => {
            expect(
              Arr.filter(keysIn(next), (k) => FOLDED.test(k)),
              `L32: after ${m._tag} the window's model holds no fold`,
            ).toEqual([]);

            if (m._tag === "size") {
              seen.sizes++;
              seen.folded += (stripsNow(next) ?? []).length > 0 ? 1 : 0;
              expect(
                { ...next, size: null },
                "L32: a size Msg changes the model in its size alone",
              ).toEqual({
                ...prev,
                size: null,
              });
              expect(
                Arr.map(Arr.filter(cmds, isWrite), (c) => c.call._tag),
                "L32: a size Msg writes nothing to the brain",
              ).toEqual([]);
            }

            for (const c of Arr.filter(
              Arr.filter(cmds, isWrite),
              (c) => c.call._tag === "send" && c.call["pid"] === TEZGAH_PID,
            )) {
              seen.letters++;
              expect(
                Arr.filter(Rec.keys(Object(c.call["m"])), (k) => !DID_KEYS.has(k)),
                "L32: a letter to tezgah carries only did's keys",
              ).toEqual([]);
              expect(
                Arr.filter(keysIn(c.call["m"]), (k) => FOLDED.test(k)),
                "L32: a letter to tezgah names no fold",
              ).toEqual([]);
            }
          });
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
    expect(seen.sizes, "L32: the walks say sizes").toBeGreaterThan(0);
    expect(seen.folded, "L32: the walks say sizes at which tiles fold").toBeGreaterThan(0);
    expect(seen.letters, "L32: the walks send tezgah letters").toBeGreaterThan(0);
  });
});
