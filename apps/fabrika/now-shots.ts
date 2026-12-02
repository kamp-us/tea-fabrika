import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { sealAsk } from "@kampus/pipeline/tickets/ask";
import type { Entry } from "@kampus/pipeline/tickets/ticket";
import { Shown, shownOf } from "@tea-fabrika/ticket";
import { Shown as TraceShown, shownOf as traceShownOf } from "@tea-fabrika/trace";
import { One, oneOf } from "@tea-fabrika/tracker";
import { atSeven, LANE, OWNER, SEVEN, SEVEN_NOW, SEVEN_TRACE, trackerAtSeven } from "@tea-fabrika/tracker/seven";
import { Effect, Schema } from "effect";
import { chromium } from "playwright";
import { type ContainerNode, createContainer, createTile, type Line, type TileNode } from "./src/desk/layout/node.ts";
import { readToPage, readToWindow } from "./src/messages.ts";
import { NowShown } from "./src/window/now-data.ts";

// Design D, "the cockpit", for the guidelines study: the `now` tile in the line `now | ticket`,
// drawn by the built renderer (dist/) in headless Chromium, as shots.ts draws the desk. No
// Electron, no host, no network. Writes <state>-<layout>-<look>.png into SHOTS.
//
//   pnpm --filter @kampus/fabrika-app-old build && SHOTS=<folder> node now-shots.ts
//
// States: `key`, three rows lit (your turn on #7, a run whose reason is lost, a check gone quiet
// 35 minutes) with #7's row open in the ticket beside; `calm`, nothing lit, #7's plan approved
// and its build running. Layouts: one, side, stacked, grid (2x2), small (1024x700, side by side).
//
// Real: ticket #7's facts and its "approve plan v1" ask (@tea-fabrika/tracker/seven); the Demlik
// run that ended `stuck:draft_failed` with its reason dropped (experiments/85-first-real-lane.md);
// CI run 46815253109 on #3139, queued 35 minutes before its job started; the build stamp 9bbd88e
// that Fabrikalfa's Ledger writes carry. Made up: every clock time, #9 and #3141 running, the
// ask's rec wording, and #7's answer and build in the calm state.

const DIST = join(import.meta.dirname, "dist");
const OUT = process.env.SHOTS ?? join(import.meta.dirname, "docs", "design-d");
const ORIGIN = "http://fabrika.test";
const TYPES: Readonly<Record<string, string>> = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
};

// #7's ask, sealed as a lane seals one today, so the ticket draws its one quiet ask bar.
const asked = await Effect.runPromise(
  sealAsk(
    {
      ask: "a-1",
      for: "approve",
      step: "plan",
      repo: "usirin/tea-fabrika",
      why: null,
      what: "Approve plan v1?",
      picks: [
        { pick: "approve", does: "Take the plan's two tasks and start the build" },
        { pick: "no", does: "Keep the lane parked for a new plan" },
      ],
      rec: {
        _tag: "pick",
        pick: "approve",
        why: "Both tasks have a test, and no question is open",
        cost: "The build runs next, about 6 agent minutes",
        sure: 95,
      },
      ticket: { title: "`fabrika post` prints the ticket number twice", body: "" },
      evidence: {
        _tag: "plan",
        version: 1,
        plan: { summary: "Name the number once in each line.", stories: [], tasks: [], pointers: [], questions: [] },
      },
      until: null,
    },
    { seed: 119120 },
  ),
);

const fact = (pos: number, by: Entry["by"], at: number, f: unknown): Entry =>
  ({ pos, ticket: 7, by, at, fact: f }) as Entry;

const KEY_ENTRIES: readonly Entry[] = [...SEVEN.slice(0, 6), fact(7, LANE, atSeven(10, 9), asked)];
const CALM_ENTRIES: readonly Entry[] = [
  ...KEY_ENTRIES,
  fact(8, OWNER, atSeven(10, 10), {
    type: "answered",
    format: 1,
    ask: "a-1",
    answer: { _tag: "rec" },
    saw: asked.saw,
    via: { _tag: "window", took: { key: "y", rec: "shown", ms: 41_000, opened: [], said: atSeven(10, 10) } },
  }),
  fact(9, LANE, atSeven(10, 11), {
    type: "started",
    run: "r-3",
    stage: "build",
    task: null,
    log: null,
    trace: SEVEN_TRACE,
  }),
];

const stateOf = (entries: readonly Entry[]) => trackerAtSeven(entries);

const LANE_BY = { kind: "agent", id: "lane" } as const;
const CI = { kind: "code", id: "CI" } as const;
const FABRIKALFA = { kind: "code", id: "fabrikalfa" } as const;
const SEVEN_WHERE = { ticket: 7, label: "#7", title: "fabrika post prints the ticket number twice" };
const LAST = { what: "ledger write", by: FABRIKALFA, build: "9bbd88e", at: atSeven(10, 14) };

const NOW_KEY: NowShown = {
  now: SEVEN_NOW,
  needs: [
    { _tag: "turn", key: "7/a-1", what: "Approve plan v1", by: LANE_BY, where: SEVEN_WHERE, since: atSeven(10, 9) },
    {
      _tag: "unknown",
      key: "demlik/710/review",
      what: "Review stopped, reason lost",
      by: LANE_BY,
      where: { ticket: null, label: "demlik#710", title: "the first real lane" },
      since: atSeven(9, 58),
      lost: "ended stuck:draft_failed; the list of problems was dropped",
    },
    {
      _tag: "started",
      key: "ci/46815253109",
      what: "Check turbo",
      by: CI,
      where: { ticket: null, label: "#3139", title: "Keep finished Effect spans in memory" },
      since: atSeven(9, 39),
      said: "queued, no runner has taken it",
    },
  ],
  running: [
    { key: "9/r-4", what: "build", where: "#9", by: LANE_BY, since: atSeven(10, 11) },
    { key: "ci/3141", what: "check turbo", where: "#3141", by: CI, since: atSeven(10, 12) },
  ],
  last: LAST,
  selected: "7/a-1",
};

const NOW_CALM: NowShown = {
  now: SEVEN_NOW,
  needs: [],
  running: [
    { key: "7/r-3", what: "build", where: "#7", by: LANE_BY, since: atSeven(10, 11) },
    { key: "ci/3141", what: "check turbo", where: "#3141", by: CI, since: atSeven(10, 12) },
  ],
  last: LAST,
  selected: null,
};

const ticketView = (entries: readonly Entry[]) => ({
  type: "view",
  program: "ticket",
  data: Schema.encodeSync(Shown)(shownOf(stateOf(entries))),
});

const viewsFor = (calm: boolean) => {
  const entries = calm ? CALM_ENTRIES : KEY_ENTRIES;
  const state = stateOf(entries);
  return {
    1: { type: "view", program: "now", data: Schema.encodeSync(NowShown)(calm ? NOW_CALM : NOW_KEY) },
    2: ticketView(entries),
    3: { type: "view", program: "map", data: Schema.encodeSync(One)(oneOf(state)) },
    4: {
      type: "view",
      program: "trace",
      data: Schema.encodeSync(TraceShown)(
        traceShownOf({
          shows: {
            kind: "ticket",
            facts: { at: "read", number: 7, timeline: entries },
            records: [],
            at: null,
            now: SEVEN_NOW,
          },
          open: [`lane:${SEVEN_TRACE}`],
          chosen: null,
        }),
      ),
    },
  } as const;
};

for (const calm of [false, true]) {
  for (const view of Object.values(viewsFor(calm))) {
    const read = readToWindow(view);

    if (read.kind === "refused") {
      throw new Error(`a view does not read: ${read.why}`);
    }
  }
}

const LINE: Line = { id: "l1", from: "t1", tint: 0, letter: "A" };
const now = createTile("t1", { kind: "line", run: { id: "1", program: "now" }, line: LINE });
const ticket = createTile("t2", { kind: "window", run: { id: "2", program: "ticket" }, line: LINE });
const map = createTile("t3", { kind: "tsh", run: { id: "3", program: "map" } });
const trace = createTile("t4", { kind: "tsh", run: { id: "4", program: "trace" } });
const alone = createTile("t1", { kind: "tsh", run: { id: "1", program: "now" } });

const two = (orientation: "horizontal" | "vertical", a: TileNode, b: TileNode, sizes: Record<string, number>) =>
  createContainer("c1", orientation, [a, b], sizes);

const LAYOUTS: readonly { name: string; root: ContainerNode; size: { width: number; height: number } }[] = [
  { name: "one", root: createContainer("c1", "horizontal", [alone]), size: { width: 1440, height: 900 } },
  { name: "side", root: two("horizontal", now, ticket, { t1: 42, t2: 58 }), size: { width: 1440, height: 900 } },
  { name: "stacked", root: two("vertical", now, ticket, { t1: 40, t2: 60 }), size: { width: 1440, height: 900 } },
  {
    name: "grid",
    root: createContainer("c1", "horizontal", [
      createContainer("c2", "vertical", [now, map]),
      createContainer("c3", "vertical", [ticket, trace]),
    ]),
    size: { width: 1440, height: 900 },
  },
  { name: "small", root: two("horizontal", now, ticket, { t1: 45, t2: 55 }), size: { width: 1024, height: 700 } },
];

const deskWith = (root: ContainerNode) => {
  const msg = {
    type: "desk",
    desk: {
      at: "open",
      workspaces: [{ id: "1", layout: { root, zoomed: null }, focused: "t1" }],
      active: "1",
      prefix: { armed: false },
      ask: null,
      jobs: {},
      closing: [],
      next: 5,
      area: null,
    },
    takes: { all: false, keys: ["<c-b>"] },
  };
  const read = readToPage(JSON.parse(JSON.stringify(msg)));

  if (read.kind === "refused") {
    throw new Error(`the desk does not read: ${read.why}`);
  }

  return msg;
};

/** The bridge preload.cjs gives the page; what the page sends is kept on `window.sent`. */
const bridge = (arg: { desk: unknown; views: Readonly<Record<string, unknown>> }) => {
  // The page is served from a plain http origin here, where Chromium leaves out randomUUID; the
  // app's own file origin has it. The ask view names each draft with one.
  if (typeof crypto.randomUUID !== "function") {
    Object.defineProperty(crypto, "randomUUID", {
      value: () => "00000000-0000-4000-8000-000000000000",
    });
  }

  const sent: unknown[] = [];
  Object.defineProperty(window, "sent", { value: sent });
  const later = (fn: (raw: unknown) => void, raw: unknown) => setTimeout(() => fn(raw), 0);
  Object.defineProperty(window, "fabrika", {
    value: {
      send: (port: string, msg: unknown) => sent.push({ port, msg }),
      forget: () => {},
      onMessage: (port: string, fn: (raw: unknown) => void) => {
        if (port === "desk") {
          later(fn, arg.desk);
        }

        const view = port.startsWith("run:") ? arg.views[port.slice(4)] : undefined;

        if (view !== undefined) {
          later(fn, view);
        }
      },
    },
  });
};

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const only = process.env.ONLY;

try {
  for (const state of ["key", "calm"] as const) {
    const views = viewsFor(state === "calm");

    for (const layout of LAYOUTS) {
      for (const look of ["dark", "light"] as const) {
        const name = `${state}-${layout.name}-${look}`;

        if (only !== undefined && !name.includes(only)) {
          continue;
        }

        const context = await browser.newContext({
          viewport: layout.size,
          deviceScaleFactor: 2,
          timezoneId: "UTC",
          colorScheme: look,
        });
        const page = await context.newPage();
        page.on("pageerror", (e) => console.error(`${name}: ${e.message}`));
        await page.route(`${ORIGIN}/**`, async (route) => {
          const file = new URL(route.request().url()).pathname.slice(1);
          const type = TYPES[file.split(".").at(-1) ?? ""];

          if (type === undefined || file.includes("/")) {
            return route.fulfill({ status: 404 });
          }

          return route.fulfill({ contentType: type, body: await readFile(join(DIST, file)) });
        });
        await page.route(/^(?!http:\/\/fabrika\.test\/)/, (route) => route.abort());
        await page.addInitScript(bridge, { desk: deskWith(layout.root), views });
        await page.clock.setFixedTime(SEVEN_NOW);
        await page.goto(`${ORIGIN}/desk.html`);
        await page.waitForSelector(".now-view");
        await page.waitForTimeout(600);
        await page.screenshot({ path: join(OUT, `${name}.png`) });
        console.log(`${name}.png`);
        await context.close();
      }
    }
  }

  // Keys and the pointer: j moves the cursor, Enter opens; a click opens. What the window sent.
  if (only === undefined || only === "keys") {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    const page = await context.newPage();
    await page.route(`${ORIGIN}/**`, async (route) => {
      const file = new URL(route.request().url()).pathname.slice(1);
      return route.fulfill({
        contentType: TYPES[file.split(".").at(-1) ?? ""] ?? "text/plain",
        body: await readFile(join(DIST, file)),
      });
    });
    await page.route(/^(?!http:\/\/fabrika\.test\/)/, (route) => route.abort());
    await page.addInitScript(bridge, { desk: deskWith(LAYOUTS[1]?.root ?? LAYOUTS[0]!.root), views: viewsFor(false) });
    await page.clock.setFixedTime(SEVEN_NOW);
    await page.goto(`${ORIGIN}/desk.html`);
    await page.waitForSelector(".now-row");
    await page.locator(".now-row").first().focus();
    await page.keyboard.press("j");
    await page.keyboard.press("Enter");
    await page.locator(".now-row").nth(2).click();
    const focused = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    const sent = await page.evaluate(() => (window as unknown as { sent: unknown[] }).sent);
    const snapshot = await page.locator(".now-view").ariaSnapshot();
    console.log("focused:", focused);
    console.log("sent:", JSON.stringify(sent));
    console.log(snapshot);
    await context.close();
  }
} finally {
  await browser.close();
}
