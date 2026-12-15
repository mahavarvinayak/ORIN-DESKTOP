import type { CloudOperation } from "./cloud-operation";
import type { CloudPower, CloudSetupStep } from "./cloud-home";

export type CloudListStatus = "checkout" | "setting_up" | "ready" | "stopped" | "payment_problem" | "ended" | "offline";
/** The Admin's six colour swatches. */
export type CloudSwatch = "blue" | "green" | "amber" | "rose" | "violet" | "slate";
/** One Cloud of the verified session's `clouds` (contract v1), as this app reads it: never an address a page gave. */
export interface CloudListEntry {
  id: string;
  name: string;
  color: CloudSwatch | null;
  role: "owner" | "admin" | "member";
  tier: string | null;
  /** Where it runs: ORIN Cloud, or a server of the person's own. */
  runsOn: "cloud" | "server";
  status: CloudListStatus;
  origin: string | null;
  /** The addresses it answered at before it moved to another provider, when the Admin says: never its `origin`. */
  formerOrigins?: string[];
  /** A Team or Business Cloud: the team behind its People. */
  teamId: string | null;
  /** The account's oldest open Cloud of its own: My Cloud. */
  primary: boolean;
  /** False for a server or computer of the person's own that signed in with their account (absent: ORIN runs or
   * manages it). */
  managed: boolean;
  /** While it is set up: the step it is at and how far along it is (0 to 1), when the Admin says. */
  setup?: { step?: CloudSetupStep; progress?: number };
  /** When the Admin last heard from it (ms). */
  lastSeenAt?: number;
  /** The ORIN version it runs, for an update reminder. */
  version?: string;
  /** Ended, stopped or with a payment problem, its files still kept: when they are deleted (ms). */
  deleteAfter?: number;
  /** Its owner may take it off their list (one of their own, in no team, that ended or was never paid for): the Admin's word. */
  removable?: true;
  /** A Ready Cloud whose plan sleeps: whether it is asleep now. */
  power?: CloudPower;
  /** An operation of the Admin's own has it down now. */
  operation?: CloudOperation;
}
/**
 * The account's own plan's renewal, as the Admin says it for the account that pays (display only): a free trial (`trial`), its
 * renewal off (`cancelled`), when it renews (`renewsAt`) or, once cancelled, ends (`endsAt`; null: the end of the period paid
 * for), how many days its files are kept once it stops (`keptDays`, parts of a day allowed; null: not known), and a Team Cloud's
 * name (`team`), which stops for everyone in it.
 */
export interface CloudRenewal { trial: boolean; cancelled: boolean; renewsAt: number | null; endsAt: number | null; keptDays: number | null; team?: string }
/** Why an organization can't be added to the Team plan now. */
export type OrganizationBlock = "no_team_plan" | "limit" | "rate" | "off";
/** The session's `organizations`: the Team plan this account pays for, whether ＋ may add an organization to it now (else
 * why), and how many it has of how many. */
export interface CloudOrganizations { planCloudId: string; canAdd: boolean; blocked?: OrganizationBlock; count: number; max: number }
