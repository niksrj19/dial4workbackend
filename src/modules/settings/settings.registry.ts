/**
 * Every runtime setting, its type, allowed range and who may change it.
 * Adding a setting = one entry here + a row in a migration.
 */
type Validator = (v: unknown) => boolean;

export interface SettingDef {
  validate: Validator;
  superAdminOnly: boolean;
  /** Safe to show in the public GET /config response. */
  public: boolean;
}

const int = (min: number, max: number): Validator => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const num = (min: number, max: number): Validator => (v) => typeof v === 'number' && v >= min && v <= max;

export const SETTINGS = {
  payments_enabled: { validate: (v) => typeof v === 'boolean', superAdminOnly: true, public: true },
  reveal_daily_limit: { validate: int(1, 500), superAdminOnly: false, public: true },
  default_search_radius_km: { validate: int(1, 100), superAdminOnly: false, public: true },
  lead_followup_hours: { validate: int(1, 168), superAdminOnly: false, public: false },
  rating_prior_mean: { validate: num(1, 5), superAdminOnly: false, public: false },
  rating_prior_weight: { validate: int(0, 1000), superAdminOnly: false, public: false },
  /** Payments on: leads every worker gets free (once, not per month) before a plan is needed. */
  free_leads_total: { validate: int(0, 10_000), superAdminOnly: true, public: true },
  /** Extra free leads a worker gets each time someone they referred goes live. Admins can change it. */
  referral_bonus_leads: { validate: int(0, 1000), superAdminOnly: false, public: true },
} satisfies Record<string, SettingDef>;

export type SettingKey = keyof typeof SETTINGS;

export interface SettingValues {
  payments_enabled: boolean;
  reveal_daily_limit: number;
  default_search_radius_km: number;
  lead_followup_hours: number;
  rating_prior_mean: number;
  rating_prior_weight: number;
  free_leads_total: number;
  referral_bonus_leads: number;
}

export const SETTING_DEFAULTS: SettingValues = {
  payments_enabled: false,
  reveal_daily_limit: 20,
  default_search_radius_km: 10,
  lead_followup_hours: 24,
  rating_prior_mean: 4.2,
  rating_prior_weight: 10,
  free_leads_total: 50,
  referral_bonus_leads: 10,
};

export const isSettingKey = (k: string): k is SettingKey => k in SETTINGS;
