import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Root } from "@tea-fabrika/markdown/root";
import { Shown as TraceShown, shownOf as traceShownOf } from "@tea-fabrika/trace";
import { TALLY_TRACE } from "@tea-fabrika/trace/tally";
import { Schema } from "effect";
import { chromium, type Page } from "playwright";
import { type ContainerNode, createContainer, createTile } from "./src/desk/layout/node.ts";
import { readToPage, readToWindow } from "./src/messages.ts";
import { ANSWERED, LANES, OPENED, YOURS } from "./src/window/fabsh-c/fixtures.ts";
import { Scrollback } from "./src/window/fabsh-c/record.ts";

// Design C of the family-language study, "the shell", shot the way shots.ts shoots: the built
// renderer (dist/) in headless Chromium, handed a desk and its views as the host would send
// them. No Electron, no host, no network. A throwaway tryout, not part of `pnpm test`.
//
//   SHOTS=<folder> node shots-c.ts      writes <state>-<layout>-<look>.png there
//
// Layouts: one (one tile fills the window), side (two side by side), stacked (two stacked),
// grid (2x2), small (two side by side in a 1024 by 700 window).
// States: ask (#7 waits on you, the key state), answered, record (a unit opened to its fields),
// keys (the scrollback focused from the keyboard, a unit picked), refused (a word typed wrong).

const DIST = join(import.meta.dirname, "dist");
const OUT = process.env.SHOTS ?? join(import.meta.dirname, "docs", "fabsh-c");
const ORIGIN = "http://fabrika.test";
const TYPES: Readonly<Record<string, string>> = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
};

const fabsh = (data: typeof Scrollback.Type) => ({
  type: "view",
  program: "fabsh",
  data: Schema.encodeSync(Scrollback)(data),
});

const ledgerReadme = await readFile(join(import.meta.dirname, "../../kalfa/ledger/README.md"), "utf8");

const viewsWith = (yours: typeof Scrollback.Type) => ({
  1: fabsh(yours),
  2: {
    type: "view",
    program: "trace",
    data: Schema.encodeSync(TraceShown)(
      traceShownOf({
        shows: { kind: "job", read: { at: "read", trace: TALLY_TRACE, now: null } },
        open: ["job"],
        chosen: null,
      }),
    ),
  },
  3: { type: "view", program: "markdown", data: Schema.encodeSync(Root)(Root.fromMarkdown(ledgerReadme)) },
  4: fabsh(LANES),
});

for (const view of Object.values(viewsWith(YOURS))) {
  const read = readToWindow(view);

  if (read.kind === "refused") {
    throw new Error(`a view does not read: ${read.why}`);
  }
}

const RUNS = {
  t1: { id: "1", program: "fabsh" },
  t2: { id: "2", program: "trace" },
  t3: { id: "3", program: "markdown" },
  t4: { id: "4", program: "fabsh" },
} as const;
type Tile = keyof typeof RUNS;
const tile = (name: Tile) => createTile(name, { kind: "tsh", run: RUNS[name] }, false);

const LAYOUTS: Readonly<Record<string, { root: ContainerNode; size: { width: number; height: number } }>> = {
  one: { root: createContainer("c1", "horizontal", [tile("t1")]), size: { width: 1440, height: 900 } },
  side: {
    root: createContainer("c1", "horizontal", [tile("t1"), tile("t2")]),
    size: { width: 1440, height: 900 },
  },
  stacked: {
    root: createContainer("c1", "vertical", [tile("t1"), tile("t2")]),
    size: { width: 1440, height: 900 },
  },
  grid: {
    root: createContainer("c1", "horizontal", [
      createContainer("c2", "vertical", [tile("t1"), tile("t4")]),
      createContainer("c3", "vertical", [tile("t2"), tile("t3")]),
    ]),
    size: { width: 1440, height: 900 },
  },
  small: {
    root: createContainer("c1", "horizontal", [tile("t1"), tile("t2")]),
    size: { width: 1024, height: 700 },
  },
};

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
      next: 6,
      area: null,
      agents: { lane: "t4" },
    },
    takes: { all: false, keys: ["<c-b>"] },
  };
  const read = readToPage(msg);

  if (read.kind === "refused") {
    throw new Error(`the desk does not read: ${read.why}`);
  }

  return msg;
};

const prompt = (page: Page) => page.locator('[data-view="t1"] .fc-input');

/** Each state: its data for t1, and what a person does before the shot. */
const STATES: Readonly<Record<string, { data: typeof Scrollback.Type; act: (page: Page) => Promise<void> }>> = {
  ask: { data: YOURS, act: async (page) => prompt(page).click() },
  answered: { data: ANSWERED, act: async (page) => prompt(page).click() },
  record: { data: OPENED, act: async () => {} },
  keys: {
    data: YOURS,
    act: async (page) => {
      await prompt(page).click();
      await page.keyboard.press("Escape");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("Enter");
    },
  },
  refused: {
    data: YOURS,
    act: async (page) => {
      await prompt(page).click();
      await page.keyboard.type("countr --ticket 7");
      await page.keyboard.press("Enter");
      await page.keyboard.type("answer 7/a-1 approve");
    },
  },
};

const SHOTS: readonly { state: string; layout: string; look: "dark" | "light" }[] = [
  ...Object.keys(LAYOUTS).flatMap((layout) =>
    (["dark", "light"] as const).map((look) => ({ state: "ask", layout, look })),
  ),
  ...(process.env.ONLY_KEY === "1"
    ? []
    : [
        { state: "answered", layout: "one", look: "dark" as const },
        { state: "answered", layout: "grid", look: "dark" as const },
        { state: "record", layout: "one", look: "dark" as const },
        { state: "record", layout: "side", look: "dark" as const },
        { state: "keys", layout: "one", look: "dark" as const },
        { state: "keys", layout: "small", look: "dark" as const },
        { state: "refused", layout: "side", look: "dark" as const },
      ]),
];

const bridge = (arg: { desk: unknown; views: Readonly<Record<string, unknown>> }) => {
  const send = (fn: (raw: unknown) => void, raw: unknown) => setTimeout(() => fn(raw), 0);
  Object.defineProperty(window, "fabrika", {
    value: {
      send: () => {},
      forget: () => {},
      onMessage: (port: string, fn: (raw: unknown) => void) => {
        if (port === "desk") {
          send(fn, arg.desk);
        }

        const view = port.startsWith("run:") ? arg.views[port.slice(4)] : undefined;

        if (view !== undefined) {
          send(fn, view);
        }
      },
    },
  });
};

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const only = process.env.ONLY;

try {
  for (const shot of SHOTS) {
    const name = `${shot.state}-${shot.layout}-${shot.look}`;

    if (only !== undefined && !name.includes(only)) {
      continue;
    }

    const layout = LAYOUTS[shot.layout];
    const state = STATES[shot.state];

    if (layout === undefined || state === undefined) {
      throw new Error(`no ${name}`);
    }

    const context = await browser.newContext({
      viewport: layout.size,
      deviceScaleFactor: 2,
      timezoneId: "UTC",
      colorScheme: shot.look,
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
    await page.addInitScript(bridge, { desk: deskWith(layout.root), views: viewsWith(state.data) });
    await page.clock.setFixedTime(Date.UTC(2026, 9, 27, 10, 14));
    await page.goto(`${ORIGIN}/desk.html`);
    await page.waitForSelector(".fabsh-c");
    await page.waitForTimeout(500);
    await state.act(page);
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(OUT, `${name}.png`) });
    console.log(`${name}.png`);
    await context.close();
  }
} finally {
  await browser.close();
}
