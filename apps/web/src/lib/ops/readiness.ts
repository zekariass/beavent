import type { MessageKey } from "@beavent/i18n";

/** The gates of a market's activation checklist (doc 06 §4, `docs/pilot/activation-gates.md`) and their names. */
export const GATE_NAMES: Record<string, MessageKey> = {
  LEGAL_DOCUMENTS: "admin.gate.LEGAL_DOCUMENTS",
  TAX_RATES_VERIFIED: "admin.gate.TAX_RATES_VERIFIED",
  PAYMENT_CAPABILITIES_LIVE: "admin.gate.PAYMENT_CAPABILITIES_LIVE",
  SMS_SENDER: "admin.gate.SMS_SENDER",
  SUPPORT_CONTACTS: "admin.gate.SUPPORT_CONTACTS",
  HOLIDAYS_SEEDED: "admin.gate.HOLIDAYS_SEEDED",
  FEE_RULES_AND_PLAN_PRICES: "admin.gate.FEE_RULES_AND_PLAN_PRICES",
  RECONCILIATION_DRY_RUN: "admin.gate.RECONCILIATION_DRY_RUN",
  RISK_DEFAULTS: "admin.gate.RISK_DEFAULTS",
  TRANSLATIONS_REVIEWED: "admin.gate.TRANSLATIONS_REVIEWED",
  BACKUP_RESTORE_DRILL: "admin.gate.BACKUP_RESTORE_DRILL",
  EDGE_CLIENT_ADDRESS: "admin.gate.EDGE_CLIENT_ADDRESS",
  STORE_ACCOUNTS: "admin.gate.STORE_ACCOUNTS",
};

/** What a person confirms when they confirm a manual gate. */
export const GATE_ASKS: Record<string, MessageKey> = {
  RISK_DEFAULTS: "admin.gateAsk.RISK_DEFAULTS",
  TRANSLATIONS_REVIEWED: "admin.gateAsk.TRANSLATIONS_REVIEWED",
  BACKUP_RESTORE_DRILL: "admin.gateAsk.BACKUP_RESTORE_DRILL",
  EDGE_CLIENT_ADDRESS: "admin.gateAsk.EDGE_CLIENT_ADDRESS",
  STORE_ACCOUNTS: "admin.gateAsk.STORE_ACCOUNTS",
};

export const GATE_STATUS: Record<
  string,
  { label: MessageKey; tone: "green" | "amber" | "red" | "grey" }
> = {
  MET: { label: "admin.gateStatus.MET", tone: "green" },
  NOT_MET: { label: "admin.gateStatus.NOT_MET", tone: "red" },
  MANUAL: { label: "admin.gateStatus.MANUAL", tone: "amber" },
  UNKNOWN: { label: "admin.gateStatus.UNKNOWN", tone: "grey" },
};

/** Where a market can be moved from its current status (the API refuses anything else). */
export const MARKET_MOVES: Record<string, ("PILOT" | "LIVE" | "PAUSED")[]> = {
  PLANNED: ["PILOT"],
  PILOT: ["LIVE", "PAUSED"],
  LIVE: ["PAUSED"],
  PAUSED: ["LIVE", "PILOT"],
  RETIRED: [],
};

export const MARKET_STATUS_KEYS: Record<string, MessageKey> = {
  PLANNED: "admin.marketStatus.PLANNED",
  PILOT: "admin.marketStatus.PILOT",
  LIVE: "admin.marketStatus.LIVE",
  PAUSED: "admin.marketStatus.PAUSED",
  RETIRED: "admin.marketStatus.RETIRED",
};

export const DONE_KEYS: Record<string, MessageKey> = {
  gate_confirmed: "admin.done.gateConfirmed",
  gate_withdrawn: "admin.done.gateWithdrawn",
  status_pilot: "admin.done.statusPilot",
  status_live: "admin.done.statusLive",
  status_paused: "admin.done.statusPaused",
};
