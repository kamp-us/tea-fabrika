import { join } from "node:path";
/**
 * The per-file trace: Watch says one message a file, and two scans of one commit say the same fields. Two paths in one
 * scan, an archive between the deliveries, a lost acknowledgment, a reopen, and the same commit scanned again.
 *
 * The question: can one scan use one reading of the notes throughout, and the next scan see the archive?
 */
import { DatabaseSync } from "node:sqlite";

import { Effect, Layer, Scope } from "effect";
import { describe, expect, it } from "vitest";

import { read as fabsh } from "../../../../kalfa/fabsh/src/index.ts";
import { Connection, type Program } from "../../../candidates/joined/kalfa/index.ts";
import { folder, one, rows, said, until } from "../../../candidates/joined/test/support.ts";
import { archive, proposed, scan, start } from "../caller-files.ts";
import { read as parse } from "../caller.ts";
import { Notebook, Unavailable } from "../programs/Brief.ts";
import * as PerFile from "../programs/PerFile.ts";

type Way = "copy" | "each" | "commit" | "guess" | "scan";
type Handle = Awaited<ReturnType<typeof one<Program.Any>>>;

class Room {
  readonly dir = folder();
  readonly live = new Map<string, Handle>();
  readonly lines: Array<string> = [];
  git = { change: "c1", paths: ["src/cart.ts", "src/main.ts"] };
  hold: { read?: () => Promise<void>; afterRead?: () => Promise<void> } = {};
  reads = 0;
  private n = 0;
  readonly way: Way;
  constructor(way: Way) {
    this.way = way;
  }

  private pack(word: string): readonly [Program.Any, Layer.Layer<any, never, never>] {
    const commits = Layer.succeed(PerFile.Commits, { changes: () => Effect.sync(() => this.git) });
    const notebook = Layer.succeed(Notebook, {
      active: Effect.suspend(() => {
        const mine = this.live.get("mine");
        if (mine === undefined)
          return Effect.fail(new Unavailable({ why: "@mine is not running" }));
        return Effect.promise(async () => {
          this.reads++;
          await this.hold.read?.();
          const notes = (await mine.run(mine.p.view("active" as never))) as ReadonlyArray<any>;
          await this.hold.afterRead?.();
          return notes;
        });
      }),
    });
    if (word === "notes") return [PerFile.NotesKept, PerFile.NotesKeptLayer];
    if (word === "watch")
      return this.way === "scan"
        ? [PerFile.WatchScan, PerFile.WatchScanLayer.pipe(Layer.provide(commits)) as never]
        : [PerFile.WatchFile, PerFile.WatchFileLayer.pipe(Layer.provide(commits)) as never];
    if (this.way === "copy") return [PerFile.BriefCopy, PerFile.BriefCopyLayer];
    if (this.way === "scan")
      return [PerFile.BriefScan, PerFile.BriefScanLayer.pipe(Layer.provide(notebook)) as never];
    return [
      PerFile.BriefFile,
      PerFile.briefFileLayer(this.way).pipe(Layer.provide(notebook)) as never,
    ];
  }

  /** One line of the caller: a start, an edge or a typed input. */
  async line(text: string, id = `line-${this.n++}`): Promise<void> {
    const edge = /^@(\w+): (\w+) -> @(\w+)\.(\w+)$/.exec(text);
    if (edge !== null) {
      this.lines.push(text);
      const [from, to] = [this.live.get(edge[1]!)!, this.live.get(edge[3]!)!];
      await from.run(
        Effect.provideService(
          Connection.make(`${edge[1]}-${edge[2]}`, {
            from: from.p,
            event: edge[2],
            to: to.p,
            input: edge[4],
          } as never),
          Scope.Scope,
          from.scope,
        ) as never,
      );
      return;
    }
    const line = parse(text.replace(/ with \{[^}]*\}/, ""));
    if (line.kind === "start") {
      this.lines.push(text);
      const [program, layer] = this.pack(line.word);
      this.live.set(
        line.name,
        (await one(this.dir, program, layer as never, {
          id: line.name,
          ...(Object.keys(line.args).length === 0 ? {} : { args: line.args }),
        })) as never,
      );
      return;
    }
    await this.live.get(line.name)!.tell(line.input, line.data, id);
  }
  async kill(...names: ReadonlyArray<string>) {
    for (const name of names.length === 0 ? [...this.live.keys()] : names) {
      await this.live.get(name)?.kill();
      this.live.delete(name);
    }
  }
  /** Everything stops and starts again from its start lines and edges. */
  async reopen() {
    await this.kill();
    for (const text of this.lines.splice(0)) await this.line(text);
  }
  heard() {
    return said(this.dir, "today").map((event) => {
      const [tag, body] = Object.entries(event)[0] as [string, any];
      return tag === "matched"
        ? `matched ${body.path} [${body.notes.map((note: any) => note.id)}]`
        : `${tag} ${body.path ?? body.paths}`;
    });
  }
  async settled(events: number) {
    await until(() => this.heard().length >= events, 4000);
    await new Promise((resolve) => setTimeout(resolve, 150));
    return this.heard();
  }
  /** The messages Brief has kept. */
  inbox() {
    return rows(this.dir, "inbox/today").length;
  }
}

const begun = async (way: Way) => {
  const room = new Room(way);
  for (const line of start(way === "copy" ? "copy" : "role")) await room.line(line);
  return room;
};

describe("the caller's lines, read by the product's own reader", () => {
  it("every line of both callers is read with no fault", () => {
    for (const line of [...start("copy"), ...start("role"), scan, archive])
      expect(fabsh(line, "prompt").faults.map(({ code }) => code)).toEqual([]);
  });
  it("the proposed edge that reads an output is not fabsh", () => {
    expect(fabsh(proposed, "prompt").faults.length).toBeGreaterThan(0);
  });
});

describe.each(["copy", "each", "commit", "guess", "scan"] as const)(
  "healthy, per file: %s",
  (way) => {
    it("one scan tells both paths with their notes, and the same commit scanned again is a repeat of both", async () => {
      const room = await begun(way);
      await room.line(scan);
      expect((await room.settled(2)).toSorted()).toEqual([
        "matched src/cart.ts [1]",
        "matched src/main.ts [2]",
      ]);
      await room.line(scan);
      expect((await room.settled(4)).slice(2).toSorted()).toEqual([
        "repeated src/cart.ts",
        "repeated src/main.ts",
      ]);
      await room.kill();
    });
  },
);

/** The trace. Gives what Brief said for the first scan, and for the second scan of the same commit after a lost acknowledgment and a reopen. */
const trace = async (way: Way) => {
  const room = await begun(way);
  if (way === "copy") {
    // No reading to stand in. The two deliveries are made by hand, the very messages the edge would carry, with the archive between.
    await room.kill("eye");
    await room.live
      .get("today")!
      .tell("changed", { path: "src/cart.ts", change: "c1" }, "by-hand-1");
    await room.line(archive);
    // Brief has the list of the two saves and of the archive: three lists.
    await until(
      () =>
        rows(room.dir, "inbox/today").filter(({ body }) => JSON.stringify(body).includes("heard"))
          .length >= 3,
      4000,
    );
    await room.live
      .get("today")!
      .tell("changed", { path: "src/main.ts", change: "c1" }, "by-hand-2");
  } else if (way === "each") {
    // The archive is made when the second message asks for its reading.
    let asked = 0;
    room.hold = { read: async () => void (++asked === 2 && (await room.line(archive))) };
    await room.line(scan);
  } else {
    // The archive is made while the one reading of the scan is on its way back.
    let asked = 0;
    room.hold = { afterRead: async () => void (++asked === 1 && (await room.line(archive))) };
    await room.line(scan);
  }
  const first = (await room.settled(2)).toSorted();
  room.hold = {};
  const [kept, reads] = [room.inbox(), room.reads];
  // Every acknowledgment is lost: the kernel's edge keeps only where it began, so at a reopen it hands over every message since
  // then again (`Connection.ts`, `carry`), and Brief's inbox knows each by the place of its event.
  await room.reopen();
  await new Promise((resolve) => setTimeout(resolve, 500));
  const again = { told: room.heard().length - first.length, kept: room.inbox() - kept };
  await room.line(scan);
  const told = first.length;
  await until(() => room.heard().length >= told + 2, 4000).catch(() => {});
  const second = room.heard().slice(told).toSorted();
  await room.kill();
  return { first, again, second, reads: [reads, room.reads] };
};

describe("the trace, per file: two paths in one scan, an archive between, every acknowledgment lost, a reopen, and the same commit scanned again", () => {
  const lost = { told: 0, kept: 0 };

  it.each(["copy", "each"] as const)(
    "FIRST FAILING TRACE, %s: one scan uses two readings. The first path is told with note 1 and the second without note 2",
    async (way) => {
      const { again, first, second } = await trace(way);
      expect(first).toEqual(["matched src/cart.ts [1]", "unmatched src/main.ts"]);
      expect(again).toEqual(lost);
      expect(second).toEqual(["repeated src/cart.ts", "repeated src/main.ts"]);
    },
  );

  it("commit, SILENT: one reading for the scan, and the next scan of the same commit does not read again. It says nothing is new of a path whose note was archived", async () => {
    const { again, first, reads, second } = await trace("commit");
    expect(first).toEqual(["matched src/cart.ts [1]", "matched src/main.ts [2]"]);
    expect(again).toEqual(lost);
    expect(second).toEqual(["repeated src/cart.ts", "repeated src/main.ts"]);
    expect(reads).toEqual([1, 1]);
  });

  it.each(["guess", "scan"] as const)(
    "PASSES, %s: one reading throughout the scan, no second telling after the reopen, and the next scan sees the archive",
    async (way) => {
      const { again, first, reads, second } = await trace(way);
      expect(first).toEqual(["matched src/cart.ts [1]", "matched src/main.ts [2]"]);
      expect(again).toEqual(lost);
      expect(second).toEqual(["repeated src/cart.ts", "unmatched src/main.ts"]);
      expect(reads).toEqual([1, 2]);
    },
  );

  it("guess, SILENT: a path typed by hand before the scan is taken for the start of that scan, and the scan is told with a reading from before the archive", async () => {
    const room = await begun("guess");
    // The walkthrough's own fixture line, then an archive, then a real scan.
    await room.line("@today changed --path docs/plan.md --change c1");
    await room.settled(1);
    await room.line("@mine archive --id 1");
    await room.line(scan);
    expect((await room.settled(3)).slice(1).toSorted()).toEqual([
      "matched src/cart.ts [1]",
      "matched src/main.ts [2]",
    ]);
    await room.kill();
  });

  it("scan: the same lines are right, since the typed path is of no scan and the scan says its own number", async () => {
    const room = await begun("scan");
    await room.line("@today changed --path docs/plan.md --change c1 --scan 0");
    await room.settled(1);
    await room.line("@mine archive --id 1");
    await room.line(scan);
    expect((await room.settled(3)).slice(1).toSorted()).toEqual([
      "matched src/main.ts [2]",
      "unmatched src/cart.ts",
    ]);
    await room.kill();
  });
});
