import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

export interface TreeProcess {
  pid: number;
  start: string;
}

interface ProcRow {
  pid: number;
  parent: number;
  start: string;
  gone: boolean;
}

function linuxRows(): ProcRow[] {
  const rows: ProcRow[] = [];
  let entries: string[];
  try { entries = readdirSync("/proc"); } catch { return rows; }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = readFileSync(`/proc/${entry}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      rows.push({ pid: Number(entry), parent: Number(fields[1]), start: fields[19] ?? "", gone: fields[0] === "Z" || fields[0] === "X" });
    } catch {}
  }
  return rows;
}

function psRows(): ProcRow[] {
  let listing: string;
  try {
    listing = execFileSync(process.platform === "darwin" ? "/bin/ps" : "ps", ["-A", "-o", "pid=,ppid=,stat=,lstart="], {
      encoding: "utf8",
      timeout: 2000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, LC_ALL: "C" },
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch { return []; }
  const rows: ProcRow[] = [];
  for (const line of listing.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (match) rows.push({ pid: Number(match[1]), parent: Number(match[2]), start: match[4], gone: match[3].startsWith("Z") });
  }
  return rows;
}

function win32Rows(): ProcRow[] {
  let listing: string;
  try {
    listing = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.CreationDate)\" }",
      ],
      {
        encoding: "utf8",
        timeout: 2500,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
  } catch { return []; }
  const found: ProcRow[] = [];
  for (const raw of listing.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const first = line.indexOf("|");
    const second = first === -1 ? -1 : line.indexOf("|", first + 1);
    if (first === -1 || second === -1) continue;
    const pid = Number(line.slice(0, first));
    const parent = Number(line.slice(first + 1, second));
    const start = line.slice(second + 1).trim();
    if (Number.isInteger(pid) && pid > 0 && Number.isInteger(parent) && parent >= 0) {
      found.push({ pid, parent, start, gone: false });
    }
  }
  return found;
}

function rows(platform: NodeJS.Platform): ProcRow[] {
  return platform === "linux" ? linuxRows() : platform === "win32" ? win32Rows() : psRows();
}

export function descendantsOf(rootPid: number, platform: NodeJS.Platform = process.platform): TreeProcess[] {
  const all = rows(platform);
  const children = new Map<number, ProcRow[]>();
  for (const row of all) {
    const siblings = children.get(row.parent);
    if (siblings) siblings.push(row);
    else children.set(row.parent, [row]);
  }
  const found: TreeProcess[] = [];
  const parents = [rootPid];
  const seen = new Set<number>(parents);
  for (let next = 0; next < parents.length; next += 1) {
    for (const row of children.get(parents[next]) ?? []) {
      if (row.pid === process.pid || row.pid <= 1 || seen.has(row.pid)) continue;
      seen.add(row.pid);
      parents.push(row.pid);
      if (!row.gone) found.push({ pid: row.pid, start: row.start });
    }
  }
  return found;
}

function stillRunning(tree: TreeProcess[], platform: NodeJS.Platform = process.platform): TreeProcess[] {
  if (!tree.length) return [];
  const now = new Map(rows(platform).filter((r) => !r.gone).map((r) => [r.pid, r.start]));
  return tree.filter((one) => now.get(one.pid) === one.start);
}

export function signalTree(tree: TreeProcess[], signal: NodeJS.Signals): void {
  for (const one of [...tree].reverse()) {
    if (one.pid <= 1 || one.pid === process.pid) continue;
    if (process.platform === "win32" && signal === "SIGKILL") {
      try {
        execFileSync("taskkill.exe", ["/PID", String(one.pid), "/T", "/F"], {
          windowsHide: true,
          timeout: 2000,
          stdio: "ignore",
        });
        continue;
      } catch {}
    }
    try { process.kill(one.pid, signal); } catch {}
  }
}

export async function stopTree(tree: TreeProcess[], graceMs: number, platform: NodeJS.Platform = process.platform): Promise<void> {
  let left = stillRunning(tree, platform);
  if (!left.length) return;
  signalTree(left, "SIGTERM");
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, platform === "linux" ? 50 : 250));
    left = stillRunning(left, platform);
    if (!left.length) return;
  }
  signalTree(left, "SIGKILL");
}
