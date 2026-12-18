// Throwaway declarations for the landing example.
import type { Declarations } from "../data.ts";
import { F, declare } from "../declare.ts";

const ticket = { ticket: F.ticket };
const head = { head: F.commit };
const why = { why: F.text };

const pack = "/packs/fabrika";
export const programs: Declarations = {
  build: declare("build", {
    folder: pack,
    args: { ...ticket, by: F.agent },
    inputs: { fix: { notes: F.text } },
    events: { pushed: head, stuck: why },
  }),
  ci: declare("ci", {
    folder: pack,
    args: {},
    inputs: { check: head },
    events: { passed: head, failed: why, canceled: { account: F.text } },
  }),
  review: declare("review", {
    folder: pack,
    args: { by: F.agent },
    inputs: { check: head },
    events: { approved: head, changes: { ...head, notes: F.text }, stuck: why },
  }),
  deliver: declare("deliver", {
    folder: pack,
    args: {},
    inputs: { ready: head },
    events: { landed: head, failed: why, replaced: head, withdrawn: { account: F.text } },
  }),
  journal: declare("journal", {
    folder: "/packs/desk",
    args: ticket,
    inputs: { write: { notes: F.text } },
    events: { failed: why },
  }),
};

export const landArgs = { ticket: "7", builder: "@forge", reviewer: "@scout" };
