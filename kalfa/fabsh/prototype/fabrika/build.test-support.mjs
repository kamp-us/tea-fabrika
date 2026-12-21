import { work } from "./work.mjs";

// Native boundary exercises. The integration suite runs these same three
// steps through the actual .fab script rather than this small test helper.
export function buildCalls(call) {
  const step = (name, input, data, args) => ({
    name: `/packs/fabrika/work/${name}`,
    path: `${call.path}/${name}`,
    id: `${call.id}:${name}`,
    input,
    data,
    args,
  });
  const edit = step("edit", call.input, call.data, { ticket: call.args.ticket, by: call.args.by });
  const verify = (worktree) => step("verify", "check", { worktree }, {});
  const push = (checked) =>
    step("push", "submit", { checked }, { reviewMaxAge: call.args.reviewMaxAge ?? "5 minutes" });
  return { edit, verify, push };
}

export function build(context, call) {
  const calls = buildCalls(call);
  const edited = work(context, calls.edit);
  if (edited.event !== "edited") return edited;
  const verified = work(context, calls.verify(edited.data.worktree));
  if (verified.event !== "verified") return verified;
  return work(context, calls.push(verified.data.checked));
}
