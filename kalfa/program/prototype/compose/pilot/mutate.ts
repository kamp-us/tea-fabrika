// PROTOTYPE, throwaway, never merged. Text-level mutators for fabsh lines (rename, reorder), used to test that the grader ignores them.
const split = (s: string, sep: string): string[] => {
  const out: string[] = []; let d = 0, q = false, cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '"') q = !q;
    if (!q) { if ("{[(".includes(c)) d++; if ("}])".includes(c)) d--; }
    if (!q && d === 0 && s.startsWith(sep, i)) { out.push(cur); cur = ""; i += sep.length - 1; continue; }
    cur += c;
  }
  out.push(cur); return out.map((x) => x.trim()).filter((x) => x.length);
};
const block = (st: string): { head: string; inner: string; tail: string } | undefined => {
  let d = 0, q = false, start = -1;
  for (let i = 0; i < st.length; i++) {
    const c = st[i]!; if (c === '"') q = !q; if (q) continue;
    if (c === "{") { if (d === 0 && start < 0) start = i; d++; }
    if (c === "}") { d--; if (d === 0 && start >= 0) return { head: st.slice(0, start), inner: st.slice(start + 1, i), tail: st.slice(i + 1) }; }
  }
  return undefined;
};
const revSends = (rhs: string) => split(rhs, "&").reverse().join(" & ");
const revRoute = (r: string) => { const i = r.indexOf("->"); return r.slice(0, i + 2) + " " + revSends(r.slice(i + 2).trim()); };
export const reverseRoutes = (line: string): string =>
  split(line, ";").map((st) => {
    const b = block(st); if (!b) return st;
    const isJoin = b.head.trim() === "";
    if (isJoin) { const i = b.inner.indexOf("->"); const lhs = split(b.inner.slice(0, i), "&").reverse().join(" & "); return `{ ${lhs} -> ${revSends(b.inner.slice(i + 2).trim())} }`; }
    if (!b.inner.includes("->")) return st;
    return `${b.head.trim()} { ${split(b.inner, ",").map(revRoute).reverse().join(", ")} }${b.tail}`;
  }).join(" ; ");
export const reverseSendsOnly = (line: string): string =>
  split(line, ";").map((st) => { const b = block(st); if (!b || b.head.trim() === "" || !b.inner.includes("->")) return st; return `${b.head.trim()} { ${split(b.inner, ",").map(revRoute).join(", ")} }${b.tail}`; }).join(" ; ");
export const reverseRoutesOnly = (line: string): string =>
  split(line, ";").map((st) => { const b = block(st); if (!b || b.head.trim() === "" || !b.inner.includes("->")) return st; return `${b.head.trim()} { ${split(b.inner, ",").reverse().join(", ")} }${b.tail}`; }).join(" ; ");
export const reorderStatements = (line: string): string => { const s = split(line, ";"); const a = s.filter((x) => x.startsWith("args ")); return [...a, ...s.filter((x) => !x.startsWith("args ")).reverse()].join(" ; "); };
export const names = (line: string) => [...line.matchAll(/\bas ([A-Za-z0-9_]+)/g)].map((m) => m[1]!);
const outsideStrings = (s: string, f: (x: string) => string) => s.split(/("[^"]*")/).map((p, i) => (i % 2 ? p : f(p))).join("");
export const rename = (line: string, suffix = "z"): string => outsideStrings(line, (p) => names(line).reduce((acc, n) => acc.replace(new RegExp(`\\b${n}\\b`, "g"), n + suffix), p));
export const withComments = (line: string): string => split(line, ";").map((st, i) => `// step ${i}: any words, with ; and { in them\n${st}`).join(" ;\n   ");
export const dropPlainStopped = (line: string): string => line.replace(/,\s*[a-z]+ -> stopped(?=\s*[,}])/g, "").replace(/\{\s*[a-z]+ -> stopped\s*,\s*/g, "{ ");
export const addExplicitStopped = (line: string, kase: string, step: string): string => line.replace(new RegExp(`(\\bas ${step}\\s*\\{)`), `$1 ${kase} -> stopped,`);
export const reverseGateOf = (line: string): string => line.replace(/\bof \(([^)]*)\)/g, (_m, inner: string) => `of (${inner.split(",").map((x) => x.trim()).reverse().join(", ")})`);
export const reverseJoinLhs = (line: string): string => split(line, ";").map((st) => { const b = block(st); if (!b || b.head.trim() !== "") return st; const i = b.inner.indexOf("->"); return `{ ${split(b.inner.slice(0, i), "&").reverse().join(" & ")} -> ${b.inner.slice(i + 2).trim()} }`; }).join(" ; ");
export const reorderTail = (line: string): string => { const s = split(line, ";"); const a = s.filter((x) => x.startsWith("args ")); const rest = s.filter((x) => !x.startsWith("args ")); return [...a, rest[0]!, ...rest.slice(1).reverse()].join(" ; "); };
export const capUp = (line: string): string => line.replace(/\bmax 2\b/, "max 3");
