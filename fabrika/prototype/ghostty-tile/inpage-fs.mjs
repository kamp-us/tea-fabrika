// Throwaway prototype. Stands in for "node:fs" in the page (the import map points it here). fabsh-try only calls
// appendFileSync, and only to keep a key log when it is given --keylog. The page never gives it that, and a page has no
// disk anyway, so the lines are kept in memory, a few hundred at most.
const files = (globalThis.__inpageFiles ??= new Map());

export function appendFileSync(path, data) {
  const lines = files.get(path) ?? [];
  lines.push(String(data));
  if (lines.length > 500) lines.shift();
  files.set(path, lines);
}
