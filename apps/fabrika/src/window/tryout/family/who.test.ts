import { listed, Shell } from "@kampus/fabrika-old";
import { ticket } from "@tea-fabrika/ticket";
import { trace } from "@tea-fabrika/trace";
import { tracker } from "@tea-fabrika/tracker";
import { Layer } from "effect";
import { describe, expect, it } from "vitest";
import { who } from "./who.ts";

// The new source fits today's pipes, by tsh's own check: no line runs, so no service is given.
const list = Shell.programList([
  listed(tracker, Layer.empty as never),
  listed(ticket, Layer.empty as never),
  listed(trace, Layer.empty as never),
  listed(who, Layer.empty),
]);

/** The input a line feeds into `program`, as the shell's fit check wires it. */
const fedInto = (text: string, program: string) => {
  const parsed = Shell.parse(text);

  if (parsed.kind !== "parsed" || parsed.statements[0]?.kind !== "run") {
    throw new Error(text);
  }

  const checked = Shell.check(parsed.statements[0].pipeline, list, text);

  if (checked.kind !== "line") {
    throw new Error(`${text}: ${JSON.stringify(checked)}`);
  }

  return checked.line.stages.find((stage) => stage.entry.program.name === program)?.fed;
};

describe("who", () => {
  it("sends trace a ticket, on trace's typed `ticket` input, never `any`", () => {
    expect(fedInto("who | trace", "trace")).toBe("ticket");
  });

  it("joins the ticket's line as the tracker does", () => {
    expect(fedInto("who | ticket | trace", "ticket")).toBe("ticket");
    expect(fedInto("who | ticket | trace", "trace")).toBe("ticket");
    expect(fedInto("tracker | ticket | trace", "trace")).toBe("ticket");
  });
});
