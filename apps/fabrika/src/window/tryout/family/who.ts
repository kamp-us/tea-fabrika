import { defineProgram, input, output } from "@kampus/fabrika-old";
import { TicketNumber } from "@kampus/pipeline/tickets/ticket";
import { Effect, Schema } from "effect";

// `who`, the one new program of round 3, declared only: its ports, so tsh's own fit check can say
// which lines it joins. Everyone at work (people, agents, programs, connectors), one signed state
// line each; a pick sends that row's ticket on `ticket`, the tracker's own output and type. So
// `who | trace` wires into trace's `ticket` input and `who | ticket | trace` runs as the tracker's
// line does. A working name, not the owner's pick. Its window is windows.tsx's WhoWindow.

export const who = defineProgram({
  name: "who",
  description: "Everyone at work, one signed state line each. A pick sends that row's ticket. It has a window.",
  inputs: { quit: input(Schema.Null, "Stop.") },
  outputs: {
    ticket: output(
      TicketNumber,
      "The ticket the picked row's work is on, by its number: sent each time the pick changes, as the tracker sends.",
    ),
  },
  main: () => Effect.never,
});
