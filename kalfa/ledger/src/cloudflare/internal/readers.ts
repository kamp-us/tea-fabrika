/**
 * The readers a connection to the Ledger object is: each signed-in connection parks its far waits under a reader name of its own, made from its id under a
 * prefix no program's reader may take, so a program object can never take a connection's wakes.
 */

/** The prefix of every connection's reader. */
const CONNECTION_READER = "@kalfa/ledger/connection/";

/** The reader the connection of this id is. */
export const readerOf = (id: string): string => `${CONNECTION_READER}${id}`;

/** Whether a reader is a connection's: its name starts with the reserved prefix. */
export const isConnectionReader = (reader: string): boolean => reader.startsWith(CONNECTION_READER);

/** The defect a program's reader under the reserved prefix dies with, naming it. */
export const reserved = (reader: string): Error =>
  new Error(`reader ${reader} starts with ${CONNECTION_READER}, which only the Ledger object's connections may take`);
