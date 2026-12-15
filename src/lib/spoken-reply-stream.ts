export interface SpokenReplyOwner {
  botId: string;
  voiceId?: string;
  playbackRate?: number;
  call?: true;
}

export function speechOwner(_state: unknown, _threadId: string, _playbackRate?: number): SpokenReplyOwner | null {
  return null;
}

export const spokenReplyStream = {
  completeBotText(_threadId: string, _turnId?: string, _text?: string, _owner?: SpokenReplyOwner | null, _messageId?: string): void {},
  onRuntimeEvent(_event: unknown, _owner?: SpokenReplyOwner | null): void {},
  onLiveCall(_call: unknown): void {},
  interrupt(_threadId: string): void {},
};
