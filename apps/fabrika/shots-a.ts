import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { type ContainerNode, createContainer, createTile } from "./src/desk/layout/node.ts";
import { readToPage, readToWindow } from "./src/messages.ts";
import type { Ticket } from "./src/window/design-a/data.ts";
import { CHECK_TICKET, DEMLIK_TICKET, LIST, SEVEN_TICKET, SEVEN_TRACE_A } from "./src/window/design-a/fixtures.ts";

// Design A's shots, as shots.ts takes today's: the built renderer (dist/) in headless Chromium,
// handed a desk and its views as the host would send them, with `?design=a` so the page draws
// design A's windows. No Electron, no host, no network. A look tryout, not part of `pnpm test`.
//
//   SHOTS=<folder> node shots-a.ts      writes <state>-<layout>-<look>.png there
//
// States: ask (#7 waits on "approve plan v1"), signed (the same, its plan row opened to its signature), answered
// (the same after pressing A), running (#3139's check, 35 minutes quiet), unknown (demlik#710's
// review, its reason lost). Layouts: one, side, stacked, grid, small (1024 by 700).

const DIST = join(import.meta.dirname, "dist");
/** Design A's own rules, served after window.css here, so the app's build and its laws stay as they are. */
const DESIGN_CSS = join(import.meta.dirname, "src", "window", "design-a", "design-a.css");
const OUT = process.env.SHOTS ?? join(import.meta.dirname, "docs", "design-a");
const ORIGIN = "http://fabrika.test";
const TYPES: Readonly<Record<string, string>> = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
};

const ticketView = (data: Ticket) => ({ type: "view", program: "ticket", data });

/** The views by run: 1 the ticket, 2 the tracker's list, 3 the trace. */
const viewsWith = (ticket: Ticket) => {
  const views = {
    1: ticketView(ticket),
    2: { type: "view", program: "tracker", data: { ...LIST, picked: ticket.number } },
    3: { type: "view", program: "trace", data: SEVEN_TRACE_A },
  };

  for (const view of Object.values(views)) {
    if (readToWindow(view).kind === "refused") {
      throw new Error("a view does not read");
    }
  }

  return views;
};

const RUNS = {
  ticket: { id: "1", program: "ticket" },
  tracker: { id: "2", program: "tracker" },
  trace: { id: "3", program: "trace" },
} as const;

const tile = (id: string, run: keyof typeof RUNS | null) =>
  createTile(id, { kind: "tsh", run: run === null ? null : RUNS[run] }, false);

const LAYOUTS: Readonly<Record<string, { root: ContainerNode; size: { width: number; height: number } }>> = {
  one: { root: createContainer("c1", "horizontal", [tile("t1", "ticket")]), size: { width: 1440, height: 900 } },
  side: {
    root: createContainer("c1", "horizontal", [tile("t2", "tracker"), tile("t1", "ticket")], { t2: 42, t1: 58 }),
    size: { width: 1440, height: 900 },
  },
  stacked: {
    root: createContainer("c1", "vertical", [tile("t1", "ticket"), tile("t3", "trace")], { t1: 62, t3: 38 }),
    size: { width: 1440, height: 900 },
  },
  grid: {
    root: createContainer("c1", "vertical", [
      createContainer("c2", "horizontal", [tile("t2", "tracker"), tile("t1", "ticket")]),
      createContainer("c3", "horizontal", [tile("t3", "trace"), tile("t4", null)]),
    ]),
    size: { width: 1440, height: 900 },
  },
  small: {
    root: createContainer("c1", "horizontal", [tile("t2", "tracker"), tile("t1", "ticket")], { t2: 40, t1: 60 }),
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
    },
    takes: { all: false, keys: ["<c-b>"] },
  };
  const read = readToPage(msg);

  if (read.kind === "refused") {
    throw new Error(`the desk does not read: ${read.why}`);
  }

  return msg;
};

const rowOf = (page: Page, name: string) =>
  page
    .locator('[data-tile="t1"] button.dA-line')
    .filter({ has: page.locator(".dA-name", { hasText: new RegExp(`^${name}`) }) });

/** Open the ticket's row for this step, with the mouse, as a person would. */
const openRow = (name: string) => async (page: Page) => {
  await rowOf(page, name).click();
};

const STATES: ReadonlyArray<{
  name: string;
  ticket: Ticket;
  layouts: readonly string[];
  looks: readonly ("dark" | "light")[];
  act: (page: Page) => Promise<void>;
}> = [
  {
    name: "ask",
    ticket: SEVEN_TICKET,
    layouts: ["one", "side", "stacked", "grid", "small"],
    looks: ["dark", "light"],
    act: async () => {},
  },
  { name: "signed", ticket: SEVEN_TICKET, layouts: ["one"], looks: ["dark", "light"], act: openRow("plan") },
  {
    name: "answered",
    ticket: SEVEN_TICKET,
    layouts: ["one"],
    looks: ["dark"],
    act: async (page) => {
      await rowOf(page, "plan").focus();
      await page.keyboard.press("a");
    },
  },
  { name: "running", ticket: CHECK_TICKET, layouts: ["one", "side", "small"], looks: ["dark"], act: openRow("check") },
  { name: "unknown", ticket: DEMLIK_TICKET, layouts: ["one", "side", "small"], looks: ["dark"], act: async () => {} },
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

try {
  for (const state of STATES) {
    for (const layout of state.layouts) {
      for (const look of state.looks) {
        const { root, size } = LAYOUTS[layout] ?? LAYOUTS.one!;
        const context = await browser.newContext({
          viewport: size,
          deviceScaleFactor: 2,
          timezoneId: "UTC",
          colorScheme: look,
        });
        const page = await context.newPage();
        const name = `${state.name}-${layout}-${look}`;
        page.on("pageerror", (e) => console.error(`${name}: ${e.message}`));
        await page.route(`${ORIGIN}/**`, async (route) => {
          const file = new URL(route.request().url()).pathname.slice(1);
          const type = TYPES[file.split(".").at(-1) ?? ""];

          if (type === undefined || file.includes("/")) {
            return route.fulfill({ status: 404 });
          }

          const body = await readFile(join(DIST, file));
          return route.fulfill({
            contentType: type,
            body: file === "window.css" ? Buffer.concat([body, await readFile(DESIGN_CSS)]) : body,
          });
        });
        await page.route(/^(?!http:\/\/fabrika\.test\/)/, (route) => route.abort());
        await page.addInitScript(bridge, { desk: deskWith(root), views: viewsWith(state.ticket) });
        await page.clock.setFixedTime(state.ticket.now);
        await page.goto(`${ORIGIN}/desk.html?design=a`);
        await page.waitForSelector(".dA-ticket");
        await page.waitForTimeout(400);
        await state.act(page);
        await page.mouse.move(0, size.height - 1);
        await page.waitForTimeout(200);
        await page.screenshot({ path: join(OUT, `${name}.png`) });
        console.log(`${name}.png`);
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
