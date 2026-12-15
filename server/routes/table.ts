// server/index.ts runs this right after the auth gate, so every handler here is already authenticated.
import { getLayers } from "../layers/index.ts";
import { crmRoutes } from "./crm.ts";
import { createLayerRoutes } from "./layers.ts";
import { icpRoutes } from "./icp.ts";
import { licenseRoutes } from "./license.ts";
import { onboardingRoutes } from "./onboarding.ts";
import { ownMcpHttpRoutes } from "./own-mcp-http.ts";
import { dispatchRoutes, PASS, type RouteContext, type RouteHandler } from "./pass.ts";
import { webPanelRoutes } from "./web-panels.ts";

export { dispatchRoutes, PASS, type RouteContext, type RouteHandler };

let layerRoutesHandler: RouteHandler | null = null;
/** The layer routes are built on first request so importing the table never builds the layer host. */
export const layerRoutes: RouteHandler = (ctx) => {
  layerRoutesHandler ??= createLayerRoutes(getLayers());
  return layerRoutesHandler(ctx);
};

/** Modules with no wiring from index.ts are listed here; index.ts pushes the rest. */
export const ROUTES: RouteHandler[] = [ownMcpHttpRoutes, webPanelRoutes, licenseRoutes, crmRoutes, icpRoutes, onboardingRoutes, layerRoutes];
