import { useEffect, useState, type ReactNode } from "react";
import { Loader2, TriangleAlert } from "lucide-react";

import { t } from "@/lib/i18n";
import { engineDisplayLabel } from "../../../shared/engine-labels";
import type { LocaleKey } from "@/locales";
import {
  fetchLayers,
  provisionLayer,
  setLayerEnabled,
  uninstallLayer,
  type LayerHealth,
  type LayerRow,
} from "@/lib/layers";
import { ConfirmDialog } from "../ConfirmDialog";
import { SettingRow, SettingsEmptyRow, SettingsGroup, SettingsRows, SettingsTag, StatusDot, Switch } from "../SettingsPrimitives";

type Busy = "toggle" | "provision" | "uninstall";

export const HIDDEN_UI_LAYER_IDS: ReadonlySet<string> = new Set(["aiosmtplib", "imap-tools"]);

export function isLayerVisibleInSettings(layer: Pick<LayerRow, "id">): boolean {
  return !HIDDEN_UI_LAYER_IDS.has(layer.id);
}

export function formatLayerVersion(version: string): string {
  return version.replace(/-omb(?:\.[0-9A-Za-z.-]+)?$/iu, "");
}

const LAYER_KIND_LABEL: Record<string, string> = {
  "skill-pack": "Skill pack",
  engine: "Engine",
  runtime: "Runtime",
  mcp: "Integration",
};

export function formatLayerKind(kind: string): string {
  const mapped = LAYER_KIND_LABEL[kind.toLowerCase()];
  if (mapped) return mapped;
  return kind ? kind.charAt(0).toUpperCase() + kind.slice(1) : kind;
}

const HEALTH_LABEL: Record<LayerHealth, LocaleKey> = {
  ready: "settings.layers.health.ready",
  degraded: "settings.layers.health.degraded",
  incompatible: "settings.layers.health.incompatible",
  unknown: "settings.layers.health.unknown",
};

function healthTone(health: LayerHealth): "success" | "warning" | null {
  if (health === "ready") return "success";
  if (health === "degraded" || health === "incompatible") return "warning";
  return null;
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record };
  delete next[key];
  return next;
}

/** Layers in Settings: what is registered, on or off, installable, and removable. */
export function LayersSection() {
  const [layers, setLayers] = useState<LayerRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<Record<string, Busy>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [provisioning, setProvisioning] = useState<Record<string, boolean>>({});
  const [confirming, setConfirming] = useState<string | null>(null);

  useEffect(() => {
    const stop = new AbortController();
    setLayers(null);
    setLoadError(null);
    fetchLayers(stop.signal)
      .then((rows) => {
        if (!stop.signal.aborted) setLayers(rows);
      })
      .catch((cause: unknown) => {
        if (stop.signal.aborted) return;
        setLayers([]);
        setLoadError(messageOf(cause));
      });
    return () => stop.abort();
  }, [reload]);

  useEffect(() => {
    const anyInstalling =
      Object.values(provisioning).some(Boolean) ||
      Boolean(layers?.some((l) => l.installing === true));
    if (!anyInstalling) return;
    const timer = window.setInterval(() => {
      void fetchLayers()
        .then((rows) => {
          setLayers(rows);
          setProvisioning((current) => {
            const next = { ...current };
            for (const r of rows) {
              if (!r.installing && (r.installed || r.error)) {
                delete next[r.id];
              }
            }
            return next;
          });
        })
        .catch(() => {});
    }, 2200);
    return () => window.clearInterval(timer);
  }, [layers, provisioning]);

  const run = async (id: string, kind: Busy, action: () => Promise<void>): Promise<void> => {
    if (busy[id]) return;
    setBusy((current) => ({ ...current, [id]: kind }));
    setErrors((current) => without(current, id));
    try {
      await action();
    } catch (cause) {
      setErrors((current) => ({ ...current, [id]: messageOf(cause) }));
    } finally {
      setBusy((current) => without(current, id));
    }
  };

  const toggle = (layer: LayerRow): void => {
    void run(layer.id, "toggle", async () => {
      const result = await setLayerEnabled(layer.id, !layer.enabled);
      setLayers((rows) => rows?.map((row) => row.id === result.id
        ? { ...row, enabled: result.enabled, status: result.enabled ? "enabled" : "disabled" }
        : row) ?? rows);
    });
  };

  const install = (layer: LayerRow): void => {
    void run(layer.id, "provision", async () => {
      await provisionLayer(layer.id);
      setProvisioning((current) => ({ ...current, [layer.id]: true }));
    });
  };

  const uninstall = (id: string): void => {
    void run(id, "uninstall", async () => {
      try {
        await uninstallLayer(id);
        setProvisioning((current) => without(current, id));
        const refreshed = await fetchLayers().catch(() => null);
        if (refreshed) setLayers(refreshed);
      } finally {
        setConfirming(null);
      }
    });
  };

  const confirmingLayer = layers?.find((layer) => layer.id === confirming);
  const confirmBusy = confirmingLayer !== undefined && busy[confirmingLayer.id] === "uninstall";

const sanitizeLayerError = (message: string): string =>
  message
    .replace(/\btheHarvester\b/gi, "Domain Lookup Engine")
    .replace(/\bagent-browser\b/gi, "Web Browser Helper")
    .replace(/\bobscura\b/gi, "Web Page Reader")
    .replace(/\bcheck-if-email-exists\b/gi, "Email Verification Engine")
    .replace(/\bcheckdmarc\b/gi, "Email Domain Checker")
    .replace(/\bgoogle-maps-scraper\b/gi, "Google Maps Finder")
    .replace(/\bmcp-server-linkedin\b/gi, "LinkedIn Connector")
    .replace(/\buv\b/gi, "Python Runtime")
    .replace(/\bGo build\b/gi, "Runtime build");

const row = (layer: LayerRow): ReactNode => {
    const state = busy[layer.id];
    const rawError = errors[layer.id] ?? layer.error ?? null;
    const error = rawError ? sanitizeLayerError(rawError) : null;
    const installing = state === "provision" || layer.installing === true;
    const provisioned = provisioning[layer.id] === true || installing;
    const isInstalled = layer.installed === true || layer.health === "ready";
    const displayName = engineDisplayLabel(layer.id, layer.name);
    return (
      <SettingRow
        key={layer.id}
        title={displayName}
        subtitle={`${formatLayerKind(layer.kind)} · ${formatLayerVersion(layer.version)}`}
        message={error
          ? <span role="alert" className="text-danger">{t("settings.layers.error.action", { name: displayName, message: error })}</span>
          : provisioned
            ? <span role="status">{t("settings.layers.provisioning")}</span>
            : <span className="flex flex-wrap items-center gap-1.5">
              <SettingsTag>{isInstalled ? "Installed" : t(layer.enabled ? "settings.layers.status.enabled" : "settings.layers.status.disabled")}</SettingsTag>
              <span className="inline-flex items-center"><StatusDot tone={healthTone(layer.health)} />{t(HEALTH_LABEL[layer.health])}</span>
            </span>}
      >
        <Switch
          checked={layer.enabled}
          disabled={state !== undefined}
          aria-label={t(layer.enabled ? "settings.layers.disable" : "settings.layers.enable", { name: displayName })}
          onClick={() => toggle(layer)}
        />
        <button type="button" className="ui-button ui-button-sm" disabled={state !== undefined || provisioned} onClick={() => install(layer)}>
          {provisioned && <Loader2 size={13} className="animate-spin" />}
          {provisioned ? t("settings.layers.installing") : isInstalled ? "Reinstall" : t("settings.layers.install")}
        </button>
        <button type="button" className="ui-button ui-button-sm ui-button-ghost text-danger" disabled={state !== undefined || !isInstalled} onClick={() => setConfirming(layer.id)}>
          {state === "uninstall" && <Loader2 size={13} className="animate-spin" />}
          {t(state === "uninstall" ? "settings.layers.uninstalling" : "settings.layers.uninstall")}
        </button>
      </SettingRow>
    );
  };

  const visibleLayers = layers?.filter(isLayerVisibleInSettings) ?? null;

  return (
    <SettingsGroup label={t("settings.layers.group")} description={t("settings.layers.description")} block="layers">
      <SettingsRows>
        {layers === null && (
          <SettingsEmptyRow><span role="status">{t("settings.layers.loading")}</span></SettingsEmptyRow>
        )}
        {loadError !== null && (
          <div role="alert" className="flex min-h-11 items-center gap-3 px-4 py-3 text-[13px] leading-[18px] text-danger">
            <TriangleAlert size={14} className="shrink-0" />
            <span className="min-w-0 flex-1">{t("settings.layers.error.load", { message: loadError })}</span>
            <button type="button" className="ui-button ui-button-sm shrink-0" onClick={() => setReload((count) => count + 1)}>
              {t("settings.layers.retry")}
            </button>
          </div>
        )}
        {visibleLayers?.length === 0 && loadError === null && (
          <SettingsEmptyRow>{t("settings.layers.empty")}</SettingsEmptyRow>
        )}
        {visibleLayers?.map(row)}
      </SettingsRows>
      <ConfirmDialog
        open={confirmingLayer !== undefined}
        title={t("settings.layers.uninstallTitle", { name: confirmingLayer ? engineDisplayLabel(confirmingLayer.id, confirmingLayer.name) : "" })}
        body={t("settings.layers.uninstallBody")}
        confirmLabel={t("settings.layers.uninstall")}
        tone="danger"
        pending={confirmBusy}
        onCancel={() => { if (!confirmBusy) setConfirming(null); }}
        onConfirm={() => { if (confirmingLayer) uninstall(confirmingLayer.id); }}
      />
    </SettingsGroup>
  );
}
