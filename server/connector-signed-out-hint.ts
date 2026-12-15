import { annotateFailedCall } from "./connector-scope-hint.ts";
import { connectorCallFromFrame, serviceSlugFor, serviceSlugForCandidates } from "./connector-verdict.ts";

const SIGNED_OUT = /USER_NOT_LOGGED_IN|not logged in|no (?:active )?connected account|connected account (?:not found|is not active|is inactive|has expired)|invalid authentication credentials|\bunauthenticated\b|\b401\b|invalid_grant/i;

function signedOutHint(services: string[]): string {
  const apps = services.length ? services.join(", ") : "The app";
  const target = services.length ? `with toolkits ${JSON.stringify(services)}` : "for that app";
  return `ORIN note: ${apps} is signed out (its sign-in expired or was revoked), so this call did not run. Call COMPOSIO_MANAGE_CONNECTIONS ${target} to show the person a card that reconnects it, then end this turn. If no card can be shown, tell the person to open Connected apps, go to the Connected tab and choose Reconnect on the app. Do not retry this call before they reconnect.`;
}

export function withSignedOutHint<T>(request: unknown, response: T, connectedServices: readonly string[]): T {
  const call = connectorCallFromFrame(request);
  const services = (tools: readonly string[]) => [
    ...new Set(
      tools.flatMap((tool) => {
        const service = tool.startsWith("COMPOSIO_")
          ? null
          : serviceSlugForCandidates(tool, connectedServices) ?? serviceSlugFor(tool);
        return service ? [service] : [];
      }),
    ),
  ];
  annotateFailedCall(response, SIGNED_OUT, (failed: readonly string[]) => signedOutHint(services(failed)), call.kind === "tools" ? call.names : []);
  return response;
}

