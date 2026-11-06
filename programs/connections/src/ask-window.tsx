import type {WindowProps} from "@kampus/fabrika-old";
import {Button} from "@manti-ui/react";
import {useRef} from "react";
import type {ask} from "./ask.ts";
import {type Commands, copyLine, KeysLine, onKeys, TypedLine, useFocusHome} from "./kit.tsx";

// The ask window: the question, the answer from what it may read, and, where a source is missing,
// a line in the answer's own place that says what would be there, the line that connects it, and
// Copy line. Each paragraph read from a private place says only you see it (K5).

export function AskWindow({view, send}: WindowProps<typeof ask>) {
	const home = useRef<HTMLElement>(null);
	useFocusHome(home);
	const missing = view.sources.filter((s) => !s.read && s.fix !== null);
	const copy = (line: string, via: "key" | "click") => {
		if (copyLine(line)) send({type: "copied", value: {line, via}});
	};
	const first = missing[0]?.fix ?? null;
	const commands = {
		copy: {
			keys: ["y"],
			word: "copy line",
			can: first !== null,
			run: () => first !== null && copy(first, "key"),
		},
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	return (
		<section className="cx" aria-label="ask">
			<article
				ref={home}
				className="cx-page"
				aria-label="answer"
				// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the answer takes the window's keys: y and q.
				tabIndex={0}
				onKeyDown={onKeys(commands)}
			>
				<header className="cx-head">
					<h1 className="cx-title">{view.question}</h1>
				</header>
				<div className="ak-answer">
					{view.answer.map((a) => (
						<p key={a.cites}>
							{a.says}{" "}
							<span className="ak-cites">
								{a.cites.split(", ").map((c) => (
									<span key={c} className="ak-cite">
										{c}
									</span>
								))}
							</span>
							{a.sees === "me" ? <span className="ak-only">· Only you see this</span> : null}
						</p>
					))}
					{missing.map((s) => (
						<div key={s.tool} className="ak-missing">
							<p>
								{s.name} would show here. {s.line}. Run:
							</p>
							<div className="ak-fix">
								<TypedLine line={s.fix ?? ""} />
								<Button
									variant="tertiary"
									size="sm"
									className="cx-act"
									tabIndex={-1}
									onClick={() => {
										copy(s.fix ?? "", "click");
										home.current?.focus();
									}}
								>
									Copy line
								</Button>
							</div>
						</div>
					))}
				</div>
				<div className="cx-said" role="status">
					{view.said === null ? null : <p>{view.said}</p>}
				</div>
				<h2 className="cx-group">Read from</h2>
				<ul className="ak-sources">
					{view.sources.map((s) => (
						<li key={s.tool}>
							<span className="cx-name">{s.name}</span>
							<span className="cx-line">{s.line}</span>
						</li>
					))}
				</ul>
			</article>
			<KeysLine commands={commands} />
		</section>
	);
}
