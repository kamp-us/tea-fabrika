import { Button, Heading, RadioGroup, Text, Textarea } from "@manti-ui/react";
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import type { Question } from "../declare.ts";
import { LandingRun } from "./answers.ts";
import { compileScenario, scenarios } from "./scenarios.ts";

const checked = (result: ReturnType<typeof compileScenario>["result"]) =>
  !result.diagnostics.some((item) => item.level === "error");

function Route({ question }: { question: Question }) {
  return (
    <section aria-label="Question evidence" className="evidence">
      <Text emphasis="muted" size="sm">
        Reply supplied by a person.
      </Text>
      {!question.routes.length && (
        <Text>
          Required destination{" "}
          <code>
            @{question.target.to}.{question.target.input}
          </code>
        </Text>
      )}
      {!question.routes.length && <Text>No declared public input reaches this destination.</Text>}
      {question.routes.map((route) => (
        <div className="route" key={route.name}>
          <Text size="base/medium">
            <code>
              {[
                "@" + (question.id.includes("/") ? "outer" : "t7") + " " + route.name,
                ...route.hops.map((hop) => `@${hop.to}.${hop.input}`),
              ].join(" → ")}
            </code>
          </Text>
          {Object.entries(route.fields).map(([name, type]) => (
            <Text size="sm" emphasis="muted" key={name}>
              {name}: {type.kind}
            </Text>
          ))}
        </div>
      ))}
    </section>
  );
}

function Example({ run }: { run: LandingRun }) {
  const [snapshot, setSnapshot] = useState(run.snapshot);
  const [notes, setNotes] = useState("Keep the Help label and point it to /support.");
  const replyEditor = useRef<HTMLTextAreaElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState("");
  const [previous, setPrevious] = useState<{ id: string; name: string; notes: string } | null>(
    null,
  );
  const waiting = snapshot.question;
  const route = waiting?.question.routes[0];
  const review = () => {
    const next = run.review();
    setSnapshot(next);
    setMessage(
      next.question
        ? `Review ${next.reviewCount}: question open. Enter your reply.`
        : next.automaticFixes > snapshot.automaticFixes
          ? `Review ${next.reviewCount}: automatic fix ${next.automaticFixes} sent.`
          : (next.log.at(-1) ?? "No review was sent."),
    );
    if (next.question) requestAnimationFrame(() => replyEditor.current?.focus());
    setPrevious(null);
  };
  const answer = (id: string, name: string, value: string) => {
    const response = run.answer(id, name, value);
    setSnapshot(response.snapshot);
    setMessage(response.message);
    if (response.ok) {
      setPrevious({ id, name, notes: value });
      requestAnimationFrame(() => reviewButton.current?.focus());
    }
  };
  return (
    <section className="simulation" aria-labelledby="simulation-title">
      <div className="sectionhead">
        <Heading level={2} size="lg/semibold" id="simulation-title">
          Simulated review
        </Heading>
      </div>
      <dl className="counts">
        <div>
          <dt>Reviews</dt>
          <dd>{snapshot.reviewCount}</dd>
        </div>
        <div>
          <dt>Automatic fixes</dt>
          <dd>{snapshot.automaticFixes}</dd>
        </div>
        <div>
          <dt>Human fixes</dt>
          <dd>{snapshot.humanFixes}</dd>
        </div>
      </dl>
      <div className="actions">
        <Button ref={reviewButton} variant="secondary" onClick={review} disabled={Boolean(waiting)}>
          Request changes
        </Button>
      </div>
      {waiting && route && (
        <form
          className="question-form"
          onSubmit={(event) => {
            event.preventDefault();
            answer(waiting.id, route.name, notes);
          }}
        >
          <Heading level={3} size="base/medium">
            What should Forge change?
          </Heading>
          <Textarea
            ref={replyEditor}
            label={Object.keys(route.fields)
              .map((field) => (field === "notes" ? "Fix notes" : field))
              .join(", ")}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            fullWidth
            rows={2}
            required
          />
          <Button type="submit" variant="primary">
            Send {route.name}
          </Button>
        </form>
      )}
      {previous && (
        <Button
          variant="outline"
          onClick={() => answer(previous.id, previous.name, previous.notes)}
        >
          Resend the same reply
        </Button>
      )}
      <Text role="status" aria-live="polite">
        {message}
      </Text>
      {snapshot.log.length > 0 && (
        <details open={snapshot.reviewCount > 0 && !waiting}>
          <summary>Simulation log ({snapshot.log.length})</summary>
          <ol className="log" aria-label="Simulated events">
            {snapshot.log.map((entry, index) => (
              <li key={index}>{entry}</li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

function App() {
  const [selected, setSelected] = useState(0);
  const scenario = scenarios[selected]!;
  const [source, setSource] = useState(scenarios[0]!.source);
  const [compilation, setCompilation] = useState(() =>
    compileScenario(scenarios[0]!, scenarios[0]!.source),
  );
  const [generation, setGeneration] = useState(0);
  const [run, setRun] = useState(
    () => new LandingRun(scenarios[0]!, scenarios[0]!.source, compilation),
  );
  const [dirty, setDirty] = useState(false);
  const [edit, setEdit] = useState(false);
  const [notice, setNotice] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);
  const perform = (index: number, value: string) => {
    const next = scenarios[index]!;
    const compiled = compileScenario(next, value);
    setCompilation(compiled);
    setGeneration((n) => n + 1);
    setDirty(false);
    setRun(new LandingRun(next, value, compiled));
    setNotice(
      checked(compiled.result)
        ? "Compiled. Result updated."
        : `Compilation refused. ${compiled.result.diagnostics.find((item) => item.level === "error")?.message ?? "See diagnostics."}`,
    );
  };
  const choose = (index: number) => {
    setSelected(index);
    const next = scenarios[index]!;
    setSource(next.source);
    setEdit(false);
    perform(index, next.source);
  };
  const { result } = compilation;
  const ok = checked(result);
  return (
    <div className="frame">
      <header className="topbar">
        <span>tea-fabrika</span>
        <span>Tracker · Q16</span>
        <span>Offline prototype</span>
      </header>
      <main className="area window-area">
        <section
          className="tile focused"
          aria-label="Question compiler, prototype"
          aria-current="true"
        >
          <header className="titlebar">
            <span className="tile-mark" aria-hidden="true">
              •
            </span>
            <span className="tile-name">compiler</span>
            <span className="tile-state">{dirty ? "Edited" : ok ? "Compiled" : "Refused"}</span>
            <span className="tile-id">t1</span>
          </header>
          <div className="tile-body">
            <div className="program">
              <div className="intro">
                <Heading level={1} size="2xl/semibold">
                  When does land ask for a fix?
                </Heading>
                <Text emphasis="muted">
                  Scout asks for changes. Try sending your own notes to Forge.
                </Text>
              </div>
              <RadioGroup
                className="examples"
                label="Example"
                orientation="horizontal"
                variant="secondary"
                value={String(selected)}
                onValueChange={(value) => choose(Number(value))}
                items={scenarios.map((item, index) => ({
                  value: String(index),
                  label: index === 1 ? "After two fixes" : item.label,
                }))}
              />
              <Text className="scenario-note">
                {dirty
                  ? "Source changed. Compile it to check the edited example."
                  : source !== scenario.source
                    ? "Edited source. The result and simulation below use this version."
                    : scenario.note}
              </Text>
              <div className="columns">
                <div className="compiler-pane">
                  <div className="sectionhead">
                    <Heading level={2} size="lg/semibold">
                      {scenario.name}.fab{!edit ? " (excerpt)" : ""}
                    </Heading>
                    <Button
                      variant="tertiary"
                      size="sm"
                      aria-expanded={edit}
                      aria-controls="source-panel"
                      onClick={() => {
                        setEdit(!edit);
                        if (!edit) requestAnimationFrame(() => editor.current?.focus());
                      }}
                    >
                      {" "}
                      {edit ? "Hide source" : "Edit full source"}
                    </Button>
                  </div>
                  {!edit && (
                    <pre className="code source-preview">
                      {source
                        .split("\n")
                        .filter(
                          (line) =>
                            line.startsWith("from ") ||
                            line.startsWith("inputs ") ||
                            line.trimStart().startsWith("@reviewer: changes") ||
                            line.includes("then -> ?") ||
                            line.includes("land --ticket"),
                        )
                        .join("\n")}
                    </pre>
                  )}
                  <div id="source-panel" hidden={!edit}>
                    <Textarea
                      ref={editor}
                      label={`Edit ${scenario.name}.fab`}
                      value={source}
                      onChange={(event) => {
                        setSource(event.target.value);
                        setDirty(true);
                        run.invalidate();
                      }}
                      className="source-editor"
                      fullWidth
                      rows={17}
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                    />
                    <div className="actions">
                      <Button
                        variant={dirty ? "primary" : "secondary"}
                        onClick={() => perform(selected, source)}
                      >
                        Compile
                      </Button>
                      <Button
                        variant="tertiary"
                        onClick={() => {
                          setSource(scenario.source);
                          perform(selected, scenario.source);
                        }}
                      >
                        Restore example
                      </Button>
                    </div>
                  </div>
                  {!dirty && (
                    <details>
                      <summary>Inspect compiled data</summary>
                      <pre className="code json">{JSON.stringify(result, null, 2)}</pre>
                    </details>
                  )}
                  {!dirty && compilation.imported && (
                    <details>
                      <summary>Imported landing script result</summary>
                      <pre className="code json">
                        {JSON.stringify(compilation.imported, null, 2)}
                      </pre>
                    </details>
                  )}
                </div>
                <div className="source-pane">
                  <div className="sectionhead">
                    <Heading level={2} size="lg/semibold">
                      Compiler result
                    </Heading>
                    <Text size="sm" className={dirty ? "" : ok ? "done" : "stuck"}>
                      {dirty ? "Needs compilation" : ok ? "Accepted" : "Refused"}
                    </Text>
                  </div>
                  {dirty ? (
                    <Text>Compile the edited source to see its reply routes.</Text>
                  ) : (
                    <>
                      {result.diagnostics.length > 0 && (
                        <ul className="diagnostics" aria-label="Compiler diagnostics">
                          {result.diagnostics.map((item, index) => (
                            <li key={index}>
                              <Text size="base/medium">
                                {item.level === "error" ? "Error" : "Warning"}
                              </Text>{" "}
                              {item.message}
                            </li>
                          ))}
                        </ul>
                      )}
                      {result.questions.length ? (
                        result.questions.map((question) => (
                          <Route key={question.id} question={question} />
                        ))
                      ) : (
                        <Text emphasis="muted">No checked question was produced.</Text>
                      )}
                    </>
                  )}
                  {!dirty && ok && result.questions.some((q) => q.routes.length > 0) && (
                    <Example key={generation} run={run} />
                  )}
                </div>
              </div>
              <Text className="sr-only" role="status" aria-live="polite">
                {notice}
              </Text>
            </div>
          </div>
        </section>
      </main>
      <footer className="statusbar">
        <span>Prototype</span>
        <span className="end">offline</span>
      </footer>
    </div>
  );
}
const root = document.getElementById("root");
if (!root) throw new Error("Missing root");
createRoot(root).render(<App />);
