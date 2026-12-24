/**
 * Joins `guarantees.tsv` to the product's 266 guarantees and to the names of the tests here, and writes GUARANTEES.md.
 * It stops when a guarantee is missing or named twice, or when a test it names is not there. Run: node guarantees.mjs
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs"

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")
const product = new Map()
let concern = ""
for (const line of read("../../upstream/kalfa-today/GUARANTEES.md").split("\n")) {
  const heading = /^## (\d+[abc]? .*)/.exec(line)
  if (heading) concern = heading[1]
  const row = /^\| (G\d+[abc]?\.\d+) \| (.*?) \| /.exec(line)
  if (row) product.set(row[1], { text: row[2], concern })
}
const files = [
  ...readdirSync(new URL("test/", import.meta.url)).filter((name) => name.endsWith(".test.ts")).map((name) => `test/${name}`),
  "real/real.test.ts",
  "../../conformance/suite.ts"
]
const titles = files.flatMap((file) =>
  [...read(file).matchAll(/\b(?:it|test)(?:\.each\([^\n]*?\)|\.\w+)?\(\s*"((?:[^"\\]|\\.)+)"/g)].map(([, title]) => ({ file, title }))
)
const rows = new Map()
for (const line of read("guarantees.tsv").trimEnd().split("\n")) {
  const [range, verdict, test = "", note = ""] = line.split("\t")
  const [from, to = from] = range.split("-")
  const [group, first] = from.split(".")
  for (let i = Number(first); i <= Number(to.split(".")[1]); i++) {
    const id = `${group}.${i}`
    if (!product.has(id) || rows.has(id)) throw new Error(`${id} is no guarantee, or is here twice`)
    const found = test === "" ? undefined : titles.find(({ title }) => title.includes(test))
    if (test !== "" && found === undefined) throw new Error(`${id}: no test is named "${test}"`)
    if (["free", "owned"].includes(verdict) && found === undefined) throw new Error(`${id} is said to be kept, with no test`)
    rows.set(id, { verdict, found, note })
  }
}
for (const id of product.keys()) if (!rows.has(id)) throw new Error(`${id} is missing`)

const words = {
  free: "kept, free from the Ledger",
  owned: "kept, with owned lines",
  partly: "partly",
  changed: "settled another way",
  page: "the page's own matter",
  engine: "lost with the engine",
  notbuilt: "not built"
}
const concerns = [...new Set([...product.values()].map((one) => one.concern))]
const count = (concern, verdict) => [...rows].filter(([id, row]) => (concern === undefined || product.get(id).concern === concern) && row.verdict === verdict).length
const line = (cells) => `| ${cells.join(" | ")} |`
const table = [
  line(["Concern", ...Object.values(words), "all"]),
  line(["---", ...Object.keys(words).map(() => "---:"), "---:"]),
  ...concerns.map((concern) => line([concern, ...Object.keys(words).map((verdict) => count(concern, verdict)), [...product.values()].filter((one) => one.concern === concern).length])),
  line(["**Total**", ...Object.keys(words).map((verdict) => `**${count(undefined, verdict)}**`), `**${product.size}**`])
]
const body = concerns.flatMap((concern) => [
  `## ${concern}`,
  "",
  line(["id", "What the product keeps", "On the bridge", "Test", "By what, or what differs"]),
  line(["---", "---", "---", "---", "---"]),
  ...[...product].filter(([, one]) => one.concern === concern).map(([id, one]) => {
    const { found, note, verdict } = rows.get(id)
    const test = found === undefined ? "" : `\`${found.file.replace(/^(\.\.\/)+/, "").replace(/^test\//, "")}\`: ${found.title.replaceAll("|", "\\|")}`
    return line([id, one.text, words[verdict], test, note])
  }),
  ""
])
writeFileSync(new URL("GUARANTEES.md", import.meta.url), [
  "# The product's 266 guarantees, asked of the bridge",
  "",
  "`guarantees.mjs` writes this page from `guarantees.tsv`. It stops when a guarantee is missing, or when a test named here is",
  "not there. The guarantees are the ones that `lab/upstream/kalfa-today/GUARANTEES.md` lists.",
  "",
  "- **Not built** says that this lab did not write it. It does not say that the engine is needed for it. In the product those rows",
  "  are Kalfa's own code, over the Ledger's fact streams or beside them.",
  "- **The page's own matter** is what an author types and what compiles. The runner has no part in it. This lab did not test it",
  "  again: `lab/findings/reading/` did, for its page.",
  "- **Settled another way** needs a person's eye. The last column says what differs.",
  "- A test holds the part of a row that its name says. A row can say more than that.",
  "",
  ...table,
  "",
  ...body
].join("\n").trimEnd() + "\n")
console.log(table.join("\n"))
