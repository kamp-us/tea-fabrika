/** Where each life's facts are kept: `processes/<process name>`, the kind first, then the process name whole. */
export const PROCESSES = "processes/";

/** Where the messages to a process wait: `inbox/<process name>`, the kind first, then the process name whole. */
export const INBOX = "inbox/";

/** Where a process's output entries are kept: `outputs/<process name>`, the kind first, then the process name whole. */
const OUTPUTS = "outputs/";

/**
 * A process's output stream, `outputs/<process name>`, where the Cloudflare runner appends a `shown` or `refused` entry for each step. The view
 * entry exports it, and this file imports nothing, so a page may import it.
 */
export const outputStream = (name: string): string => `${OUTPUTS}${name}`;

/** Monitor, link and exit operations in their shared order. */
export const SIGNALS = "signals/program";
