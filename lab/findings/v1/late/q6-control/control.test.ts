/** Control for question 6: the sender rides in the payload as a plain field. No host, no Sender service. */
import { expect, test } from "vitest";

type Say = { readonly by: string; readonly text: string };
type Message = Say & { readonly id: number };

/** The second program: a room that trusts the `by` field it is handed. */
const room = () => {
  const messages: Array<Message> = [];
  return {
    say: (input: Say): Message => {
      const message = { id: messages.length + 1, ...input };
      messages.push(message);
      return message;
    },
    last: () => messages.at(-1),
  };
};

/** The first program: it forwards what it got. Keeping `by` is its own choice. */
const relay = (to: ReturnType<typeof room>) => ({
  forward: (input: Say) => to.say({ by: input.by, text: input.text }),
});

test("the sender is still known after one forward, by a copied field", () => {
  const target = room();
  relay(target).forward({ by: "ada", text: "hello" });
  expect(target.last()).toEqual({ id: 1, by: "ada", text: "hello" });
});

test("the gap: a forwarder that writes its own name is believed just the same", () => {
  const target = room();
  const lying = { forward: (input: Say) => target.say({ by: "relay", text: input.text }) };
  lying.forward({ by: "ada", text: "hello" });
  expect(target.last()?.by).toBe("relay");
});
