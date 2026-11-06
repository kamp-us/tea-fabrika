import type {WindowProps} from "@kampus/fabrika-old";
import {Button} from "@manti-ui/react";
import {useRef} from "react";
import type {connections, Row} from "./index.ts";
import {type Commands, KeysLine, onKeys, useFocusHome} from "./kit.tsx";

// The connections window: one list, a row per tool and a row per grant under it, as Linear's
// "Connected accounts" lists one row per account. A listbox: focus stays on the list, the
// selected row is aria-activedescendant, drawn as a full-row fill. It holds no state.

const domId = (row: string) => `cx-${row.replace(/[^a-z0-9]/gi, "-")}`;

function RowItem(props: {
	readonly row: Row;
	readonly on: boolean;
	readonly choose: () => void;
	readonly remove: () => void;
	readonly home: () => void;
}) {
	const {row, on} = props;
	const removable = row._tag === "grant" || row.connected;
	return (
		// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- APG listbox with aria-activedescendant: focus and keys stay on the listbox, an option takes only the pointer.
		<div
			id={domId(row.id)}
			role="option"
			aria-selected={on}
			className={`cx-row cx-${row._tag}`}
			onClick={props.choose}
		>
			<span className="cx-text">
				<span className="cx-name">{row.name}</span>
				<span className="cx-line">{row.line}</span>
			</span>
			{removable ? (
				<Button
					variant="tertiary"
					size="sm"
					className="cx-act"
					tabIndex={-1}
					onClick={(e) => {
						e.stopPropagation();
						props.remove();
						// The button goes with its row: focus stays on the list, not on the page.
						props.home();
					}}
				>
					{row._tag === "grant" ? "Remove" : "Disconnect"}
				</Button>
			) : null}
		</div>
	);
}

export function ConnectionsWindow({view, send}: WindowProps<typeof connections>) {
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	const at = view.rows.findIndex((r) => r.id === view.selected);
	const row = view.rows[at];
	const choose = (id: string, via: "key" | "click") =>
		send({type: "choose", value: {row: id, via}});
	const remove = (id: string, via: "key" | "click") =>
		send({type: "remove", value: {row: id, via}});
	const removable = row !== undefined && (row._tag === "grant" || row.connected);
	const commands = {
		choose: {keys: ["Enter"], word: "open", run: () => row && choose(row.id, "key")},
		down: {
			keys: ["j", "ArrowDown"],
			word: "move",
			run: () => send({type: "move", value: {delta: 1}}),
		},
		up: {keys: ["k", "ArrowUp"], run: () => send({type: "move", value: {delta: -1}})},
		remove: {
			keys: ["d"],
			word: row?._tag === "grant" ? "remove" : "disconnect",
			can: removable,
			run: () => row && remove(row.id, "key"),
		},
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	const main = view.rows.filter((r) => !(r._tag === "tool" && r.more));
	const more = view.rows.filter((r) => r._tag === "tool" && r.more);
	const item = (r: Row) => (
		<RowItem
			key={r.id}
			row={r}
			on={r.id === view.selected}
			choose={() => choose(r.id, "click")}
			remove={() => remove(r.id, "click")}
			home={() => home.current?.focus()}
		/>
	);
	return (
		<section className="cx" aria-label="connections">
			<div className="cx-page">
				<header className="cx-head">
					<h1 className="cx-title">Connections</h1>
					<p className="cx-sub">
						What your programs may read, with your own login. What it reads stays yours until you
						share it.
					</p>
				</header>
				<div
					ref={home}
					className="cx-list"
					role="listbox"
					aria-label="tools and grants"
					aria-activedescendant={row === undefined ? undefined : domId(row.id)}
					tabIndex={0}
					onKeyDown={onKeys(commands)}
				>
					<div role="group" aria-label="Linear and GitHub">
						{main.map(item)}
					</div>
					<p id="cx-more" className="cx-group">
						More tools
					</p>
					<div role="group" aria-labelledby="cx-more">
						{more.map(item)}
					</div>
				</div>
				<p className="cx-said" role="status">
					{view.said ?? ""}
				</p>
			</div>
			<KeysLine commands={commands} />
		</section>
	);
}
