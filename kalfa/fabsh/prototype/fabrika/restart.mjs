// A disposable, process-local driver for the research model. The file contains
// only its JSON project state. No external process or provider is controlled.
import { existsSync, readFileSync, renameSync, writeFileSync, writeSync } from "node:fs";

import { createProject, execute } from "./lab.mjs";

const [file, runId, checkpoint] = process.argv.slice(2);
if (!file || !runId) throw new Error("Usage: node restart.mjs <snapshot> <run-id> [checkpoint]");

const db = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : createProject();

function save() {
  const next = file + ".next";
  writeFileSync(next, JSON.stringify(db), { flush: true });
  renameSync(next, file);
}

function print(value) {
  writeSync(1, JSON.stringify(value) + "\n");
}

const result = execute(db, runId, {
  onSave(label, id) {
    save();
    if (label === checkpoint) {
      print({ checkpoint: label, id });
      // Leave immediately after persisting. The next process starts with no
      // retained JavaScript objects, call stack or pending native callbacks.
      process.exit(0);
    }
  },
});
save();
if (checkpoint) throw new Error("Checkpoint not reached: " + checkpoint);
print(result);
