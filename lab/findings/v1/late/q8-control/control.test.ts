// Control for question 8. No lab code, no Effect, no history kernel.
// A plain list of steps. Each step that sent work outside carries no way back.
// Undo may only answer "undone" when it has a way back and runs it.
import { expect, test } from "vitest";

type Step =
  | { readonly name: string; readonly back: () => void }
  | { readonly name: string; readonly asked: true };

type UndoAnswer =
  | { readonly said: "undone"; readonly name: string }
  | { readonly said: "blocked"; readonly why: "asked"; readonly name: string }
  | { readonly said: "empty" };

const make = () => {
  const sent: Array<string> = []; // made-up recorder, sends nothing
  const state = { label: "", job: "none" as "none" | "running" };
  const steps: Array<Step> = [];

  const label = (next: string) => {
    const before = state.label;
    state.label = next;
    steps.push({ name: "label", back: () => void (state.label = before) });
  };
  const start = (job: string) => {
    sent.push(job); // the work has left the process
    state.job = "running";
    steps.push({ name: "start", asked: true });
  };
  const undo = (): UndoAnswer => {
    const top = steps.at(-1);
    if (top === undefined) return { said: "empty" };
    if ("asked" in top) return { said: "blocked", why: "asked", name: top.name };
    steps.pop();
    top.back();
    return { said: "undone", name: top.name };
  };
  return { sent, state, steps, label, start, undo };
};

test("undo of a start that ran outside says blocked, and the recorder keeps its one send", () => {
  const p = make();
  p.start("deploy-1");
  expect(p.undo()).toEqual({ said: "blocked", why: "asked", name: "start" });
  expect(p.undo()).toEqual({ said: "blocked", why: "asked", name: "start" }); // asking twice changes nothing
  expect(p.sent).toEqual(["deploy-1"]);
  expect(p.state.job).toBe("running");
  expect(p.steps.length).toBe(1);
});

test("undo of a local label after the start says undone for the label only", () => {
  const p = make();
  p.start("deploy-1");
  p.label("blue");
  expect(p.undo()).toEqual({ said: "undone", name: "label" });
  expect(p.state.label).toBe("");
  expect(p.undo()).toEqual({ said: "blocked", why: "asked", name: "start" });
  expect(p.sent).toEqual(["deploy-1"]);
});

test("over every order of 4 moves, no undo answer says undone for a step that sent work outside", () => {
  const moves = ["start", "label", "undo"] as const;
  let runs = 0;
  let undone = 0;
  let blocked = 0;
  const walk = (script: ReadonlyArray<(typeof moves)[number]>) => {
    if (script.length === 4) {
      const p = make();
      let n = 0;
      for (const m of script) {
        if (m === "start") p.start(`job-${n++}`);
        else if (m === "label") p.label(`l-${n++}`);
        else {
          const before = p.sent.length;
          const a = p.undo();
          if (a.said === "undone") {
            undone++;
            expect(a.name).toBe("label");
          }
          if (a.said === "blocked") blocked++;
          expect(p.sent.length).toBe(before); // undo never touches what was sent
        }
      }
      runs++;
      return;
    }
    for (const m of moves) walk([...script, m]);
  };
  walk([]);
  expect(runs).toBe(81);
  expect(undone).toBeGreaterThan(0);
  expect(blocked).toBeGreaterThan(0);
  console.log(JSON.stringify({ runs, undone, blocked }));
});
