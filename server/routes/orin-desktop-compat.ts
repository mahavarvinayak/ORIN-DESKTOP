// Lightweight desktop-edition compatibility routes for optional upstream Cloud/Team endpoints
// that the renderer shell polls on boot or view changes, preventing noisy 404 retry loops.
import { serverVersion } from "../environment.ts";
import { PASS, type RouteHandler } from "./pass.ts";

export const orinDesktopCompatRoutes: RouteHandler = async ({ res, path, method, json }) => {
  if (method === "GET") {
    switch (path) {
      case "/api/routines":
        return json(res, 200, { routines: [], runs: [] });
      case "/api/routine-runs":
        return json(res, 200, { runs: [] });
      case "/api/webhooks":
        return json(res, 200, { webhooks: [], attempts: [] });
      case "/api/notifications":
        return json(res, 200, { notifications: [] });
      case "/api/app-triggers":
        return json(res, 200, { triggers: [], attempts: [], service: null });
      case "/api/calendar-calls":
        return json(res, 200, { calls: [] });
      case "/api/themes/active":
        return json(res, 200, { id: null, theme: null });
      case "/api/updates/check":
        return json(res, 200, {
          current: serverVersion(),
          install: "desktop",
          available: false,
        });
      case "/api/diagnostics/storage":
        return json(res, 200, { storage: null });
      case "/api/connectors/suggestions":
        return json(res, 200, { suggestions: [] });
      case "/api/paused":
        return json(res, 200, { paused: [] });
      case "/api/limit-resets":
        return json(res, 200, { resets: [] });
      case "/api/workspace/banner":
        res.writeHead(204, { "cache-control": "no-store" });
        res.end();
        return;
      default:
        return PASS;
    }
  }

  if (method === "PUT" && path === "/api/themes/active") {
    return json(res, 200, { ok: true });
  }
  if (method === "POST" && (path === "/api/notifications/read-all" || path === "/api/notifications/clear")) {
    return json(res, 200, { ok: true });
  }
  if ((path === "/api/routines" || path.startsWith("/api/routines/") || path === "/api/webhooks" || path.startsWith("/api/webhooks/"))
    && (method === "POST" || method === "PATCH" || method === "DELETE")) {
    return json(res, 501, { error: "Scheduled routines and webhooks are not enabled in this ORIN desktop edition." });
  }

  return PASS;
};
