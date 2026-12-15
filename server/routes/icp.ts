// Owner/admin API for the ORIN ideal-customer profile. A client session never reaches these: request-auth denies any
// route not on its allow-list.
import { getCrmService } from "../crm/service.ts";
import { invalidateIcpContext } from "../icp-context.ts";
import { parseIcp, validateIcp, type IcpProfile } from "../icp.ts";
import { PASS, type RouteHandler } from "./pass.ts";

const PATH = "/api/icp";
const SETTING_KEY = "icp_profile";
const MAX_BODY_BYTES = 64_000;

function storedIcp(value: string | undefined): IcpProfile | null {
  if (value === undefined) return null;
  try {
    return parseIcp(JSON.parse(value));
  } catch {
    return null;
  }
}

export const icpRoutes: RouteHandler = async ({ req, res, path, method, auth, json, readBody }) => {
  if (path !== PATH) return PASS;
  if (!auth.scopes.includes("admin")) return json(res, 403, { error: "forbidden" });
  // callRoute's fake res has no setHeader; the real ServerResponse always does.
  if (typeof res.setHeader === "function") res.setHeader("Cache-Control", "no-store");

  const settings = getCrmService().repositories.settings;
  if (method === "GET") {
    const row = settings.get(SETTING_KEY);
    return json(res, 200, { icp: storedIcp(row?.value) });
  }
  if (method !== "PUT") return json(res, 405, { error: "method not allowed" });
  if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    return json(res, 415, { error: "content-type must be application/json" });
  }

  const result = validateIcp(await readBody(req, MAX_BODY_BYTES));
  if (!result.ok) return json(res, 400, { error: "invalid ICP profile", errors: result.errors });
  settings.set(SETTING_KEY, JSON.stringify(result.value));
  invalidateIcpContext();
  return json(res, 200, { icp: result.value });
};
