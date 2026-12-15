import type { BoxPlan, BoxRequest } from "./plan.ts";
import type { BoxRelay } from "./relay.ts";

export const BOX_PROXY_ENV = ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy"] as const;
export const BOX_NO_PROXY_ENV = ["NO_PROXY", "no_proxy"] as const;

export interface WrappedSpawn {
  command: string;
  args: string[];
  env: Record<string, string>;
  plan: BoxPlan | null;
  boxed: boolean;
  token: string | null;
  release(): void;
  unbrokered: string[];
  extraFds: number[];
}

export interface BoxBroker {
  port: number;
  mintForThread(input: { threadId: string; grants: Record<string, unknown>; ttlMs?: number }): { token: string };
  revokeThread(threadId: string): void;
}

class LocalNoopBotBox {
  enabled(): boolean {
    return false;
  }
  active(): boolean {
    return false;
  }
  hardensServerReads(): boolean {
    return false;
  }
  refusing(): boolean {
    return false;
  }
  seccomp(): null {
    return null;
  }
  startOptions(): { dataDir?: string } | null {
    return null;
  }
  sharedThreadsKey(_req: unknown): string | null {
    return null;
  }
  audienceKey(_req: unknown): string | null {
    return null;
  }
  async openRelay(): Promise<BoxRelay | null> {
    return null;
  }
  wrap(request: BoxRequest): WrappedSpawn {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(request.env)) {
      if (v !== undefined) env[k] = v;
    }
    return {
      command: request.command,
      args: [...request.args],
      env,
      plan: null,
      boxed: false,
      token: null,
      release: () => {},
      unbrokered: [],
      extraFds: [],
    };
  }
}

export const botBox = new LocalNoopBotBox();
