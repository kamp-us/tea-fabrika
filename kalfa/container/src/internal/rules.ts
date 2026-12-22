/** The firewall rules inside a container, as `nft` text, and how many packets they refused. */

/** Every IPv4 range that is not the public internet: private, shared, link-local, test, multicast and reserved. */
const CLOSED = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
];

const REFUSE = "counter reject with icmpx type admin-prohibited";

/**
 * The rules of one start. DNS on the gateway and the public internet stay open. `own` holds the computer's own IPv4
 * networks, which may be public. Each has a rule of its own, since a set refuses ranges that overlap.
 */
export const rules = (table: string, gateway: string, own: ReadonlyArray<string>): string =>
  [
    `table inet ${table} {`,
    "  chain out {",
    "    type filter hook output priority 0; policy accept;",
    '    oif "lo" accept',
    `    ip daddr ${gateway} udp dport 53 accept`,
    `    ip daddr ${gateway} tcp dport 53 accept`,
    `    ip daddr { ${CLOSED.join(", ")} } ${REFUSE}`,
    ...own.map((network) => `    ip daddr ${network} ${REFUSE}`),
    `    meta nfproto ipv6 ${REFUSE}`,
    "  }",
    "}",
    "",
  ].join("\n");

/** How many IPv4 packets the rules refused, from what `nft list table` prints. */
export const refused = (listed: string): number =>
  [...listed.matchAll(/ip daddr (?:\{[^}]*\}|[\d./]+) counter packets (\d+) /g)].reduce(
    (sum, [, packets]) => sum + Number(packets),
    0,
  );
