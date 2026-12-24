// The connections between the processes "notes" and "brief". Each one is a Layer.
// The process "notes" runs `NotesU`, which is Notes with undo.
import { Layer } from "effect";

import { connect } from "./kernel.ts";
import { Brief } from "./programs/brief.ts";
import { NotesU } from "./programs/notes-undo.ts";

export const wiring = Layer.mergeAll(
  connect(
    { program: NotesU, process: "notes", event: "found" },
    { program: Brief, process: "brief", input: "heard" },
  ),
);
