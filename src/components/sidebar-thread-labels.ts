import type { Bot, Task } from "@/state/store";
import { botOpensTo } from "@/state/thread-navigation";
import { runningRoutineRuns, sidebarBotActivityTasks } from "./SidebarBotActivity";
import { isArchived, isSnoozed, isWorking, orderedThreadList, threadRecency } from "./SidebarThreadRow";

export const ACTIVE_DAYS = 7;
export const ACTIVE_LIMIT = 4;
export const RUNNING_LIMIT = 3;

export type LabelStatus = "waiting" | "working" | "teammate" | "queued" | "unread" | null;
export type LabelTask = Task & { queued?: boolean };
export interface LabelRow { task: LabelTask; status: LabelStatus; current: boolean; main: boolean; pinned: boolean }
export interface ThreadLabels { rows: LabelRow[]; more: number; runningMore: number }

type LabelBot = Pick<Bot, "threadId"> & Partial<Pick<Bot, "mainThreadId" | "tasks" | "busy" | "activity" | "unread" | "waitingForTeammates">>;

/** The person started it: not a routine run, and not opened by a bot (its own new thread, a burst or a hand-off). */
export const ownThread = (task: Pick<Task, "routineRunId" | "openedBy">): boolean => !task.routineRunId && !task.openedBy;

/** The threads a bot unfolds to: the person's own open ones, and its main thread whoever opened it and whatever its state. */
const ownOpen = (bot: Pick<LabelBot, "tasks" | "mainThreadId"> & Partial<Pick<LabelBot, "threadId">>): Task[] => {
  const tasks = bot.tasks ?? [];
  const filtered = tasks.filter((task) => task.threadId === bot.mainThreadId || (ownThread(task) && !isArchived(task) && !isSnoozed(task)));
  if (filtered.length > 0 || tasks.length > 0 || !bot.threadId) return filtered;
  return [{ threadId: bot.threadId, title: "", createdAt: 0 } as Task];
};

/** Any bot with at least one open thread can unfold its chat list underneath it. */
export const canUnfold = (bot: Pick<LabelBot, "tasks" | "mainThreadId"> & Partial<Pick<LabelBot, "threadId">>): boolean => ownOpen(bot).length >= 1;

/** Pinned open threads appear first under the bot row. */
export function pinnedThreads(bot: Pick<LabelBot, "tasks" | "mainThreadId">): Task[] {
  const pinned = (bot.tasks ?? []).filter((task) => task.pinned === true && !task.routineRunId && !isArchived(task) && !isSnoozed(task));
  if (!pinned.length) return [];
  return orderedThreadList(pinned);
}

export const openThreadPinned = (bot: Pick<Bot, "threadId" | "switchingTo" | "tasks" | "mainThreadId">): boolean =>
  pinnedThreads(bot).some((task) => task.threadId === (bot.switchingTo ?? bot.threadId));

export function labelStatus(task: LabelTask): LabelStatus {
  if (task.activity === "waiting-on-you") return "waiting";
  if (isWorking(task)) return "working";
  if (task.waitingForTeammates === true) return "teammate";
  if (task.queued) return "queued";
  return task.unread ? "unread" : null;
}

/** Beyond `RUNNING_LIMIT` working threads, the rest are counted, not listed. */
function capRunning(tasks: LabelTask[]): { kept: LabelTask[]; runningMore: number } {
  let running = 0, runningMore = 0;
  const kept = tasks.filter((task) => {
    if (labelStatus(task) !== "working") return true;
    running += 1;
    if (running <= RUNNING_LIMIT) return true;
    runningMore += 1;
    return false;
  });
  return { kept, runningMore };
}

/**
 * The rows under a bot in Simple mode's sidebar. Its pinned threads come first, folded or not. Folded: then its threads
 * that are working, wait on the person or have an unread reply, except the one its row opens. Unfolded: also its active
 * threads of the person's own (the open one, its main thread, any still going, and those used in the last week), at
 * most `ACTIVE_LIMIT`, and how many more the bot panel lists.
 */
export function threadLabels(
  bot: LabelBot,
  queued: Record<string, unknown[]>,
  { unfolded, current, rowThreadId }: { unfolded: boolean; current?: string; rowThreadId: string; now: number },
): ThreadLabels {
  const main = botOpensTo(bot, false);
  const attention: LabelTask[] = [...sidebarBotActivityTasks(bot as Bot, queued), ...runningRoutineRuns(bot as Bot)];
  const pins = pinnedThreads(bot).map((task) => ({ ...task, queued: Boolean(queued[task.threadId]?.length) }));
  const pinIds = new Set(pins.map((task) => task.threadId));
  const row = (task: LabelTask): LabelRow => ({ task, status: labelStatus(task), current: task.threadId === current, main: task.threadId === main, pinned: pinIds.has(task.threadId) });
  const unpinned = (task: LabelTask) => !pinIds.has(task.threadId);
  if (!unfolded) {
    const { kept, runningMore } = capRunning(attention.filter((task) => task.threadId !== rowThreadId && unpinned(task)));
    return { rows: [...pins, ...kept].map(row), more: 0, runningMore };
  }
  const own = ownOpen(bot).map((task) => ({ ...task, queued: Boolean(queued[task.threadId]?.length) }));
  const unpinnedOwn = own
    .filter(unpinned)
    .sort((a, b) => Number(b.threadId === bot.mainThreadId) - Number(a.threadId === bot.mainThreadId) || threadRecency(b) - threadRecency(a));
  const listed = new Set(unpinnedOwn.map((task) => task.threadId));
  const { kept: keptAttention, runningMore } = capRunning(attention.filter((task) => !listed.has(task.threadId) && unpinned(task)));
  return { rows: [...pins, ...unpinnedOwn, ...keptAttention].map(row), more: 0, runningMore };
}
