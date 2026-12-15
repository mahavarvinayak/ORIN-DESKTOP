export function isLoopbackHost(host: string): boolean;
export function isPrivateHost(host: string): boolean;
export const DEFAULT_PORT: number;
export const EXAMPLE_ADDRESS: string;
export const PAIRING_CODE_ALPHABET: string;
export const PAIRING_CODE_LENGTH: number;
export function serverTransport(origin: string): string;
export function tailnetMismatch(origin: string, activeTailnet: string): { targetTailnet: string; activeTailnet: string } | null;
export function tailnetSuffix(name: string): string | null;
