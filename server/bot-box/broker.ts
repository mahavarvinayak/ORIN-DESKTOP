export const BROKER_TOKEN_HEADER = "x-orin-broker-token";

export function brokerHeaderUrl(port: number, grant: string): string {
  return `http://127.0.0.1:${port}/g/${grant}`;
}
