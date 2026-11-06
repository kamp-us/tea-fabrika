import type {WindowProps} from "@kampus/fabrika-old";
import {useRef} from "react";
import type {installed, Row} from "./installed.ts";
import {type Commands, KeysLine, onKeys, useFocusHome} from "./kit.tsx";

// The installed window: All programs, then one row per program with what it reads now, as
// Android's app list sits under its permission manager. A listbox: focus stays on the list, the
// selected row is aria-activedescendant, drawn as a full-row fill. It holds no state.

const domId = (row: string) => `in-${row.replace(/[^a-z0-9]/gi, "-")}`;

export function InstalledWindow({view, send}: WindowProps<typeof installed>) {
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	const choose = (row: string, via: "key" | "click") => send({type: "choose", value: {row, via}});
	const commands = {
		choose: {keys: ["Enter"], word: "show its reads", run: () => choose(view.selected, "key")},
		down: {
			keys: ["j", "ArrowDown"],
			word: "move",
			run: () => send({type: "move", value: {delta: 1}}),
		},
		up: {keys: ["k", "ArrowUp"], run: () => send({type: "move", value: {delta: -1}})},
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	const item = (r: Row) => (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- APG listbox with aria-activedescendant: focus and keys stay on the listbox, an option takes only the pointer.
		<div
			key={r.id}
			id={domId(r.id)}
			role="option"
			aria-selected={r.id === view.selected}
			className="cx-row"
			onClick={() => choose(r.id, "click")}
		>
			<span className="cx-text">
				<span className="cx-name">{r.name}</span>
				<span className="cx-line">{r.line}</span>
			</span>
		</div>
	);
	return (
		<section className="cx" aria-label="installed">
			<div className="cx-page">
				<header className="cx-head">
					<h1 className="cx-title">Programs</h1>
					<p className="cx-sub">Choose one to see what it may read.</p>
				</header>
				<div
					ref={home}
					className="cx-list"
					role="listbox"
					aria-label="programs"
					aria-activedescendant={domId(view.selected)}
					tabIndex={0}
					onKeyDown={onKeys(commands)}
				>
					{item(view.all)}
					<p id="in-installed" className="cx-group">
						Installed
					</p>
					<div role="group" aria-labelledby="in-installed">
						{view.rows.map(item)}
					</div>
				</div>
			</div>
			<KeysLine commands={commands} />
		</section>
	);
}
