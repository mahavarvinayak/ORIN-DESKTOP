import type { Bot, Message } from "@/state/store";

export function ReactAction(_props: { threadId: string; message: Message }) {
  return null;
}

export const useCanReact = (_threadId: string): boolean => false;

type ChipProps = { threadId: string; message: Message; bots?: readonly Bot[]; align?: "start" | "end"; canReact?: boolean };

export function ReactionChips(_props: ChipProps) {
  return null;
}
