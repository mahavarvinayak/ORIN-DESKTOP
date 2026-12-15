import { ArrowUpRight, KeyRound, Loader2, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useStoreActions, useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { EngineGroupLabel } from "@/components/EngineGroupLabel";
import { EngineSetup, installCommandFor } from "@/components/EngineSetup";
import { InstanceProviderMark } from "@/components/ProviderIcons";
import { WindowDragStrip } from "@/components/DesktopCapabilities";
import { UniversalApiConnectCard } from "@/components/UniversalApiConnectCard";
import { splitEngineRail } from "@/lib/engine-rail";
import { t } from "@/lib/i18n";
import { productName } from "../lib/brand";
import { openKeySettings } from "./keys/key-focus";

export function NoEngines() {
  const instances = useStoreSelector((state) => state.instances);
  const dispatch = useStoreDispatch();
  const { refreshInstances } = useStoreActions();
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const [rechecking, setRechecking] = useState(false);
  const recheck = async () => {
    setRechecking(true);
    try {
      await refreshInstances();
    } finally {
      setRechecking(false);
    }
  };

  if (remoteClient) {
    return (
      <main className="relative flex h-full min-w-0 flex-1 items-center justify-center bg-app px-6">
        <WindowDragStrip />
        <div className="max-w-[520px] rounded-2xl border border-hairline/40 bg-card p-6 text-center">
          <h1 className="text-[20px] font-semibold text-ink">{t("noEngines.remote.title")}</h1>
          <p className="mt-2 text-[14px] leading-relaxed text-ink-secondary">
            {t("noEngines.remote.body", { app: productName() })}
          </p>
          <button onClick={() => void recheck()} disabled={rechecking} className="mt-5 rounded-lg bg-raised px-3 py-2 text-[13px] text-ink hover:bg-raised-hover disabled:opacity-60">
            {t(rechecking ? "common.checking" : "common.checkAgain")}
          </button>
        </div>
      </main>
    );
  }

  const engines = instances
    .filter((i) => i.install)
    .sort((a, b) => {
      const aCmd = installCommandFor(a.install) ? 0 : 1;
      const bCmd = installCommandFor(b.install) ? 0 : 1;
      return aCmd - bCmd;
    });

  return (
    <main className="relative flex h-full min-w-0 flex-1 flex-col overflow-y-auto bg-app">
      <WindowDragStrip />
      <div className="mx-auto w-full max-w-[620px] px-6 py-10">
        <h1 className="text-[20px] font-semibold text-ink">{t("noEngines.title")}</h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-ink-secondary">
          {t("noEngines.intro", { app: productName() })}
        </p>

        {/* Universal Any-API Connector right on the Agent Roster */}
        <div className="mt-6">
          <UniversalApiConnectCard compact />
        </div>

        <div className="mt-6 flex flex-col gap-2.5">
          {(() => {
            const { subscription, api, custom } = splitEngineRail(engines);
            const card = (instance: (typeof engines)[number]) => (
              <div key={instance.instanceId} className="min-w-0 overflow-hidden rounded-xl border border-hairline/40 bg-card p-3.5">
                <div className="flex min-w-0 items-center gap-2 text-[14px] font-medium text-ink">
                  <span className="shrink-0"><InstanceProviderMark instance={instance} size={16} /></span>
                  <span className="min-w-0 flex-1 truncate" title={instance.displayName}>{instance.displayName}</span>
                </div>
                <div className="mt-0.5 min-w-0 overflow-hidden break-words">
                  <EngineSetup
                    instance={instance}
                    intent={instance.access === "custom" ? "inject" : "cloud"}
                  />
                </div>
              </div>
            );
            return (
              <>
                {subscription.length > 0 && <EngineGroupLabel className="px-1">{t("engines.cloud")}</EngineGroupLabel>}
                {subscription.map(card)}
                {api.length > 0 && window.ogb?.remoteClient?.active !== true && (
                  <button
                    type="button"
                    data-no-engines-api-keys
                    onClick={() => dispatch(openKeySettings())}
                    className="flex min-w-0 items-center gap-3 overflow-hidden rounded-xl border border-hairline/40 bg-card p-3.5 text-left hover:bg-control/40"
                  >
                    <KeyRound size={16} className="shrink-0 text-ink-secondary" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium text-ink">{t("cloudSignIn.apiKey")}</span>
                      <span className="block truncate text-[12px] text-ink-secondary">{t("cloudSignIn.apiKeyHint")}</span>
                    </span>
                    <ArrowUpRight size={14} className="shrink-0 text-ink-secondary" />
                  </button>
                )}
                {custom.length > 0 && <EngineGroupLabel className="px-1 pt-1">{t("engines.local")}</EngineGroupLabel>}
                {custom.map(card)}
              </>
            );
          })()}
        </div>

        <button
          onClick={recheck}
          disabled={rechecking}
          className="mt-6 flex items-center gap-2 rounded-lg bg-raised px-3 py-2 text-[13px] text-ink hover:bg-raised-hover disabled:opacity-60"
        >
          {rechecking ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          {rechecking ? t("common.checking") : t("common.checkAgain")}
        </button>
      </div>
    </main>
  );
}
