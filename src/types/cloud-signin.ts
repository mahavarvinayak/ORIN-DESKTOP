export type CloudSignInStartFailure = "sso" | "rate-limited" | "browser" | "invalid-email" | "failed";
export type CloudSignInVerifyFailure = "wrong-code" | "expired" | "sso" | "two-factor" | "signup-closed" | "device-limit" | "rate-limited" | "browser" | "failed";
/** Why a new sign-in can't start now: `busy` (a moment), `signed-in`, `saved` (a saved sign-in this computer can't read or
 * remove; `reset` once clearing it is offered) or `connecting` (one in the browser is under way). */
export type CloudSignInBlockReason = "busy" | "signed-in" | "saved" | "connecting";
export interface CloudSignInBlocked { outcome: "blocked"; reason: CloudSignInBlockReason; reset?: true }
