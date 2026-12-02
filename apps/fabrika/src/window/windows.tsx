import type { AnyProgram, View, WindowProps } from "@kampus/fabrika-old";
import { counter } from "@tea-fabrika/counter";
import { CounterWindow } from "@tea-fabrika/counter/window";
import { map } from "@tea-fabrika/map";
import { MapWindow } from "@tea-fabrika/map/window";
import { markdown } from "@tea-fabrika/markdown";
import { MarkdownWindow } from "@tea-fabrika/markdown/window";
import { ticket } from "@tea-fabrika/ticket";
import { TicketWindow } from "@tea-fabrika/ticket/window";
import { trace } from "@tea-fabrika/trace";
import { TraceWindow } from "@tea-fabrika/trace/window";
import { tracker } from "@tea-fabrika/tracker";
import { TrackerWindow } from "@tea-fabrika/tracker/window";
import type { Schema } from "effect";
import type { ReactNode } from "react";
import { reader } from "../messages.ts";
import { List, Ticket, Trace } from "./design-a/data.ts";
import { ListA } from "./design-a/list.tsx";
import { TicketA } from "./design-a/ticket.tsx";
import { TraceA } from "./design-a/trace.tsx";

// The windows the app knows, by program name: built into its bundle, for now.
// Each is drawn from its front's data only once
// that data reads by the program's own view schema; data that does not read is shown as refused,
// never handed to the window.

/** A program's window as the app holds it: its data read, then drawn, with the way to send. */
interface Known {
  readonly draw: (data: unknown, send: (msg: unknown) => void) => ReactNode;
}

/** A program with a view, as `defineProgram` types one. */
type Windowed = AnyProgram & { readonly view: View<any, any> };

const known = <P extends Windowed>(
  program: P,
  Window: (props: WindowProps<P>) => ReactNode,
): readonly [string, Known] => {
  const read = reader(program.view.data);
  return [
    program.name,
    {
      draw: (data, send) => {
        const got = read(data);
        return got.kind === "read" ? (
          <Window view={got.msg} send={send} />
        ) : (
          <p role="alert">
            refused what {program.name} sent its window: {got.why}
          </p>
        );
      },
    },
  ];
};

/** Design A's windows, for a look tryout: drawn only when the page's address says `?design=a`. */
const designA = <A, E>(
  program: string,
  schema: Schema.Codec<A, E>,
  Window: (props: { readonly view: A }) => ReactNode,
): readonly [string, Known] => {
  const read = reader(schema);
  return [
    program,
    {
      draw: (data) => {
        const got = read(data);
        return got.kind === "read" ? (
          <Window view={got.msg} />
        ) : (
          <p role="alert">
            refused what design A sent its {program}: {got.why}
          </p>
        );
      },
    },
  ];
};

const DESIGN_A = typeof location !== "undefined" && new URLSearchParams(location.search).get("design") === "a";

const TODAY: ReadonlyMap<string, Known> = new Map([
  known(counter, CounterWindow),
  known(tracker, TrackerWindow),
  known(ticket, TicketWindow),
  known(map, MapWindow),
  known(trace, TraceWindow),
  known(markdown, MarkdownWindow),
]);

export const WINDOWS: ReadonlyMap<string, Known> = DESIGN_A
  ? new Map([
      ...TODAY,
      designA("tracker", List, ListA),
      designA("ticket", Ticket, TicketA),
      designA("trace", Trace, TraceA),
    ])
  : TODAY;
