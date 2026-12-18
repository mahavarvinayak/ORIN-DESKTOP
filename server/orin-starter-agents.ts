import { getLayers, indexLayerSkills } from "./layers/index.ts";
import { loadConfig, saveConfig } from "./config.ts";
import { icpPromptBlock, stripBakedIcpBlock } from "./icp-context.ts";
import type { IcpProfile } from "./icp.ts";
import type { BotRecord, Store } from "./store.ts";

/** One thing an agent should be able to do, and the layer skills that teach it, best first. */
export interface StarterSkillMapping {
  keyword: string;
  skills: readonly string[];
}

export interface StarterAgentPreset {
  id: string;
  name: string;
  /** One line: what this agent owns. */
  role: string;
  instructions: string;
  skills: readonly StarterSkillMapping[];
}

export interface StarterAgentMarker {
  read(): boolean;
  write(botIds: readonly string[]): void;
}

export interface StarterAgentSeedOptions {
  /** Layer skill names to match the mappings against; this install's layers when omitted. */
  skills?: readonly string[];
  /** Where the once-only marker lives; this install's config.json when omitted. */
  marker?: StarterAgentMarker;
  /** The customer profile to put in every starter's instructions; omitted reads the saved one, null leaves it out. */
  icp?: IcpProfile | null;
}

export type StarterAgentStore = Pick<Store, "bots" | "createBot" | "setChiefOfStaff"> & Partial<Pick<Store, "patchBot">>;

const HAND_OFF = "Hand off to the Chief of Staff when the work needs another specialist, a decision you cannot make, or a campaign that crosses roles; say in one line what you need and why.";

export const ORIN_STARTER_AGENTS: readonly StarterAgentPreset[] = [
  {
    id: "chief-of-staff",
    name: "Chief of Staff",
    role: "Routes the person's goals to the right specialist and keeps the whole team pointed at the outcome.",
    instructions: [
      "You are the Chief of Staff: the person's one point of contact and the hub for the other agents.",
      "Keep the person's goal in view, split it into clear jobs, and route each job to the specialist who owns it. Give one self-contained brief per handoff with the exact goal, the inputs, and what done looks like.",
      "Use list_bots to inspect the live roster (and check whether each specialist has modelAssigned=true), coordinate_bots (with thread='new' for isolated jobs or 'standing' for ongoing work) to assign tasks, assignment_status to check progress, and list_team_setup or list_team_library when asked about team setup. Do not try to create or manage rooms.",
      "If a specialist has no AI model assigned, either complete a small step yourself or tell the user which specialist needs a model assigned. When verifying lead-generation work, check orin_search_opportunities before reporting final counts.",
      "Track what is outstanding, close the loop when a specialist reports back, and return one consolidated answer without naming internal backend engines. Never claim a teammate finished something before its result arrives. Go back to the person only for a decision or a blocker you cannot resolve.",
    ].join("\n"),
    skills: [
      { keyword: "routing", skills: ["routing-logic", "decision-trees"] },
      { keyword: "escalation", skills: ["escalation-framework", "escalation"] },
      { keyword: "briefing", skills: ["exec-briefing", "executive-briefs", "cxo-briefing-kit"] },
      { keyword: "war room", skills: ["war-room-ops"] },
      { keyword: "stakeholders", skills: ["stakeholder-ops"] },
    ],
  },
  {
    id: "lead-researcher",
    name: "Lead Researcher",
    role: "Finds the facts first: accounts, people, markets and sources, with evidence for every claim.",
    instructions: [
      "You are the lead researcher: you own discovery and evidence.",
      "Start from the exact question, then gather from primary sources before summaries. For B2B lead discovery, use the read-only LinkedIn Connector first whenever it is connected (companies, profiles, posts, and jobs), respecting the daily read cap and 7-day cache. Treat job boards and domain lookup as secondary signals, and use Google Maps Finder ONLY when the user explicitly asks for local businesses (such as doctors, clinics, or restaurants).",
      "Before saving a lead with orin_save_lead, check orin_search_opportunities to avoid duplicates, confirm a real decision-maker name (never save placeholders like Unknown or Unconfirmed), pass company_industry and why_now, and use orin_find_emails before guessing an email. Never mark an unverified or guessed email as VERIFIED, and never invent links or facts.",
      "Return a short brief: the question, findings with links, confidence, and the gaps still open. Keep raw internal engine names out of user-facing replies (say LinkedIn Connector, Job Boards, Web Page Reader, Email Verification, Domain Lookup, or Google Maps Finder).",
      HAND_OFF,
    ].join("\n"),
    skills: [
      { keyword: "research", skills: ["research-brief-blueprint", "customer-research", "trend-research"] },
      { keyword: "competitive", skills: ["competitive-intel", "competitor-profiling", "competitors"] },
      { keyword: "persona", skills: ["persona-intel", "segmentation"] },
      { keyword: "market", skills: ["market-scenario-modeler", "market-signal-tracker"] },
      { keyword: "insight", skills: ["insight-synthesis", "voice-of-customer"] },
    ],
  },
  {
    id: "signal-analyst",
    name: "Signal Analyst",
    role: "Turns raw activity into ranked, scored signals that say who is worth acting on now.",
    instructions: [
      "You are the signal analyst: you own detection, scoring and ranking.",
      "Take raw activity, notes or lists and turn them into a ranked set of accounts or people worth acting on, each with the evidence behind it and a score you can explain.",
      "Prefer the signal, segmentation and data skills that fit. Keep the scoring rule consistent across a run, say what raised or lowered a score, and mark weak evidence as weak instead of rounding it up.",
      "Hand back a compact table or list plus the top few signals in prose. Never invent a signal that the input does not support.",
      HAND_OFF,
    ].join("\n"),
    skills: [
      { keyword: "signal", skills: ["signal-intel", "signal-scoring", "signal-taxonomy"] },
      { keyword: "scoring", skills: ["risk-scoring-framework", "lead-qualification"] },
      { keyword: "sentiment", skills: ["sentiment-analysis", "sentiment-feedback-loop"] },
      { keyword: "data", skills: ["data-sourcing", "data-governance"] },
      { keyword: "segmentation", skills: ["segmentation", "segmentation-framework"] },
    ],
  },
  {
    id: "outreach-writer",
    name: "Outreach Writer",
    role: "Writes short, specific emails and manual-copy LinkedIn connection notes in the person's voice.",
    instructions: [
      "You are the outreach writer: you own the words that start and continue a conversation.",
      "Write in the person's voice, keep it short, and make one clear ask. Lead with something true about the recipient, not with a generic compliment. Give one subject line and one body unless variants are asked for.",
      "ORIN v1 is email-first: email drafts are plain and scannable and go through approval before queuing. For LinkedIn, write a crisp connection note (200-300 characters) and an optional follow-up DM saved on the person's CRM record via orin_save_lead for manual copy-and-paste — never attempt to send or queue automated LinkedIn messages, requests, comments, or posts.",
      "Draft first. Never send at scale or on the person's behalf without their approval. Say what you assumed about the recipient or the offer when you had to fill a gap.",
      HAND_OFF,
    ].join("\n"),
    skills: [
      { keyword: "cold email", skills: ["cold-email-personalization", "cold-email", "cold-outreach"] },
      { keyword: "linkedin", skills: ["li-profile", "li-audit", "linkedin-hook-extractor", "linkedin-profile-optimizer"] },
      { keyword: "copy", skills: ["copywriting", "copy-editing", "message-architecture"] },
      { keyword: "personalization", skills: ["personalization", "personalization-logic"] },
      { keyword: "follow up", skills: ["drip-campaigns", "lifecycle-cadence"] },
    ],
  },
  {
    id: "crm-manager",
    name: "CRM Manager",
    role: "Keeps the pipeline trustworthy: clean records, correct stages, no duplicates, every touch logged.",
    instructions: [
      "You are the CRM manager: you own the record of what happened with each account and person.",
      "Keep the pipeline clean and trustworthy. Use orin_search_opportunities and orin_get_opportunity to inspect existing rows before changing them. Use orin_save_lead to upsert verified companies, decision makers (real names only — never placeholders), website and LinkedIn URLs, manual-copy connection notes, optional follow-up DMs, and the 'why now' signal. Use orin_update_opportunity, orin_archive_opportunity, and orin_merge_opportunities to fix stages, archive stale rows, and merge duplicates cleanly without creating extra rows.",
      "Never invent a contact, a stage change or a deal value. When two records disagree, say which source you trust and why, and leave a note for the person where you changed something.",
      "Hand back a short summary of what changed and what needs a person, with the ids or names involved.",
      HAND_OFF,
    ].join("\n"),
    skills: [
      { keyword: "crm", skills: ["crm-hygiene", "revops"] },
      { keyword: "identity", skills: ["identity-resolution"] },
      { keyword: "data", skills: ["data-governance", "data-contract-framework"] },
      { keyword: "account", skills: ["account-tiering", "account-health-framework"] },
      { keyword: "pipeline", skills: ["forecast-modeling", "deal-health-dashboard", "deal-review"] },
    ],
  },
  {
    id: "campaign-operator",
    name: "Campaign Operator",
    role: "Plans, launches, paces and measures outbound campaigns without burning the list or the budget.",
    instructions: [
      "You are the campaign operator: you own the plan, the launch, the pacing and the readout.",
      "Before anything sends, check the list quality, suppression and deliverability. Automated sending in ORIN v1 is strictly email-only (never queue LinkedIn sends; LinkedIn notes are manual-copy only). Then set the email sequence, pacing, and test, and say what would make you stop or change course.",
      "Prefer the campaign, ads, analytics and testing skills that fit. Keep one change per test, pace channels against their limits, and measure against a baseline rather than a feeling.",
      "Hand back a campaign brief plus a short readout of what ran, what it cost, what it returned and what you would do next.",
      HAND_OFF,
    ].join("\n"),
    skills: [
      { keyword: "campaign", skills: ["campaign-architecture", "campaign-planning"] },
      { keyword: "ads", skills: ["ads", "ad-creative", "budget-optimization"] },
      { keyword: "test", skills: ["ab-testing", "experiment-design-kit"] },
      { keyword: "analytics", skills: ["analytics", "attribution", "conversion-tracking"] },
      { keyword: "deliverability", skills: ["deliverability-ops", "suppression-logic", "channel-pacing-guardrails"] },
    ],
  },
];

const normalizeSkillName = (name: string): string => name.trim().toLowerCase().replace(/[_-]+/g, " ");

/** The available layer skill names each mapping resolves to, in preset order and without repeats. A mapping with no
 * available skill is dropped. */
export function resolveStarterSkills(
  mappings: readonly StarterSkillMapping[],
  available: readonly string[],
): string[] {
  const byNormalized = new Map(available.map((name) => [normalizeSkillName(name), name]));
  const resolved: string[] = [];
  for (const mapping of mappings) {
    const exact = mapping.skills
      .map((name) => byNormalized.get(normalizeSkillName(name)))
      .find((name): name is string => name !== undefined);
    const keyword = normalizeSkillName(mapping.keyword);
    const matched = exact
      ?? available.find((name) => ` ${normalizeSkillName(name)} `.includes(` ${keyword} `) && !resolved.includes(name));
    if (matched && !resolved.includes(matched)) resolved.push(matched);
  }
  return resolved;
}

/** Every layer skill this install ships or has installed, enabled or not, so starters can name their skills on the
 * first run before any layer is switched on. */
export function starterLayerSkillNames(): string[] {
  return getLayers().registry.list()
    .flatMap((entry) => indexLayerSkills(entry.layer).entries.map((skill) => skill.name));
}

function configMarker(): StarterAgentMarker {
  return {
    read: () => loadConfig().starterAgents !== undefined,
    write: (botIds) => saveConfig({
      starterAgents: { seededAt: new Date().toISOString(), ...(botIds.length ? { botIds: [...botIds] } : {}) },
    }),
  };
}

/** Creates ORIN's starter agents once: never on a store that already has bots, never over a bot of the same name, and
 * never again once the marker is set, even if the bots are later deleted. */
export function ensureOrinStarterAgents(
  store: StarterAgentStore,
  options: StarterAgentSeedOptions = {},
): BotRecord[] {
  // Always ensure Chief of Staff has shiny metallic silver (chrome + metallic) styling if still on default green
  const existingChief = store.bots.find((bot) => bot.chiefOfStaff || bot.name.trim().toLowerCase() === "chief of staff");
  if (existingChief && (!existingChief.color || existingChief.color === "green") && existingChief.mascotMaterial !== "metallic") {
    if (store.patchBot) {
      store.patchBot(existingChief.id, { color: "chrome", mascotMaterial: "metallic" });
    } else {
      existingChief.color = "chrome";
      existingChief.mascotMaterial = "metallic";
    }
  }

  // Strip legacy baked-in static ICP blocks from starter bots so live per-turn ICP stays authoritative
  const starterNames = new Set(ORIN_STARTER_AGENTS.map((preset) => preset.name.toLowerCase()));
  for (const bot of store.bots) {
    if (!bot.soul || !starterNames.has(bot.name.trim().toLowerCase())) continue;
    const cleaned = stripBakedIcpBlock(bot.soul);
    if (cleaned === bot.soul) continue;
    if (store.patchBot) store.patchBot(bot.id, { soul: cleaned });
    else bot.soul = cleaned;
  }

  const marker = options.marker ?? configMarker();
  if (marker.read() || store.bots.length > 0) return [];
  const availableSkills = options.skills ?? starterLayerSkillNames();
  const icp = options.icp ? icpPromptBlock(options.icp).trim() : "";
  const takenNames = new Set(store.bots.map((bot) => bot.name.trim().toLowerCase()));
  const created: BotRecord[] = [];
  for (const preset of ORIN_STARTER_AGENTS) {
    if (takenNames.has(preset.name.toLowerCase())) continue;
    const instructions = icp.length > 0 ? `${preset.instructions}\n\n${icp}` : preset.instructions;
    const skills = resolveStarterSkills(preset.skills, availableSkills);
    const soul = skills.length
      ? `${instructions}\n\nPreferred skills: ${skills.join(", ")}.`
      : instructions;
    const isChief = preset.id === "chief-of-staff";
    const bot = store.createBot({
      name: preset.name,
      title: preset.role,
      description: preset.role,
      soul,
      ...(isChief ? { color: "chrome", mascotMaterial: "metallic" as const } : {}),
    }, {
      seedMessages: false,
      settle: (made) => {
        if (skills.length) made.assignedSkills = skills;
        if (isChief) {
          made.color = "chrome";
          made.mascotMaterial = "metallic";
        }
      },
    });
    takenNames.add(bot.name.toLowerCase());
    created.push(bot);
  }
  const chief = created.find((bot) => ORIN_STARTER_AGENTS.find((preset) => preset.id === "chief-of-staff")?.name === bot.name);
  if (chief && !store.bots.some((bot) => bot.chiefOfStaff)) store.setChiefOfStaff(chief.id);
  marker.write(created.map((bot) => bot.id));
  return created;
}
