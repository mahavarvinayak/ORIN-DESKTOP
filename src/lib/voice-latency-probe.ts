import type { RuntimeEvent } from "../../shared/runtime-events";

export function recordRuntimeEvent(_event: RuntimeEvent): void {}

export function recordBotTextMessage(_message: { id: string; text?: string | null }, _threadId: string): void {}

export function recordSpeakEnter(_messageId: string | undefined): void {}

export function recordPrepared(_messageId: string | undefined, _blockCount: number): void {}

export function recordBlockTiming(_messageId: string | undefined, _index: number, _ms: number): void {}
