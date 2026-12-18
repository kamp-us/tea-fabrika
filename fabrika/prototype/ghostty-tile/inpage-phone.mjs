// Throwaway prototype. Makes the in-page copy usable on a phone, without touching view.mjs.
// view.mjs takes keys from "keydown" on the focusable #tile, which a soft keyboard does not give it (it reports key
// "Unidentified", code 229, and only opens for a real text field). So a hidden <textarea> sits inside #tile:
//   - a hardware key (or a soft key that reports itself properly) fires keydown on the textarea, which bubbles to #tile,
//     where view.mjs handles it and cancels it, so no input event follows. Nothing is sent twice.
//   - a soft key that reports 229 is kept away from view.mjs, and its text arrives as beforeinput / composition events.
//     We turn those into the same keydown events on #tile, so view.mjs encodes them the way it encodes a real key.
//   - the row of buttons (Tab, arrows, PgUp ...) does the same, one keydown per button.
const $ = (id) => document.getElementById(id);
const tile = $("tile");
const ta = $("inpage-input");
const row = $("inpage-keys");
const debug = $("inpage-debug");

// ---- one key, as view.mjs wants it ----
const press = (spec) => tile.dispatchEvent(new KeyboardEvent("keydown", { ...spec, bubbles: true, cancelable: true }));
const KEYS = {
  tab: { key: "Tab", code: "Tab" },
  "shift-tab": { key: "Tab", code: "Tab", shiftKey: true },
  esc: { key: "Escape", code: "Escape" },
  left: { key: "ArrowLeft", code: "ArrowLeft" },
  up: { key: "ArrowUp", code: "ArrowUp" },
  down: { key: "ArrowDown", code: "ArrowDown" },
  right: { key: "ArrowRight", code: "ArrowRight" },
  pgup: { key: "PageUp", code: "PageUp" },
  "ctrl-d": { key: "d", code: "KeyD", ctrlKey: true },
  q: { key: "q", code: "KeyQ" },
  enter: { key: "Enter", code: "Enter" },
  backspace: { key: "Backspace", code: "Backspace" },
};
const codeOf = (ch) => (/^[a-z]$/i.test(ch) ? `Key${ch.toUpperCase()}` : /^[0-9]$/.test(ch) ? `Digit${ch}` : ch === " " ? "Space" : "");
function typeText(text) {
  for (const ch of text.replace(/\r\n?/g, "\n")) {
    if (ch === "\n") press(KEYS.enter);
    else press({ key: ch, code: codeOf(ch), shiftKey: /[A-Z]/.test(ch) });
  }
}

// ---- focus: a tap on the tile opens the keyboard by focusing the text field ----
const focusInput = () => ta.focus({ preventScroll: true });
if (matchMedia("(any-pointer: coarse)").matches) {
  tile.focus = focusInput; // the page's own buttons say tile.focus(): on a touch screen that means the text field
}
tile.addEventListener("click", (e) => {
  if (e.pointerType === "mouse" || !getSelection().isCollapsed) return; // a mouse keeps the tile focused, and a text selection stays
  focusInput(); // the click goes on to view.mjs, so a tap on a block's first row still folds it
});

// ---- hardware keys and soft keys that name themselves: keydown, handled by view.mjs ----
let handledAt = -1e9;
ta.addEventListener("keydown", (e) => {
  if (e.keyCode === 229 || e.key === "Unidentified" || e.isComposing) e.stopPropagation(); // the input events carry these
});
document.addEventListener("keydown", (e) => {
  if (e.target === ta && e.defaultPrevented) handledAt = e.timeStamp; // view.mjs took it
});

// ---- soft keyboard text: beforeinput and composition ----
let composing = false;
let ended = { text: "", at: -1e9 };
const recent = (e) => e.timeStamp - handledAt < 100;
ta.addEventListener("compositionstart", () => (composing = true));
ta.addEventListener("compositionend", (e) => {
  composing = false;
  ended = { text: e.data ?? "", at: e.timeStamp };
  if (e.data) typeText(e.data);
  ta.value = "";
});
ta.addEventListener("beforeinput", (e) => {
  if (composing || e.isComposing) return; // the text is sent when the composition ends
  e.preventDefault(); // the field stays empty: the program is where the text lives
  if (recent(e)) return; // a key that view.mjs already took
  if (e.inputType === "insertText" || e.inputType === "insertReplacementText") {
    if (e.data && !(e.data === ended.text && e.timeStamp - ended.at < 50)) typeText(e.data);
  } else if (e.inputType === "deleteContentBackward" || e.inputType === "deleteWordBackward") press(KEYS.backspace);
  else if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") press(KEYS.enter);
});
ta.addEventListener("input", () => {
  if (!composing) ta.value = ""; // a browser that has no beforeinput cancel leaves text here: it is not the program's
});

// ---- the row of buttons ----
row.addEventListener("mousedown", (e) => e.preventDefault()); // a tap on a button must not take focus from the text field
row.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-key]");
  if (!b) return;
  press(KEYS[b.dataset.key]);
  tile.focus();
});

// ---- the debug readout: open beside the tile on a wide page, folded shut on a narrow one ----
const narrow = matchMedia("(max-width: 700px)");
const place = () => debug && (debug.open = !narrow.matches);
place();
narrow.addEventListener("change", place);
