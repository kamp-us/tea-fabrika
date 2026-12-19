// Throwaway type check. Must a handler use the listener it was given?
// A result describes one send. No process runs and no message is delivered.
type Ready = { readonly request: number };
type Watch = Ready & { readonly _tag: "watch" };
type Reviews = Ready & { readonly _tag: "watch_reviews" };
type Actor<Message> = { readonly id: string; readonly send: (message: Message) => void };
type Needs = { readonly changes: Actor<Watch> };
type Send = { readonly to: Actor<Watch>; readonly message: Watch };
type Handler = (input: Ready, actors: Needs) => Send;

declare const sandbox: Actor<Watch>;
declare const github: Actor<Watch>;
declare const reviews: Actor<Reviews>;
declare const both: Actor<Watch | Reviews>;
declare const optional: Partial<Needs>;

const watch: Handler = ({ request }, { changes }) => ({
  to: changes,
  message: { _tag: "watch", request },
});
const trial = { changes: sandbox };
const normal = { changes: github };
const ready = { request: 41 };
const runTrial = (handler: Handler) => handler(ready, trial);
runTrial(watch);
watch({ request: 42 }, normal);
watch(ready, { changes: both });

// @ts-expect-error A required listener is missing.
watch(ready, {});
// @ts-expect-error An optional listener might be absent.
watch(ready, optional);
// @ts-expect-error The fields match, but this listener accepts only watch_reviews.
watch(ready, { changes: reviews });
// @ts-expect-error The request must be a number.
watch({ request: "41" }, trial);
// @ts-expect-error A reviews message cannot be this handler's output.
runTrial(() => ({ to: sandbox, message: { _tag: "watch_reviews", request: 41 } }));

// All three compile. A handler can even send elsewhere and return the right result.
watch(ready, { changes: optional.changes ?? github });
runTrial((input) => watch(input, normal));
runTrial((input, actors) => {
  const result = watch(input, actors);
  github.send(result.message);
  return result;
});

// Try returning only the declared role. The host maps changes to the supplied actor.
type ByRole = (input: Ready) => { readonly to: keyof Needs; readonly message: Watch };
declare function runByRole(handler: ByRole): void;
runByRole(({ request }) => ({ to: "changes", message: { _tag: "watch", request } }));
// @ts-expect-error The handler cannot name github as a declared role.
runByRole(({ request }) => ({ to: "github", message: { _tag: "watch", request } }));

// The host still has to validate unchecked data, check the live connection before
// work and enforce the supplied actor and sender permissions on every send.
