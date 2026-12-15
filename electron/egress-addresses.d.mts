import type { BlockList } from "node:net";

export type AddressClass = "loopback" | "this-machine" | "private" | "metadata" | "public" | "reserved" | "link-local";
export function ownAddresses(interfaces?: unknown): BlockList;
export function embeddedIPv4(address: string): string | undefined;
export function addressClass(address: string, own?: unknown): AddressClass;
export function listed(list: BlockList, address: string): boolean;
export function classifyAddress(address: string, own?: unknown): AddressClass;
