import { Button, Heading, Text, Textarea } from "@manti-ui/react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import type { Question } from "../declare.ts";
import { LandingRun } from "./answers.ts";
import { compileScenario, scenarios } from "./scenarios.ts";
import { StuckApp } from "./stuck.tsx";

const checked = (result: ReturnType<typeof compileScenario>["result"]) =>
  !result.diagnostics.some((item) => item.level === "error");

function Route({ question }: { question: Question }) {
  return (
    <div className="evidence">
      <Text emphasis="muted" size="sm">
        {question.id.endsWith(":then")
          ? "Reply after then."
          : question.site.includes("then ->")
            ? "Reply before then."
            : "Reply supplied by a person."}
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
    </div>
  );
}

const comparison = [2, 3, 1, 0, 4].map((index) => {
  const scenario = scenarios[index]!;
  const compilation = compileScenario(scenario, scenario.source);
  const { result } = compilation;
  const edge = result.data.edges.find(
    (item) => item.from === "reviewer" && item.event === "changes",
  );
  const run = new LandingRun(scenario, scenario.source, compilation);
  const reviews = Array.from({ length: 4 }, () => {
    if (run.snapshot.ended) return { text: "Ended", fallback: false };
    const before = run.snapshot;
    const next = run.review();
    const text = next.ended
      ? "Stop"
      : next.question
        ? "Ask"
        : next.automaticFixes > before.automaticFixes
          ? "Auto"
          : "Unavailable";
    const route = next.question?.question.routes[0];
    if (next.question && route) run.answer(next.question.id, route.name, "Test reply");
    return { text, fallback: next.fallback };
  });
  return { index, scenario, line: edge?.text ?? "Unavailable", reviews };
});

function Comparison({ selected, choose }: { selected: number; choose: (index: number) => void }) {
  return (
    <section aria-labelledby="comparison-title" className="comparison">
      <Heading level={2} size="lg/semibold" id="comparison-title">
        Four requests for changes
      </Heading>
      <Text size="sm" emphasis="muted">
        Auto sends Scout’s notes. Ask waits for yours. “then” marks the branch after two uses.
        Select a line to try the original example.
      </Text>
      <table aria-labelledby="comparison-title" role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">
              Review edge in land.fab
            </th>
            {[1, 2, 3, 4].map((n) => (
              <th role="columnheader" scope="col" key={n} aria-label={`Review ${n}`}>
                <span className="review-word">Review </span>
                {n}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {comparison.map(({ index, scenario, line, reviews }) => (
            <tr role="row" key={index} className={selected === index ? "selected-example" : ""}>
              <th role="rowheader" scope="row">
                <Button
                  variant="tertiary"
                  size="sm"
                  aria-pressed={selected === index}
                  onClick={() => choose(index)}
                >
                  <span className="comparison-choice">
                    <span>
                      {scenario.label}
                      {selected === index ? " • Selected" : ""}
                    </span>
                    <code>
                      {line.split(/(max \d+| then -> .*)/).map((part, i) =>
                        part.startsWith("max ") ? (
                          <span className="limit-text" key={i}>
                            {part}
                          </span>
                        ) : part.startsWith(" then -> ") ? (
                          <span key={i}>
                            {" "}
                            <wbr />
                            <span className="then-text">{part.slice(1)}</span>
                          </span>
                        ) : (
                          part
                        ),
                      )}
                    </code>
                  </span>
                </Button>
              </th>
              {reviews.map(({ text, fallback }, i) => (
                <td role="cell" key={i}>
                  {text}
                  {fallback && <small>then</small>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const reviewNotes = [
  "Keep the Help label and point it to /support.",
  "Give the Help link a keyboard focus outline.",
  "Make the Help text wrap at narrow widths.",
  "Check the Help link in forced colors.",
];

function Example({ run, restart }: { run: LandingRun; restart: () => void }) {
  const [snapshot, setSnapshot] = useState(run.snapshot);
  const [notes, setNotes] = useState("");
  const replyEditor = useRef<HTMLTextAreaElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const restartButton = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState("");
  const [previous, setPrevious] = useState<{ id: string; name: string; notes: string } | null>(
    null,
  );
  const waiting = snapshot.question;
  const route = waiting?.question.routes[0];
  const review = () => {
    const suggested = reviewNotes[Math.min(snapshot.reviewCount, reviewNotes.length - 1)]!;
    const next = run.review(suggested);
    if (next.question) setNotes(suggested);
    setSnapshot(next);
    setMessage(
      next.question
        ? `Review ${next.reviewCount}: question open. Enter your reply.`
        : next.automaticFixes > snapshot.automaticFixes
          ? `Review ${next.reviewCount}: automatic fix ${next.automaticFixes} sent.`
          : (next.log.at(-1) ?? "No review was sent."),
    );
    if (next.question) requestAnimationFrame(() => replyEditor.current?.focus());
    if (next.ended) requestAnimationFrame(() => restartButton.current?.focus());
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
      {!snapshot.supported && (
        <Text>
          Simulation supports one review changes edge, a build fix destination or an ending, and a
          limit without a reset. You can still inspect the compiled source.
        </Text>
      )}
      <dl className="counts">
        <div>
          <dt>Reviews</dt>
          <dd>{snapshot.reviewCount}</dd>
        </div>
        <div>
          <dt>Automatic fixes</dt>
          <dd>{snapshot.automaticFixes}</dd>
        </div>
        {snapshot.cap !== null && (
          <div>
            <dt>Limit used</dt>
            <dd>
              {snapshot.primaryUses} / {snapshot.cap}
            </dd>
          </div>
        )}
        <div>
          <dt>Human fixes</dt>
          <dd>{snapshot.humanFixes}</dd>
        </div>
      </dl>
      <div className="actions">
        <Button
          id="request-changes"
          ref={reviewButton}
          variant="secondary"
          onClick={review}
          disabled={Boolean(waiting) || snapshot.ended || !snapshot.supported}
        >
          Request changes
        </Button>
        <Button
          variant="tertiary"
          ref={restartButton}
          onClick={() => {
            restart();
            requestAnimationFrame(() => document.getElementById("request-changes")?.focus());
          }}
        >
          Restart simulation
        </Button>
      </div>
      {snapshot.reviewCount > 0 && (
        <Text size="sm">
          {snapshot.ended
            ? "Run ended."
            : snapshot.fallback
              ? "Using the then branch."
              : "Using the first branch."}
        </Text>
      )}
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
                <nav aria-label="Prototype examples">
                  <a href="#stuck">Builder stuck examples</a>
                </nav>
                <Heading level={1} size="2xl/semibold" tabIndex={-1}>
                  When does land ask for a fix?
                </Heading>
                <Text emphasis="muted">
                  Scout asks for changes. Try sending your own notes to Forge.
                </Text>
              </div>
              <div className="experiment">
                <div className="example-picker">
                  <Comparison selected={selected} choose={choose} />
                  <details className="secondary-examples">
                    <summary>Other compiler examples</summary>
                    <div className="actions">
                      {scenarios.slice(5).map((item, offset) => (
                        <Button
                          key={item.label}
                          variant="tertiary"
                          aria-pressed={selected === offset + 5}
                          onClick={() => choose(offset + 5)}
                        >
                          {item.label}
                          {selected === offset + 5 ? " • Selected" : ""}
                        </Button>
                      ))}
                    </div>
                  </details>
                </div>
                <div className="experiment-run">
                  <Text className="scenario-note">
                    {dirty
                      ? "Source changed. Compile it to check the edited example."
                      : source !== scenario.source
                        ? "Edited source. The result and simulation below use this version."
                        : scenario.note}
                  </Text>
                  {!dirty && ok && (
                    <Example key={generation} run={run} restart={() => perform(selected, source)} />
                  )}
                </div>
              </div>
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
function Prototype() {
  const [review, setReview] = useState(window.location.hash === "#review");
  const navigated = useRef(false);
  useEffect(() => {
    const sync = () => {
      navigated.current = true;
      setReview(window.location.hash === "#review");
    };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    if (navigated.current) document.querySelector<HTMLElement>(".program h1")?.focus();
  }, [review]);
  return review ? <App /> : <StuckApp />;
}
createRoot(root).render(<Prototype />);
