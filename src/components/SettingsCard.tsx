import { lazy, Suspense, type ReactNode } from "react";

import type { Message } from "@/state/store";
import type { SettingsCardId } from "../../shared/app-settings";
import { SettingsLook } from "./SettingsPrimitives";

const AiSignIn = lazy(() => import("./EnginesSettings").then((module) => ({ default: module.AiSignInSettings })));

const CARDS: Partial<Record<SettingsCardId, { control: () => ReactNode }>> = {
  "ai-sign-in": { control: () => <AiSignIn /> },
};

export function SettingsCard({ message }: { message: Message }) {
  const card = message.settingsCard && Object.hasOwn(CARDS, message.settingsCard.id) ? CARDS[message.settingsCard.id] : null;
  if (!card) return <p dir="auto" className="max-w-[600px] text-[15px] leading-relaxed text-ink">{message.text}</p>;
  return (
    <SettingsLook.Provider value={true}>
      <div data-settings-card={message.settingsCard!.id} data-settings-look="simple" className="flex w-full max-w-[600px] flex-col gap-2">
        <Suspense fallback={null}>{card.control()}</Suspense>
      </div>
    </SettingsLook.Provider>
  );
}
