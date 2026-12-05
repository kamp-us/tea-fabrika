import type { ReactNode } from "react";
import { type Moment, startAt } from "./store.ts";
import { TicketWindow, TraceWindow, TrackerWindow, WhoWindow } from "./windows.tsx";

// The tryout's stand-in for the app's window list (src/window/windows.tsx): the shots script
// builds the desk's page with this file in that one's place, so the app's own bundle is untouched.
// A trace says which line feeds it: the ticket's (`tracker | ticket | trace`) or who's.

interface Known {
  readonly draw: (data: unknown, send: (msg: unknown) => void) => ReactNode;
}

const fromOf = (data: unknown): "ticket" | "who" =>
  typeof data === "object" && data !== null && "from" in data && data.from === "who" ? "who" : "ticket";

export const WINDOWS: ReadonlyMap<string, Known> = new Map<string, Known>([
  ["tracker", { draw: () => <TrackerWindow /> }],
  ["ticket", { draw: () => <TicketWindow /> }],
  ["trace", { draw: (data) => <TraceWindow from={fromOf(data)} /> }],
  ["who", { draw: () => <WhoWindow /> }],
]);

// The shots script starts the page on a moment, as a person who came to it would find it.
const start: unknown = Reflect.get(globalThis, "FAMILY_START");

if (typeof start === "object" && start !== null) {
  const s = start as { moment?: Moment; now?: number; answered?: number | null; ticket?: number; who?: string };
  startAt(s);
}
