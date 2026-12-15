import type { CloudColor } from "./cloud-buy";
import type {
  CloudCredit, CloudMachine, CloudOffer, CloudOfferPlan, CloudPurchase, CloudRoom, CloudTeam,
  CloudTrial, CloudTrialState, CloudUsage,
} from "./cloud-home";
import type { CloudListEntry, CloudOrganizations, CloudRenewal, CloudSwatch, OrganizationBlock } from "./cloud-list";
import type { CloudSignInBlocked, CloudSignInStartFailure, CloudSignInVerifyFailure } from "./cloud-signin";
import type { CloudFilesBridge } from "./cloud-sync";

/** Remove from list's answer: done (`removed`), refused by the Admin now, the Cloud no longer theirs (`gone`), an Admin
 * without it (`unsupported`), or no answer (`failed`). */
export type CloudRemoveOutcome = "removed" | "refused" | "gone" | "unsupported" | "failed";
export interface CloudAccountState {
  status: "signed-out" | "connecting" | "connected" | "reauth-required" | "unavailable";
  message?: string;
  enrollment?: { userCode: string; expiresAt: number };
  account?: { id: string; email: string };
  deviceId?: string;
  expiresAt?: number;
  /** Only a current server-verified session can include an entitlement
   * (verified within the last few minutes; a failed re-check keeps it).
   * `plan` "pro" means any paid plan; `tier` names it ("starter", "personal",
   * "pro", "max", or one newer than this app) when the Admin sends one. */
  entitlement?: { plan: "free" | "pro"; tier?: string; status: "active" | "inactive"; expiresAt: number | null; version: number };
  verifiedAt?: number;
  verifiedUntil?: number;
  /** Connected, but the last checks with OMB Cloud failed; the snapshot is the last verified one. */
  checking?: true;
  /** Not connected (unavailable, or the sign-in ended): the paid plan last
   * verified for this account, for display only. It activates nothing. */
  lastPlan?: { tier?: string; active: boolean };
  /** The person's Cloud home machine, when their plan has one. */
  machine?: CloudMachine;
  /** Connected: the teams this account is in, each with its Cloud; absent while it is in none. */
  teams?: CloudTeam[];
  /** Connected, with no Cloud of the account's own: the team it was invited into, which opens first, before any plan is
   * offered (the Admin's `landing`). */
  landing?: { teamId: string };
  /** Connected to an Admin that lists every Cloud of the person's (contract v1 `clouds`): each of them, My Cloud first.
   * Absent from an older Admin, whose `machine` and `teams` say everything. */
  clouds?: CloudListEntry[];
  /** With `clouds`: whether the Admin opens another Cloud's checkout now, and why not. */
  addCloud?: { canAdd: true } | { canAdd: false; blocked: CloudAddBlock };
  /** With `clouds`, for the account a Team plan with organizations is billed to: whether ＋ may add one to it now. */
  organizations?: CloudOrganizations;
  /** The newest ORIN release the Admin knows, while it follows releases (with `clouds`); absent otherwise. */
  latestVersion?: string;
  /** Another Cloud this app is buying (in the last 24 hours): its id, name, swatch and plan, when its checkout opened,
   * whether main keeps that page (`link`), and `done` once it was opened or announced. */
  /** `cloudId` null: a checkout the Admin said is still open, before the session lists its Cloud. */
  adding?: { cloudId: string | null; name: string; color: CloudSwatch | null; tier: string | null; startedAt: number; link?: true; done?: true };
  /** A payment OMB Cloud received and is still linking to this account. */
  purchase?: CloudPurchase;
  /** Connected: the free trial on this account's Cloud, when the Admin says (display only). */
  trial?: CloudTrial;
  /** Connected: the trial's Claude credit, while it lasts. */
  credit?: CloudCredit;
  /** Connected: what this account may buy now (the session's `offer`), for wording only. */
  offer?: CloudOffer;
  /** Connected with an active plan: its allowances and this month's use of them, and the bigger plans the app can move to (display only). */
  usage?: CloudUsage;
  /** Connected beside `usage`: the Cloud is short on room (display only; its plan moves through the usual upgrade). */
  room?: CloudRoom;
  /** A checkout this app opened (or a sign-in it started on the way to
   * one: `signIn`) in the last 24 hours: the plan, and when (Reopen checkout
   * starts the 30-minute watch again). `link`: main keeps its page, so Reopen
   * and Copy link use that same page. */
  checkout?: { plan: string; startedAt: number; signIn?: true; link?: true; done?: true };
  /** This app talks to the staging Admin (ORIN_CLOUD_STAGING=1): test payments, test Clouds. */
  staging?: true;
  /** Unavailable: the saved sign-in can't be read (`restore-failed`, offered after a few tries) or removed
   * (`signout-storage-failed`); `resetSaved()` clears it so the person can sign in again. */
  reset?: true;
  /** Signed in for this run only: the sign-in couldn't be saved on this computer after the person cleared the old one. */
  unsaved?: true;
  /** Connected: opening My Cloud waits for it to wake. */
  waking?: true;
  /** Connected: the plan's renewal, only while this account pays for a plan that runs: what Cancel and Keep act on (display only). */
  renewal?: CloudRenewal;
}
/** What Cancel or Keep my plan did: `cancelled` (with when it ends, from the Admin's answer),
 * `kept`, `browser` (this Admin can't do it from the app yet, so the Cloud page's billing opened instead), or `failed`
 * (nothing changed). */
export type CloudRenewalResult =
  | { outcome: "cancelled"; renewal: CloudRenewal | null; state: CloudAccountState }
  | { outcome: "kept"; state: CloudAccountState }
  | { outcome: "browser" }
  | { outcome: "failed"; state: CloudAccountState };
/** The email-code sign-in. `sent`: the code is on its
 * way (`resendAt`: when another may be asked for). `browser`: this Cloud signs
 * in only in the browser (single sign-on there, or an older Admin). */
export type CloudSignInStart =
  | { outcome: "sent"; email: string; expiresAt: number; resendAt: number; /** False: new accounts are closed, so only an existing one gets a code. */ signupOpen: boolean }
  | { outcome: CloudSignInStartFailure }
  | CloudSignInBlocked;
/** `signed-in`: stored and read like the browser sign-in; `wrong-code` says
 * the tries left; `expired` needs a new code. */
export type CloudSignInVerify =
  | { outcome: "signed-in"; state: CloudAccountState }
  | { outcome: "wrong-code"; triesLeft: number }
  | { outcome: Exclude<CloudSignInVerifyFailure, "wrong-code"> }
  | CloudSignInBlocked;
/** How the Cloud is shown in this app's switcher and Settings → Servers. */
export interface CloudHomeLook { name: string; color: CloudColor }
/** Why the Admin opens no other Cloud's checkout now (contract v1 `addBlocked`). */
export type CloudAddBlock = "cap" | "checkout_open" | "rate" | "signups_closed";
/** What buying another Cloud did: `opened` its checkout in the browser; `unsupported` (this Admin sells one Cloud per
 * account); `blocked` with the Admin's reason; or `failed` (nothing was opened). */
export type CloudAddResult =
  | { outcome: "opened"; state: CloudAccountState }
  | { outcome: "unsupported" | "failed" }
  | { outcome: "blocked"; blocked: CloudAddBlock };
/** What adding an organization did: `added` (its Cloud is being set up), `taken` (another of the plan's has that name),
 * `blocked` with the Admin's reason, `unsupported` (an Admin without organizations), or `failed` (nothing was added). */
export type OrganizationAddResult =
  | { outcome: "added"; cloudId?: string }
  | { outcome: "taken" | "unsupported" | "failed" }
  | { outcome: "blocked"; blocked: OrganizationBlock };
/** What opening a checkout did: `opened` in the browser; `signing-in` (signed
 * out, the browser signs in first); `conflict` (the account changed, now read
 * again); `rate-limited`; or `failed` (nothing was opened). */
export type CloudCheckoutOutcome = "opened" | "signing-in" | "conflict" | "rate-limited" | "failed";
export interface CloudCheckoutResult { outcome: CloudCheckoutOutcome; state: CloudAccountState }
/** What moving up to a bigger plan would cost now, from Dodo's own preview (US cents): `price` a month before tax, `chargeNow`
 * today with its `tax` (0 for a free trial, whose first charge becomes `price` on `nextBillingAt`). The confirmation stays in main. */
export interface CloudUpgradePreview { plan: string; from?: string; trial: boolean; price: number; chargeNow: number; tax: number; nextBillingAt?: number; expiresAt: number }
/** The Admin's refusals the app words itself. */
export type CloudUpgradeRefusal = "payment_failed" | "not_subscribed" | "already_on_plan" | "plan_change_unavailable" | "confirmation_required" | "price_changed" | "rate_limited";
/** `preview`: show it and ask; `settled`: a change already going through, where it is now; `browser`: this Admin doesn't change
 * plans from the app, so the Cloud page opened instead; `refused` with its code; `failed`: nothing changed. */
export type CloudUpgradePreviewResult =
  | { outcome: "preview"; preview: CloudUpgradePreview }
  | { outcome: "settled"; status: "upgraded" | "pending"; tier: string }
  | { outcome: "browser" }
  | { outcome: "refused"; code: CloudUpgradeRefusal }
  | { outcome: "failed" };
/** `upgraded`: on the new plan; `pending`: Dodo is still taking the payment; `unconfirmed`: no answer, so the session will say. */
export type CloudUpgradeResult =
  | { outcome: "upgraded" | "pending"; tier: string }
  | { outcome: "unconfirmed" }
  | { outcome: "refused"; code: CloudUpgradeRefusal }
  | { outcome: "failed" };
export interface CloudAccountBridge {
  state(): Promise<CloudAccountState>;
  begin(): Promise<CloudAccountState>;
  /** Only when the sign-in has ended: forget it and start a new one. */
  signInAgain(): Promise<CloudAccountState>;
  reopen(): Promise<CloudAccountState>;
  cancel(): Promise<CloudAccountState>;
  refresh(): Promise<CloudAccountState>;
  signOut(): Promise<CloudAccountState>;
  openDashboard(): Promise<CloudAccountState>;
  /** What this person may buy now, or null. */
  offer?(): Promise<CloudOffer | null>;
  /** Opens a checkout for a plan of the offer in the browser. */
  checkout?(plan: string, source: string): Promise<CloudCheckoutResult>;
  /** The email-code sign-in; the attempt and the token never reach the page. Absent on an older app. */
  signInStart?(email: string): Promise<CloudSignInStart>;
  signInVerify?(code: string): Promise<CloudSignInVerify>;
  signInCancel?(): Promise<void>;
  /** Clears a saved sign-in this computer can't read or remove (state `reset`), so a new one can start. Absent on an older app. */
  resetSaved?(): Promise<CloudAccountState>;
  /** The checkout this app opened, again (never a new one while main keeps it); the plan and source only when none is kept. */
  reopenCheckout?(plan: string, source: string): Promise<CloudCheckoutResult>;
  /** Copies that checkout's page to the clipboard in main; false when none is kept. */
  copyCheckoutLink?(): Promise<boolean>;
  /** "Email me when I can add another". */
  interest?(): Promise<void>;
  /** Moving up to a bigger plan: what it costs now (changes nothing), then the change, only after this app's own preview of it. Absent on an older app. */
  upgradePreview?(plan: string, source: string): Promise<CloudUpgradePreviewResult>;
  upgrade?(plan: string, source: string): Promise<CloudUpgradeResult>;
  /** The Cloud's name and colour (chosen while it is set up), and saving them. */
  look?(): Promise<CloudHomeLook>;
  setLook?(name: string, color: string): Promise<CloudHomeLook>;
  /** The buying sheet is open on this page (main then opens the ready Cloud there rather than notifying). */
  sheet?(open: boolean): Promise<void>;
  /** The sheet showed the ready Cloud: the purchase is over. */
  readySeen?(): Promise<void>;
  /** Lists the Cloud machine under Servers and opens it in this window. */
  connectHome(): Promise<CloudAccountState>;
  /** The same, opening the Cloud's Settings on its phone pairing. */
  connectHomeForPhone(): Promise<CloudAccountState>;
  /** Opens a team's Cloud in this window, as the switcher does: one the verified session lists, by its id. Absent on an older app. */
  openTeam?(teamId: string): Promise<void>;
  /** Cancel trial / Cancel plan, and Keep my plan. The Cloud is the verified session's own, never the page's. Absent on an older app. */
  cancelPlan?(): Promise<CloudRenewalResult>;
  keepPlan?(): Promise<CloudRenewalResult>;
  onState(callback: (state: CloudAccountState) => void): () => void;
  files?: CloudFilesBridge;
}
/** Who is signed in on this device, as the You menu shows it. `signIn`: this account's sign-in has ended here. */
export interface AccountRow { id: string; email: string; signIn?: true }
export interface AccountsView { active: AccountRow | null }
export interface AccountSwitchResult { outcome: "switched" | "signed-out" | "moving" | "sign-in" | "gone" | "failed"; email?: string; view: AccountsView }
/** What a click on a place of another account answers when it didn't switch: nothing moved. `sign-in`: that sign-in has ended. */
export interface RailOpenResult { outcome: "switched" | "moving" | "sign-in" | "gone" | "failed"; email?: string }
/** `added`: kept signed in, not switched to, while this computer's move finishes; `already`: that account is the one signed in. */
export type AccountAddResult =
  | { outcome: "switched" | "added" | "already"; email?: string; view: AccountsView }
  | { outcome: "wrong-code"; triesLeft: number }
  | { outcome: Exclude<CloudSignInVerifyFailure, "wrong-code"> }
  | CloudSignInBlocked;
/** This app's own pages only: main refuses any other page. Absent on an older app. */
export interface AccountsBridge {
  list(): Promise<AccountsView>;
  /** Removes that account from this device; the window goes to another signed in here, else the app is signed out. */
  signOut(id: string): Promise<AccountSwitchResult>;
  /** Add another account: the active account goes on until this succeeds. The attempt and the token stay in main. */
  addStart(email: string): Promise<CloudSignInStart>;
  addVerify(code: string): Promise<AccountAddResult>;
  addBrowser(): Promise<{ outcome: "browser" | "failed"; code?: string }>;
  addReopen(): Promise<void>;
  /** How the browser's way ended, asked once the list changes: null until it has. */
  addResult(): Promise<{ outcome: "switched" | "added" | "already" | "failed"; email?: string } | null>;
  addCancel(): Promise<void>;
  sheetPending(): Promise<boolean>;
  sheetClosed(): Promise<void>;
  onChanged(callback: () => void): () => void;
  onOpenSheet(callback: () => void): () => void;
}
/** Any place's own page, from the person's click: the accounts sheet opens on the rail's page, and this page learns nothing of them. */
export interface AccountSheetBridge {
  offered(): Promise<boolean>;
  open(): Promise<void>;
  /** Who is signed in to the account on this device; null on a page that is not the person's own. */
  who(): Promise<{ signedIn: boolean; email: string | null } | null>;
}
/** On the person's own Cloud, open in this app's window: the plan, read
 * only, Manage in the browser, and Sign in again. No account, credential or address. */
/** `signin`: this computer's sign-in ended; `tier` names the plan last verified, if any. */
export interface CloudPlanSnapshot {
  status: "paid" | "attention" | "checking" | "signin" | "none";
  tier?: string;
  /** Verified: the free trial on the Cloud and its Claude credit. */
  trial?: CloudTrial;
  credit?: CloudCredit;
  /** The trial's popup due now, not yet shown today on either page. */
  notice?: CloudTrialState;
  /** Verified: the plan sleeps when idle. */
  sleeps?: true;
  /** This window's home is this Cloud: the person's bots moved here. */
  home?: true;
  /** Verified, with an active plan: its allowances and their use this month (the usage meter). */
  usage?: CloudUsage;
  /** Verified, beside `usage`: this Cloud is short on room, and the plan that fixes it or a tip (the room card). */
  room?: CloudRoom;
  /** Verified, while this account pays for a plan that runs: what Cancel and Keep act on. */
  renewal?: CloudRenewal;
}
export interface CloudPlanBridge {
  state(): Promise<CloudPlanSnapshot>;
  manage(): Promise<void>;
  /** This device's ORIN Cloud sign-in, again, once it has ended: only from the person's click. */
  signIn?(): Promise<void>;
  /** The trial's popup due now was shown: main shows it no more today. Absent on an older app. */
  noticeSeen?(): Promise<void>;
  /** The plans on sale with what each includes, from the Admin's public catalog (none when it can't be read); null where no
   * prompt to upgrade is shown (an organization's desktop, another Cloud's page). Absent on an older app, whose main lets
   * none of the prompts' upgrades through. */
  plans?(): Promise<CloudOfferPlan[] | null>;
  /** The usage meter's Upgrade: the preview, then the change (only from the person's click). Absent on an older app. */
  upgradePreview?(plan: string, source: string): Promise<CloudUpgradePreviewResult>;
  upgrade?(plan: string, source: string): Promise<CloudUpgradeResult>;
  /** Cancel trial / Cancel plan and Keep my plan on the Cloud's own page (only from the person's click). Absent on an older app. */
  cancel?(): Promise<CloudRenewalResult>;
  keep?(): Promise<CloudRenewalResult>;
  /** The room card's Not now, and Restart now after its upgrade (only from the person's click). Absent on an older app. */
  roomNotNow?(id: string): Promise<boolean>;
  restartNow?(): Promise<"restarting" | "current" | "failed">;
}
