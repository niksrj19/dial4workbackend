/**
 * Event names. Server events are written by services inside the backend (trustworthy);
 * client events come from the app through POST /events (screen views, taps).
 */
export const SERVER_EVENTS = [
  'signup',
  'login',
  'search_performed',
  'search_zero_results',
  'number_revealed',
  'lead_outcome',
  'worker_confirmed',
  'review_submitted',
  'review_reported',
  'agreement_accepted',
  'consent_changed',
  'worker_listed',
  'plan_purchased',
  'referral_bonus_granted',
  'referral_applied',
] as const;

export const CLIENT_EVENTS = [
  'app_open',
  'worker_profile_viewed',
  'call_tapped',
  'whatsapp_tapped',
  'filter_used',
  'map_opened',
  'category_tapped',
] as const;

export type ServerEventName = (typeof SERVER_EVENTS)[number];
export type ClientEventName = (typeof CLIENT_EVENTS)[number];

export interface TrackInput {
  eventName: ServerEventName | ClientEventName;
  userId?: string | null;
  anonId?: string | null;
  sessionId?: string | null;
  role?: string | null;
  lang?: string | null;
  stateId?: number | null;
  cityId?: number | null;
  areaId?: number | null;
  skillId?: number | null;
  workerId?: string | null;
  props?: Record<string, unknown>;
  occurredAt?: Date;
}
