import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { Program, type State } from "@kalfa/program";
import { Context } from "effect";
import { afterEach } from "vitest";

import * as App from "../host/app.ts";
import * as Disk from "../host/disk.ts";

const folders: Array<string> = [];
const apps: Array<App.App> = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.kill();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

export const folder = () => {
  const made = mkdtempSync(join(tmpdir(), "today-"));
  folders.push(made);
  return made;
};

type Pair = { readonly declaration: any; readonly implementation: any };
type Options = Omit<Parameters<typeof App.open>[1], "programs" | "start"> & {
  readonly grain?: Disk.Grain;
  readonly args?: unknown;
  readonly names?: ReadonlyArray<string>;
  readonly bytes?: number;
};

/** One program, as one process named `p` unless told otherwise, over the ledger file of `dir`. */
export const one = async (dir: string, pair: Pair | Program.Any, options: Options = {}) => {
  const program = "declaration" in pair ? App.load(pair) : (pair as Program.Any);
  const disk = Disk.open(join(dir, "ledger.db"), options.grain, options.bytes);
  const app = await App.open(disk, {
    ...options,
    programs: [program],
    start: (options.names ?? ["p"]).map((name) => ({
      name,
      program,
      ...(options.args === undefined ? {} : { args: options.args }),
    })),
  });
  apps.push(app);
  let n = 0;
  const run = Math.random().toString(36).slice(2, 8);
  return {
    ...app,
    disk,
    /** Sends one input to `p` and waits for the end of its step. */
    tell: (tag: string, data: unknown = {}, id = `${run}-${n++}`) => app.send("p", id, { _tag: tag, data }),
    post: (tag: string, data: unknown = {}, id = `${run}-${n++}`) => app.post("p", id, { _tag: tag, data }),
    said: async (name = "p") => (await app.events(name)).map(({ name, data }) => ({ [name]: data })),
  };
};

/** Every row of a stream kind, read past the product, from the file itself. */
export const rows = (dir: string, prefix: string) => {
  const db = new DatabaseSync(join(dir, "ledger.db"), { readOnly: true });
  try {
    return (
      db.prepare("SELECT stream, type, body FROM ledger_entries WHERE stream LIKE ? ORDER BY position").all(`${prefix}%`) as Array<{
        stream: string;
        type: string;
        body: string;
      }>
    ).map((row) => ({ ...row, body: JSON.parse(row.body), size: row.body.length }));
  } finally {
    db.close();
  }
};

/** The states a process has saved, in their JSON form. */
export const saved = (dir: string, name = "p"): Record<string, any> =>
  rows(dir, `journal/${name}#`).findLast((row) => row.body.record?.state !== undefined)?.body.record.state.states ?? {};

/** A program with no args, needs or outputs, from its name, inputs, events and handlers. */
export const program = <const I extends Record<string, any>, const E extends Record<string, any>>(
  name: string,
  inputs: I,
  events: E,
  handlers: (declaration: any) => {
    readonly init?: () => any;
    readonly timeout?: (timeout: any) => any;
    readonly inputs: { readonly [K in keyof I]: (data: I[K]["Type"]) => any };
  },
  more: { readonly needs?: ReadonlyArray<any> } = {},
) => {
  const declaration = Program.make(name, {
    args: {},
    outputs: {},
    startup: { actions: [] },
    needs: [],
    ...more,
    events,
    inputs: Object.fromEntries(Object.entries(inputs).map(([key, schema]) => [key, schema.annotate({ actions: [] })])),
  } as never) as any;
  return { declaration, implementation: Program.implement(declaration, handlers(declaration) as never) as any };
};

export const services = (...pairs: ReadonlyArray<readonly [any, unknown]>): Context.Context<never> =>
  pairs.reduce((all, [tag, service]) => Context.add(all, tag, service as never), Context.empty() as Context.Context<never>);

export const until = async (what: () => boolean | Promise<boolean>, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 5))) if (await what()) return;
  throw new Error("waited too long");
};
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export type { State };
