import {
  ArrowRight,
  Clock,
  Mail,
  MailWarning,
  MessageSquareReply,
  Plus,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

import type { TimelineItem } from "../components/Timeline";
import type { ActivityDto } from "../types";
import { humanizeStatus, type StatusTone } from "./statusTones";

const ACTIVITY_ICONS: Readonly<Record<string, LucideIcon>> = {
  created: Plus,
  enriched: Sparkles,
  stage_changed: ArrowRight,
  email_sent: Mail,
  email_bounced: MailWarning,
  email_invalid: MailWarning,
  reply_received: MessageSquareReply,
  note_added: Mail,
};

const ACTIVITY_TONES: Readonly<Record<string, StatusTone>> = {
  created: "accent",
  enriched: "accent",
  stage_changed: "success",
  email_sent: "success",
  email_bounced: "danger",
  email_invalid: "danger",
  reply_received: "success",
  note_added: "neutral",
};

/** Renders an activity's JSON `detail` column as one readable line. */
export function summarizeActivityDetail(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length > 0) {
        return entries
          .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)
          .join(" · ");
      }
    }
    if (typeof parsed === "string") return parsed;
  } catch {
    return raw;
  }
  return raw;
}

export function activityTimelineItem(activity: ActivityDto): TimelineItem {
  return {
    id: String(activity.id),
    title: `${humanizeStatus(activity.type)} · ${humanizeStatus(activity.entity_type)}`,
    description: summarizeActivityDetail(activity.detail),
    timestamp: activity.created_at,
    icon: ACTIVITY_ICONS[activity.type] ?? Clock,
    tone: ACTIVITY_TONES[activity.type] ?? "neutral",
  };
}
