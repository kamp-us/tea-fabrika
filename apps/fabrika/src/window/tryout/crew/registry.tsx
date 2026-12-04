import type { ReactNode } from "react";
import { INBOX } from "./crew.ts";
import { startAt } from "./store.ts";
import { CrewWindow, InboxWindow, TraceWindow } from "./windows.tsx";

// The tryout's stand-in for the app's window list (src/window/windows.tsx): the shots script
// builds the desk's page with this file in that one's place, so the app's own bundle is untouched.
// `crew` and the inbox take no data; `trace` takes the member it shows, or null to show what
// reaches it down the pipe.

interface Known {
  readonly draw: (data: unknown, send: (msg: unknown) => void) => ReactNode;
}

const whoOf = (data: unknown): string | null =>
  typeof data === "object" && data !== null && "who" in data && typeof data.who === "string" ? data.who : null;

export const WINDOWS: ReadonlyMap<string, Known> = new Map<string, Known>([
  ["crew", { draw: () => <CrewWindow /> }],
  [INBOX, { draw: () => <InboxWindow /> }],
  ["trace", { draw: (data) => <TraceWindow who={whoOf(data)} /> }],
]);

// The shots script may start the page on another pick, as a person who picked it before would.
const start: unknown = Reflect.get(globalThis, "CREW_START");
const said: unknown = Reflect.get(globalThis, "CREW_ANSWER");

if (typeof start === "string") {
  startAt(start, said === "approve" || said === "no" ? said : null);
}
