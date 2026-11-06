import type {WindowProps} from "@kampus/fabrika-old";
import {Button} from "@manti-ui/react";
import {useRef} from "react";
import type {grants} from "./grants.ts";
import {type Commands, copyLine, KeysLine, onKeys, TypedLine, useFocusHome} from "./kit.tsx";
import {lineFor} from "./lines.ts";
import {Said} from "./pick-window.tsx";

// The grants window: a group per signed-in tool, a row per grant, as Linear's "Connected accounts"
// lists one row per account. A listbox: focus stays on the list, the selected row is
// aria-activedescendant, drawn as a full-row fill. Each row's one action is Remove; the line that
// does the same is `revoke --grant g2`, which `y` copies.

const domId = (row: string) => `gr-${row.replace(/[^a-z0-9]/gi, "-")}`;

export function GrantsWindow({view, send}: WindowProps<typeof grants>) {
	const home = useRef<HTMLDivElement>(null);
	useFocusHome(home);
	const rows = view.groups.flatMap((g) => g.rows);
	const row = rows.find((r) => r.id === view.selected);
	const remove = (id: string, via: "key" | "click") =>
		send({type: "remove", value: {row: id, via}});
	const commands = {
		down: {
			keys: ["j", "ArrowDown"],
			word: "move",
			can: rows.length > 0,
			run: () => send({type: "move", value: {delta: 1}}),
		},
		up: {
			keys: ["k", "ArrowUp"],
			can: rows.length > 0,
			run: () => send({type: "move", value: {delta: -1}}),
		},
		remove: {
			keys: ["d"],
			word: "remove",
			can: row !== undefined,
			run: () => row && remove(row.id, "key"),
		},
		send: {
			keys: ["Enter"],
			word: "send on",
			can: row !== undefined,
			run: () => row && send({type: "send", value: {row: row.id, via: "key"}}),
		},
		copy: {
			keys: ["y"],
			word: "copy line",
			can: row !== undefined,
			run: () => {
				if (row === undefined) return;
				const line = lineFor.revoke(row.id);
				if (copyLine(line)) send({type: "copied", value: {line, via: "key"}});
			},
		},
		quit: {keys: ["q"], word: "quit", run: () => send({type: "quit", value: null})},
	} satisfies Commands;
	return (
		<section className="cx" aria-label="grants">
			<div className="cx-page">
				<header className="cx-head">
					<h1 className="cx-title">Grants</h1>
					<p className="cx-sub">
						What each program may read, with your own login, and who sees what it reads.
					</p>
				</header>
				<div
					ref={home}
					className="cx-list"
					role="listbox"
					aria-label="grants"
					aria-activedescendant={row === undefined ? undefined : domId(row.id)}
					tabIndex={0}
					onKeyDown={onKeys(commands)}
				>
					{view.groups.map((g) => (
						<div key={g.tool} role="group" aria-labelledby={`gr-${g.tool}`}>
							<p id={`gr-${g.tool}`} className="cx-group">
								{g.name} · signed in as {g.as}
							</p>
							{g.rows.map((r) => (
								// oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- APG listbox with aria-activedescendant: focus and keys stay on the listbox, an option takes only the pointer.
								<div
									key={r.id}
									id={domId(r.id)}
									role="option"
									aria-selected={r.id === view.selected}
									className="cx-row"
									onClick={() => send({type: "select", value: {row: r.id}})}
								>
									<span className="cx-text">
										<span className="cx-name">{r.name}</span>
										<span className="cx-line">{r.line}</span>
									</span>
									<Button
										variant="tertiary"
										size="sm"
										className="cx-act"
										tabIndex={-1}
										onClick={(e) => {
											e.stopPropagation();
											remove(r.id, "click");
											// The button goes with its row: focus stays on the list, not on the page.
											home.current?.focus();
										}}
									>
										Remove
									</Button>
								</div>
							))}
						</div>
					))}
				</div>
				{rows.length === 0 ? (
					<div className="gr-none">
						<p className="cx-empty">Nothing is granted. To pick what ask may read, run:</p>
						<TypedLine line={view.start} />
					</div>
				) : null}
				<Said said={view.said} />
			</div>
			<KeysLine commands={commands} />
		</section>
	);
}
