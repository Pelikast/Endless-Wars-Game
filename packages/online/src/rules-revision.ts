/**
 * The revision of the rules and of the computer player in this version: a game says the one it was
 * started with, so that a refused replay is told apart from a game of an older version of the client.
 * Raised by one with every new reference `scripts/golden/reference/replay.txt` (a test holds them
 * together), and with a change of rules the reference's games do not meet; a game that says none counts as 0.
 */
export const RULES_REVISION = 4;
