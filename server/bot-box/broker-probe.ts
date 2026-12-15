export interface BrokerPath {
  broker: unknown;
  socketPath: string;
}

export function brokeredServer(
  _path: BrokerPath,
  _name: string,
  server: { url: string; headers: Record<string, string> },
): { url: string; fetch: typeof fetch; done(): Promise<void> } {
  return {
    url: server.url,
    fetch: globalThis.fetch,
    done: async () => {},
  };
}
