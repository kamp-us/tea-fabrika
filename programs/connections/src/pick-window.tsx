import type {WindowProps} from "@kampus/fabrika-old";
import {useRef} from "react";
import {type Commands, copyLine, KeysLine, onKeys, TypedLine, useFocusHome} from "./kit.tsx";
import {SEES_WORDS} from "./manager.ts";
import type {pick} from "./pick.ts";

// The pick window: the places to pick, each row a check. Picking a row is the grant: no second yes
// or no (K2). Under the list, for the row the cursor is on, who will see what ask reads from it
// (K5), and after a press, what it did and the line that does the same, which `y` copies.

type Send = WindowProps<typeof pick>["send"];
type Places = Extract<WindowProps<typeof pick>["view"], {_tag: "places"}>;

const domId = (row: string) => `pk-${row.replace(/[^a-z0-9]/gi, "-")}`;

/** What the last press did, and its line: sans words, then the line as typed. */
export function Said(props: {
	readonly said: {readonly text: string; readonly line: string | null} | null;
}) {
	const {said} = props;
	return (
		<div className="cx-said" role="status">
			{said === null ? null : (
				<>
					<p>{said.text}</p>
					{said.line === null ? null : <TypedLine line={said.line} />}
				</>
			)}
		</div>
	);
}

function PlaceList({view, send}: {readonly view: Places; readonly send: Send}) {
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	const row = view.rows.find((r) => r.id === view.cursor);
	const press = (id: string, via: "key" | "click") => send({type: "press", value: {row: id, via}});
	const line = view.said?.line ?? null;
	const commands = {
		pick: {
			keys: [" ", "Enter"],
			word: row?.opens === true ? "open" : row?.granted === true ? "unpick" : "pick",
			run: () => row && press(row.id, "key"),
		},
		down: {
			keys: ["j", "ArrowDown"],
			word: "move",
			run: () => send({type: "move", value: {delta: 1}}),
		},
		up: {keys: ["k", "ArrowUp"], run: () => send({type: "move", value: {delta: -1}})},
		back: {
			keys: ["Escape", "h"],
			word: "back",
			can: view.repo !== null,
			run: () => send({type: "back", value: {via: "key"}}),
		},
		copy: {
			keys: ["y"],
			word: "copy line",
			can: line !== null,
			run: () => {
				if (line === null) return;
				if (copyLine(line)) send({type: "copied", value: {line, via: "key"}});
			},
		},
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	const where = view.repo ?? view.name;
	return (
		<section className="cx" aria-label="pick">
			<div className="cx-page">
				<header className="cx-head">
					{view.repo === null ? null : (
						<button
							type="button"
							className="pk-up"
							onClick={() => send({type: "back", value: {via: "click"}})}
						>
							{view.name}
						</button>
					)}
					<h1 className="cx-title">{where}</h1>
					<p className="cx-sub">
						Pick what ask may read. Signed in as {view.as}. {view.only}
					</p>
				</header>
				<div
					ref={home}
					className="cx-list"
					role="listbox"
					aria-label={`places in ${where}`}
					aria-multiselectable="true"
					aria-activedescendant={row === undefined ? undefined : domId(row.id)}
					tabIndex={0}
					onKeyDown={onKeys(commands)}
				>
					{view.rows.map((r) => (
						// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- APG listbox with aria-activedescendant: focus and keys stay on the listbox, an option takes only the pointer.
						<div
							key={r.id}
							id={domId(r.id)}
							role="option"
							aria-selected={r.granted}
							data-cursor={r.id === view.cursor}
							className="cx-row pk-row"
							onClick={() => press(r.id, "click")}
						>
							<span className="pk-mark" aria-hidden="true">
								{!r.opens && r.granted ? "✓" : ""}
							</span>
							<span className="cx-text">
								<span className="cx-name">{r.name}</span>
								<span className="cx-line">{r.detail}</span>
							</span>
							{r.opens ? (
								<span className="pk-opens" aria-hidden="true">
									›
								</span>
							) : null}
						</div>
					))}
				</div>
				{row === undefined || row.opens ? null : (
					<p className="cx-note">
						{SEES_WORDS[row.sees]} from {row.full}.
						{row.sees === "me" ? " Share one item to show the project." : ""}
					</p>
				)}
				<Said said={view.said} />
			</div>
			<KeysLine commands={commands} />
		</section>
	);
}

/** Nothing to pick yet: the line that brings an account here. */
function Waiting(props: {
	readonly title: string;
	readonly text: string;
	readonly line: string;
	readonly send: Send;
}) {
	const home = useRef<HTMLElement>(null);
	useFocusHome(home);
	const commands = {
		quit: {keys: ["q"], word: "quit", run: () => props.send({type: "quit", value: null})},
	} satisfies Commands;
	return (
		<section className="cx" aria-label="pick">
			<article
				ref={home}
				className="cx-page"
				aria-label="pick"
				// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the page takes the window's one key: q.
				tabIndex={0}
				onKeyDown={onKeys(commands)}
			>
				<header className="cx-head">
					<h1 className="cx-title">{props.title}</h1>
					<p className="cx-sub">{props.text}</p>
				</header>
				<TypedLine line={props.line} />
			</article>
			<KeysLine commands={commands} />
		</section>
	);
}

export function PickWindow({view, send}: WindowProps<typeof pick>) {
	switch (view._tag) {
		case "empty":
			return (
				<Waiting
					title="Waiting for an account"
					text="pick shows the places of the account connect sends down the pipe, as in:"
					line={view.line}
					send={send}
				/>
			);
		case "none":
			return (
				<Waiting
					title={view.name}
					text={`This study has no fake ${view.name}, so there is nothing to pick yet.`}
					line="grants"
					send={send}
				/>
			);
		case "signIn":
			return (
				<Waiting
					title={`${view.name} is not connected`}
					text="Sign in first, then the places show here. Run:"
					line={view.line}
					send={send}
				/>
			);
		case "places":
			return <PlaceList key={`${view.tool}/${view.repo ?? ""}`} view={view} send={send} />;
	}
}
