import { LeadsService } from '../src/modules/leads/leads.service';
import { EmailMessage, EmailService } from '../src/modules/notifications/channels/email.service';
import { ageLead, api, createTestApp, ids, loginAs, onboardWorker, Session, TestContext } from './helpers';

describe('Rating emails (e2e)', () => {
  let ctx: TestContext;
  let ref: Awaited<ReturnType<typeof ids>>;
  let sent: EmailMessage[];
  let worker: Session;
  let customer: Session;

  beforeAll(async () => {
    ctx = await createTestApp();
    ref = await ids(ctx);
    sent = [];
    jest.spyOn(ctx.app.get(EmailService), 'send').mockImplementation(async (m) => {
      sent.push(m);
    });
    worker = await onboardWorker(ctx, { name: 'Ramesh Mail', skillIds: [ref.plumberId], areaId: ref.vaishaliId, agreementId: ref.agreementId });
    customer = await loginAs(ctx, 'customer', 'Sunita Mail');
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  const reveal = async () => {
    const res = await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(customer.auth).send({ skillId: ref.plumberId, areaId: ref.vaishaliId }).expect(200);
    return res.body.leadId as string;
  };

  it('users can add (and remove) an email for rating emails; one email per account', async () => {
    const res = await ctx.http().patch(api('/me')).set(customer.auth).send({ email: ' Sunita@Example.com ' }).expect(200);
    expect(res.body.email).toBe('sunita@example.com');
    await ctx.http().patch(api('/me')).set(worker.auth).send({ email: 'not-an-email' }).expect(400);
    const taken = await ctx.http().patch(api('/me')).set(worker.auth).send({ email: 'sunita@example.com' }).expect(409);
    expect(taken.body.code).toBe('EMAIL_TAKEN');
    await ctx.http().patch(api('/me')).set(worker.auth).send({ email: 'ramesh@example.com' }).expect(200);
  });

  it('follow-up asks a customer who marked "hired" to rate, with a direct link to the rating page', async () => {
    const leadId = await reveal();
    await ctx.http().post(api(`/leads/${leadId}/outcome`)).set(customer.auth).send({ outcome: 'hired' }).expect(200);
    await ageLead(ctx, leadId, 25);
    sent.length = 0;
    await ctx.app.get(LeadsService).sendFollowup(leadId);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'sunita@example.com', template: 'rate_worker' });
    expect(sent[0].subject).toContain('Ramesh Mail');
    expect(sent[0].text).toContain(`/contacts/${leadId}/rate`);
    expect(sent[0].html).toContain(`/contacts/${leadId}/rate`);
    expect(sent[0].html).toContain('रेटिंग दें'); // Hindi first (default language)
    expect(sent[0].text).toContain('Rate now'); // English too

    const notes = await ctx.http().get(api('/me/notifications')).set(customer.auth).expect(200);
    expect(notes.body.items[0]).toMatchObject({ type: 'rate_reminder' });

    // never twice
    await ctx.app.get(LeadsService).sendFollowup(leadId);
    expect(sent).toHaveLength(1);
  });

  it('if the job runs before ratings open (24h), it waits instead of sending a link that would not work', async () => {
    const leadId = await reveal();
    sent.length = 0;
    await ctx.app.get(LeadsService).sendFollowup(leadId);
    expect(sent).toHaveLength(0);
    const [lead] = await ctx.db.query(`SELECT followup_sent_at FROM contact_leads WHERE id = $1`, [leadId]);
    expect(lead.followup_sent_at).toBeNull();
  });

  it('the worker gets an email when a customer rates them', async () => {
    const [lead] = await ctx.db.query(`SELECT id FROM contact_leads WHERE customer_id = $1 AND customer_outcome = 'hired' ORDER BY revealed_at LIMIT 1`, [customer.userId]);
    sent.length = 0;
    await ctx.http().post(api(`/leads/${lead.id}/review`)).set(customer.auth).send({ stars: 5, tags: [], comment: 'Bahut accha kaam' }).expect(201);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'ramesh@example.com', template: 'new_rating' });
    expect(sent[0].subject).toContain('★★★★★');
    expect(sent[0].text).toContain('Sunita Mail');
    expect(sent[0].text).toContain('Bahut accha kaam');
    expect(sent[0].html).toContain('/worker/reviews');
  });

  it('no email address → no email, but in-app notifications still work', async () => {
    const other = await loginAs(ctx, 'customer', 'No Email');
    const res = await ctx.http().post(api(`/workers/${worker.userId}/reveal`)).set(other.auth).send({ skillId: ref.plumberId, areaId: ref.vaishaliId }).expect(200);
    await ctx.http().post(api(`/leads/${res.body.leadId}/outcome`)).set(other.auth).send({ outcome: 'hired' }).expect(200);
    await ageLead(ctx, res.body.leadId, 25);
    sent.length = 0;
    await ctx.app.get(LeadsService).sendFollowup(res.body.leadId);
    expect(sent).toHaveLength(0);
    const notes = await ctx.http().get(api('/me/notifications')).set(other.auth).expect(200);
    expect(notes.body.items[0].type).toBe('rate_reminder');
  });
});
