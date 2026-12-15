// A stable fingerprint of this computer for a hardware-bound ORIN license: machine facts plus a random salt kept in
// ~/.orin, hashed once. Only the fingerprint ever leaves this module; the facts and the salt stay here.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readFile } from "node:fs/promises";
import { arch, cpus, homedir, hostname, platform } from "node:os";
import { join } from "node:path";

export const ORIN_HOME_NAME = ".orin";
export const HARDWARE_SALT_FILE = "hardware.salt";
const SALT_PATTERN = /^[0-9a-f]{64}$/;
/** `HW-` and four uppercase hex digits per group. */
const ID_GROUPS = 6;

/** Where ORIN keeps its desktop files. ORIN_HOME overrides it for tests and for a workspace that is not the user's home. */
export function orinHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.ORIN_HOME?.trim();
  return override ? override : join(homedir(), ORIN_HOME_NAME);
}

function machineFacts(): string {
  const cpu = cpus();
  return [
    hostname(),
    platform(),
    arch(),
    (cpu[0]?.model ?? "unknown").trim().replace(/\s+/g, " "),
    String(cpu.length),
  ].join("\n");
}

/** The salt this computer already has, or a new random one written where only this user can read it. */
export async function hardwareSalt(home: string): Promise<string> {
  const dir = home;
  const path = join(dir, HARDWARE_SALT_FILE);
  const kept = await readFile(path, "utf8").catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  });
  if (kept !== null) {
    const salt = kept.trim();
    if (!SALT_PATTERN.test(salt)) throw new Error(`${path} is not a hardware salt`);
    return salt;
  }
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const salt = randomBytes(32).toString("hex");
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(path, "wx", 0o600);
    await handle.writeFile(`${salt}\n`, "utf8");
    return salt;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = (await readFile(path, "utf8")).trim();
    if (!SALT_PATTERN.test(existing)) throw new Error(`${path} is not a hardware salt`);
    return existing;
  } finally {
    await handle?.close();
  }
}

/** `HW-XXXX-XXXX-...`, the same for this computer until its salt or one of its machine facts changes. */
export async function hardwareId(home: string = orinHome()): Promise<string> {
  const salt = await hardwareSalt(home);
  const digest = createHash("sha256").update(`orin-hardware-v1\n${salt}\n${machineFacts()}`).digest("hex").toUpperCase();
  const groups = Array.from({ length: ID_GROUPS }, (_, index) => digest.slice(index * 4, index * 4 + 4));
  return `HW-${groups.join("-")}`;
}
