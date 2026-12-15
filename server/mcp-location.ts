// Where an MCP server runs and what it starts: an address or path only this computer reaches keeps it here, and a
// command server is known by the program it launches.
import { existsSync } from "node:fs";
import { basename, isAbsolute } from "node:path";

import { isRemoteMcpServer, type StoredMcpServer } from "./mcp-registry.ts";

const LOCAL_NAME = /(?:^|\.)(?:localhost|local|lan|home|internal|ts\.net)$/iu;

function privateAddress(host: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  const v6 = host.toLowerCase();
  return v6 === "::1" || v6 === "::" || /^f[cd][0-9a-f]{2}:/u.test(v6) || /^fe[89ab][0-9a-f]:/u.test(v6);
}

/** An address only this computer or its own network reaches: My Cloud would call nothing there. */
export function addressHere(url: string): boolean {
  let host: string;
  try { host = new URL(url).hostname.replace(/^\[|\]$/gu, ""); } catch { return true; }
  return (!host.includes(".") && !host.includes(":")) || LOCAL_NAME.test(host) || privateAddress(host);
}

/** A path on this computer: home-relative, relative, a file: address, or an absolute path that exists here. */
function pathHere(value: string): boolean {
  const pieces = [value, ...value.split("=").slice(1)].flatMap((piece) => [piece, piece.split(":")[0] ?? ""]);
  return pieces.some((piece) => piece === "~" || piece.startsWith("~/") || piece.startsWith("./") || piece.startsWith("../")
    || piece.startsWith("file:") || (isAbsolute(piece) && piece.length > 1 && existsSync(piece)));
}

export function launcherOf(command: string): string {
  return basename(command.replaceAll("\\", "/")).toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/u, "");
}

const MAIL_PROGRAM = /(?:^|[^a-z])(?:imap|smtp|e-?mail|himalaya)(?:[^a-z]|$)/iu;

/** A command-line connector that talks to a mail server itself. It keeps its accounts on the computer it was set up on,
 * outside anything its command line names, and in a bot's box a mail server is out of reach: the box's only way out is
 * its HTTP proxy, which such a program does not use. So it starts on My Cloud, lists its tools, and reads no mail. */
function isMailConnector(server: StoredMcpServer): boolean {
  return !isRemoteMcpServer(server) && [server.command, ...server.args].some((value) => MAIL_PROGRAM.test(value));
}

/** A server that needs this computer: it starts a program by path, reads a file or folder here, calls an address only
 * this computer reaches, or is a mail connector. */
export function runsHere(server: StoredMcpServer): boolean {
  if (isRemoteMcpServer(server)) return addressHere(server.url);
  if (isMailConnector(server)) return true;
  const command = server.command.trim();
  if (/[\\/]/u.test(command) || command.startsWith("~") || command.startsWith(".")) return true;
  return [...server.args, ...Object.values(server.env)].some(pathHere);
}
