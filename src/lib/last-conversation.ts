export const LAST_CONVERSATION_KEY = "orin.lastConversation.v1";

// Scoped to the current window session so a fresh desktop launch always opens on Chief of Staff.
export function readLastConversation(): string | null {
  try {
    return globalThis.sessionStorage?.getItem(LAST_CONVERSATION_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

export function rememberConversation(id: string): void {
  try {
    globalThis.sessionStorage?.setItem(LAST_CONVERSATION_KEY, id);
  } catch {
  }
}
