import type { HomedSpawn } from "./layout.ts";

export interface EngineHomesSetup {
  dataDir: string;
  serverHome?: string;
}

export class EngineHomes {
  start(_setup: EngineHomesSetup): void {}
  stop(): void {}
  active(): boolean {
    return false;
  }
  within<T>(_threadId: string, start: () => T, _botId?: string): T {
    return start();
  }
  forSpawn(_env?: Record<string, string | undefined>): HomedSpawn | null {
    return null;
  }
  thread(): string | undefined {
    return undefined;
  }
  bot(): string | undefined {
    return undefined;
  }
  everyHome(_env?: Record<string, string | undefined>): Array<Record<string, string | undefined>> {
    return [];
  }
  scope(): null {
    return null;
  }
  async migrateOnce(): Promise<null> {
    return null;
  }
}

export const engineHomes = new EngineHomes();

export function withEngineHomes<T>(value: T, _meta?: unknown): T {
  return value;
}
