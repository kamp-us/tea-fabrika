const answer = /[\da-f]{32}\.[\da-f]{16}/u.source;
/**
 * One line outside a prompt has no Tab to choose with. There the last word of a typed input can be the id of a question it answers: which
 * one, then the facts that its person was shown. The shape only tells an id from a program's own `--answer 42`.
 */
export const chosen = (line: string) =>
  line.startsWith("@") ? line.split(new RegExp(` --answer (?=${answer}$)`, "u")) : [line];
