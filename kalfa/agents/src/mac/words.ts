/** What a person reads when a container is refused. The refusal's own detail goes to the private log alone. */
import type { Refused } from "@kalfa/container";

const untested =
  "The agent did not start: the test that keeps agents apart did not pass. It tries again by itself.";

export const words: Readonly<Record<Refused["reason"], string>> = {
  missing:
    "The agent did not start: this computer cannot run the container tool that keeps agents apart. It tries again by itself.",
  service:
    "The agent did not start: the container service on this computer does not run. It tries again by itself.",
  image:
    "The agent did not start: the approved agent image is not on this computer. It tries again by itself.",
  foreign:
    "The agent did not start: something else on this computer has its container's name. It tries again by itself.",
  lost: "The agent did not start: its files are gone from this computer. No empty ones were made. Stop the job to end it.",
  mounted: untested,
  rights: untested,
  unproven: untested,
  rules: untested,
  reachable: untested,
  failed:
    "The agent did not start: the container tool gave no usable answer. It tries again by itself.",
};
