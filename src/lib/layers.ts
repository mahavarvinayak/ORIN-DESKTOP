/** The Layers settings surface's link to the server's `/api/layers`, and the wire shapes it reads. */

import { serverFetch } from "@/lib/relay-server";

const BASE = "/api/layers";

export type LayerStatus = "enabled" | "disabled";

export type LayerHealth = "ready" | "degraded" | "incompatible" | "unknown";

/** One registered layer, as `GET /api/layers` lists it. */
export interface LayerRow {
  id: string;
  name: string;
  kind: string;
  version: string;
  status: LayerStatus;
  health: LayerHealth;
  enabled: boolean;
  installed?: boolean;
  installing?: boolean;
  error?: string | null;
}

export interface LayerToggleResult {
  id: string;
  enabled: boolean;
}

/** Provisioning runs in the background: 202 says it started, not that it finished. */
export interface LayerProvisionResult {
  id: string;
  status: "provisioning";
}

export interface LayerUninstallResult {
  id: string;
  uninstalled: boolean;
  preserved: boolean;
}

/** A failed layers request, already carrying the server's message. */
export class LayersApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "LayersApiError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function errorFromResponse(response: Response): Promise<LayersApiError> {
  const fallback = `${response.status} ${response.statusText}`.trim() || `HTTP ${response.status}`;
  try {
    const body: unknown = await response.json();
    if (isRecord(body) && typeof body.error === "string" && body.error.length > 0) {
      return new LayersApiError(body.error, response.status);
    }
  } catch {
    // Not every error response carries a JSON body.
  }
  return new LayersApiError(fallback, response.status);
}

async function requestJson<T>(path: string, method: "GET" | "POST", signal?: AbortSignal): Promise<T> {
  const response = await serverFetch(path, { method, headers: { accept: "application/json" }, signal });
  if (!response.ok) throw await errorFromResponse(response);
  return (await response.json()) as T;
}

function layerPath(id: string, action: string): string {
  return `${BASE}/${encodeURIComponent(id)}/${action}`;
}

export async function fetchLayers(signal?: AbortSignal): Promise<LayerRow[]> {
  const body = await requestJson<unknown>(BASE, "GET", signal);
  if (!Array.isArray(body)) throw new LayersApiError("The server sent an unexpected layer list.", 200);
  return body as LayerRow[];
}

export function setLayerEnabled(id: string, enabled: boolean): Promise<LayerToggleResult> {
  return requestJson<LayerToggleResult>(layerPath(id, enabled ? "enable" : "disable"), "POST");
}

export function provisionLayer(id: string): Promise<LayerProvisionResult> {
  return requestJson<LayerProvisionResult>(layerPath(id, "provision"), "POST");
}

export function uninstallLayer(id: string): Promise<LayerUninstallResult> {
  return requestJson<LayerUninstallResult>(layerPath(id, "uninstall"), "POST");
}
