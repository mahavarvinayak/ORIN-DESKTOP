import { useState, type FormEvent } from "react";

import { MessageSquareReply } from "lucide-react";

import { crmClient } from "../api/client";
import { useCrmMutation } from "../hooks/useCrmMutation";
import { SURFACE } from "../lib/ui";
import type { MessageCreate, MessageDto } from "../types";
import { MutationNotice } from "./MutationNotice";

const INPUT_CLASS =
  "h-8 w-full rounded-lg border border-hairline bg-inset px-2.5 text-[13px] text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus";
const BODY_CLASS =
  "min-h-24 w-full resize-y rounded-lg border border-hairline bg-inset px-2.5 py-2 text-[13px] text-ink placeholder:text-ink-tertiary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus";

export interface ReplyComposerProps {
  replyTo: MessageDto;
  onCreated?: (message: MessageDto) => void;
}

function replySubject(subject: string): string {
  return /^re:/iu.test(subject.trim()) ? subject : `Re: ${subject}`;
}

/** Drafts an OUT message against the person and opportunity of the reply it answers. */
export function ReplyComposer({ replyTo, onCreated }: ReplyComposerProps) {
  const [subject, setSubject] = useState(() => replySubject(replyTo.subject));
  const [body, setBody] = useState("");

  const create = useCrmMutation<MessageCreate, MessageDto>({
    mutationFn: (input) => crmClient.create("messages", input),
    onSuccess: (message) => {
      setBody("");
      onCreated?.(message);
    },
    successToast: () => "Reply draft saved",
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = body.trim();
    if (text === "") return;
    void create.mutate({
      direction: "OUT",
      channel: replyTo.channel === "BOTH" ? "EMAIL" : replyTo.channel,
      person_id: replyTo.person_id,
      opportunity_id: replyTo.opportunity_id,
      campaign_id: replyTo.campaign_id,
      subject: subject.trim() === "" ? replySubject(replyTo.subject) : subject.trim(),
      body: text,
      status: "DRAFT",
    });
  };

  return (
    <section aria-label="Reply composer" className={`${SURFACE} mt-4 p-4`}>
      <h2 className="text-[14px] font-semibold text-ink">Reply to {replyTo.subject}</h2>
      <form onSubmit={submit} className="mt-3 space-y-2">
        <label className="block text-[11px] text-ink-tertiary">
          Subject
          <input
            type="text"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            className={`mt-1 ${INPUT_CLASS}`}
          />
        </label>
        <label className="block text-[11px] text-ink-tertiary">
          Reply
          <textarea
            value={body}
            onChange={(event) => setBody(event.target.value)}
            placeholder="Write the reply…"
            className={`mt-1 ${BODY_CLASS}`}
          />
        </label>
        <div className="flex justify-end">
          <button
            type="submit"
            className="ui-button ui-button-sm"
            disabled={create.pending || body.trim() === ""}
          >
            <MessageSquareReply size={14} aria-hidden="true" />
            Save reply draft
          </button>
        </div>
      </form>
      <MutationNotice toast={create.toast} />
    </section>
  );
}
