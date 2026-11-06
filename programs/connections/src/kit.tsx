import {Kbd} from "@manti-ui/react";
import {type KeyboardEvent, type RefObject, useEffect} from "react";

// What the three windows share: one `commands` table per window that gives both its keys and the
// keys line under it (G7: a key and its word cannot drift), and the focus home. Today's app has
// no kit for either, so this is the study's own, kept to two helpers.
//
//   const commands = {
//     down: {keys: ["j", "ArrowDown"], word: "move", run: () => move(1)},
//     choose: {keys: ["Enter"], word: "choose", run: choose},
//   } satisfies Commands;
//   <div onKeyDown={onKeys(commands)}> ... <KeysLine commands={commands} />

export interface Command {
	readonly keys: readonly string[];
	/** The word on the keys line. A command with no word is on no line: its key is the pair's. */
	readonly word?: string;
	readonly run: () => void;
	/** `false`: it does nothing here, so its key is not taken and its word is not shown. */
	readonly can?: boolean;
}
export type Commands = Readonly<Record<string, Command>>;

/** The key handler: the first command whose keys hold the pressed key, unless a modifier is down. */
export const onKeys = (commands: Commands) => (e: KeyboardEvent) => {
	if (e.metaKey || e.ctrlKey || e.altKey) return;
	const hit = Object.values(commands).find((c) => c.can !== false && c.keys.includes(e.key));
	if (hit === undefined) return;
	e.preventDefault();
	hit.run();
};

const CAP: Readonly<Record<string, string>> = {
	Enter: "↵",
	Escape: "Esc",
	ArrowDown: "↓",
	ArrowUp: "↑",
	" ": "Space",
};

/** The keys line: each command's first key, and the next one's when it has no word of its own. */
export function KeysLine({commands}: {readonly commands: Commands}) {
	const shown = Object.entries(commands).filter(([, c]) => c.can !== false);
	return (
		<footer className="cx-keys" aria-label="keys">
			{shown.map(([name, c], i) => {
				const next = shown[i + 1]?.[1];
				if (c.word === undefined) return null;
				const pair = next !== undefined && next.word === undefined ? next : undefined;
				return (
					<span key={name} className="cx-key">
						<Kbd>{CAP[c.keys[0] ?? ""] ?? c.keys[0]}</Kbd>
						{pair === undefined ? null : <Kbd>{CAP[pair.keys[0] ?? ""] ?? pair.keys[0]}</Kbd>}
						{c.word}
					</span>
				);
			})}
		</footer>
	);
}

/**
 * The tile's focus lands on the app's `main[data-view]`, not inside the window. When it does,
 * hand it to `home`, the window's own place for keys, so a key works after `C-b h` with no click.
 * `back` (design 2): on coming in, the element marked `data-back` with that name takes it first,
 * so a sheet that closes hands focus back to where it was opened.
 */
export const useFocusHome = (home: RefObject<HTMLElement | null>, back: string | null = null) => {
	useEffect(() => {
		const view = home.current?.closest<HTMLElement>("[data-view]");
		if (view === null || view === undefined) return;
		const take = (e: FocusEvent) => {
			if (e.target === view) home.current?.focus();
		};
		view.addEventListener("focus", take);
		// On coming in, or after the window's own content changed under the focus (a sign-in gone,
		// a folder list opened), take it back: only in the tile the desk has focused.
		// The desk leaves focus in the tile's terminal when a run covers it, so that counts as lost too.
		const active = document.activeElement;
		const tile = view.closest("[data-tile]");
		const lost =
			active === view ||
			active === document.body ||
			(active !== null && tile?.contains(active) === true && !view.contains(active));
		if (lost && tile?.getAttribute("aria-current") === "true") {
			const first = back === null ? null : view.querySelector<HTMLElement>(`[data-back="${back}"]`);
			(first ?? home.current)?.focus();
		}
		return () => view.removeEventListener("focus", take);
	}, [home, back]);
};
