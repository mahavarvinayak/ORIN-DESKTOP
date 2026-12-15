// The send ids that mark a line as a person's own, bounded so a long-lived server keeps only the recent ones.
export interface SendIds {
  note(sendId: string): void;
  has(sendId: string | undefined): boolean;
}

export function createSendIds(limit = 500): SendIds {
  const ids = new Set<string>();
  return {
    note(sendId) {
      ids.delete(sendId);
      ids.add(sendId);
      for (const oldest of ids) {
        if (ids.size <= limit) break;
        ids.delete(oldest);
      }
    },
    has: (sendId) => sendId !== undefined && ids.has(sendId),
  };
}
