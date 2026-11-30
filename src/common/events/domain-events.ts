/**
 * In-process domain events. Modules announce what happened; other modules react without
 * importing each other (e.g. a new review → search index refresh).
 */
export const DomainEvents = {
  /** Anything that may change whether/how a worker appears in search. payload: WorkerChanged */
  WorkerChanged: 'worker.changed',
  /** A review was added, hidden or restored. payload: ReviewChanged */
  ReviewChanged: 'review.changed',
  /** A customer revealed a worker's number. payload: LeadRevealed */
  LeadRevealed: 'lead.revealed',
  /** A worker's profile became visible in search for the first time. payload: { workerId } */
  WorkerListed: 'worker.listed',
  /** Customer outcome or worker confirmation recorded on a lead. payload: LeadUpdated */
  LeadUpdated: 'lead.updated',
  /** An admin changed a runtime setting. payload: SettingChanged */
  SettingChanged: 'setting.changed',
} as const;

export interface SettingChanged {
  key: string;
}

export interface LeadUpdated {
  leadId: string;
  workerId: string;
}

export interface WorkerChanged {
  workerId: string;
  /** billing: plan bought / ended / refunded, free leads used up, referral bonus. */
  reason: 'profile' | 'skills' | 'availability' | 'agreement' | 'consent' | 'status' | 'rating' | 'phone' | 'billing';
}

export interface ReviewChanged {
  workerId: string;
  reviewId: string;
}

export interface LeadRevealed {
  leadId: string;
  customerId: string;
  workerId: string;
}
