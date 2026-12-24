// Test only. KILL="label#n" ends the whole Node process at the n-th time `crash(label)` is reached.
// `process.exit` is synchronous: nothing after it runs, no transaction commits, all memory is gone. The file stays.
const [label, nth] = (process.env.KILL ?? "").split("#")
let count = 0
export const crash = (at: string) => {
  if (at === label && ++count === Number(nth)) process.exit(9)
}
