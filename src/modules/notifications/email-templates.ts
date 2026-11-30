/**
 * Bilingual (Hindi + English) transactional emails. The person's preferred language comes
 * first; both are always included because many readers are more comfortable in one of them.
 * Each template returns a plain-text body (works everywhere) and a simple HTML body with
 * one clear button.
 */
export type Lang = 'hi' | 'en';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n);

interface Block {
  heading: string;
  body: string;
  button: string;
}

function layout(lang: Lang, blocks: Record<Lang, Block>, link: string, footer: Record<Lang, string>): { text: string; html: string } {
  const order: Lang[] = lang === 'hi' ? ['hi', 'en'] : ['en', 'hi'];
  const text = order.map((l) => `${blocks[l].heading}\n\n${blocks[l].body}\n\n${blocks[l].button}: ${link}`).join('\n\n— — —\n\n') + `\n\n${footer[order[0]]}`;
  const section = (l: Lang, primary: boolean) => `
    <div lang="${l}" style="padding:${primary ? '0 0 20px' : '20px 0 0'};${primary ? '' : 'border-top:1px solid #e7e5e4;'}">
      <h1 style="margin:0 0 10px;font-size:${primary ? 20 : 17}px;color:#1c1917">${esc(blocks[l].heading)}</h1>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#44403c;white-space:pre-line">${esc(blocks[l].body)}</p>
      ${primary ? `<a href="${esc(link)}" style="display:inline-block;background:#c2410c;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:10px;font-size:15px">${esc(blocks[l].button)}</a>` : `<a href="${esc(link)}" style="color:#c2410c;font-weight:600">${esc(blocks[l].button)}</a>`}
    </div>`;
  const html = `<!doctype html><html><body style="margin:0;background:#f7f5f0;font-family:system-ui,-apple-system,'Segoe UI','Noto Sans Devanagari',sans-serif">
  <div style="max-width:520px;margin:0 auto;padding:24px 16px">
    <div style="background:#ffffff;border-radius:16px;padding:24px">
      ${section(order[0], true)}
      ${section(order[1], false)}
    </div>
    <p style="font-size:12px;color:#78716c;text-align:center;margin:16px 0 0">${esc(footer[order[0]])}</p>
  </div></body></html>`;
  return { text, html };
}

const FOOTER: Record<Lang, string> = {
  hi: 'यह ईमेल आपको इसलिए मिला क्योंकि आपने अपने खाते में यह ईमेल जोड़ा है। इसे खाता पेज से हटा सकते हैं।',
  en: 'You get this email because it is saved on your account. You can remove it from the Account page.',
};

/** To the customer: rating is open for a worker they contacted. */
export function rateWorkerEmail(p: { lang: Lang; customerName: string | null; workerName: string; skillEn?: string; skillHi?: string; link: string }): RenderedEmail {
  const hiName = p.customerName ? `${p.customerName} जी` : 'नमस्ते';
  const enName = p.customerName ? `Hi ${p.customerName}` : 'Hello';
  const blocks: Record<Lang, Block> = {
    hi: {
      heading: `${p.workerName} का काम कैसा रहा?`,
      body: `${hiName}, आपने ${p.workerName}${p.skillHi ? ` (${p.skillHi})` : ''} से संपर्क किया था।\nएक मिनट में रेटिंग दीजिए — इससे दूसरे लोगों को अच्छा कारीगर चुनने में मदद मिलती है।`,
      button: 'रेटिंग दें',
    },
    en: {
      heading: `How was the work by ${p.workerName}?`,
      body: `${enName}, you contacted ${p.workerName}${p.skillEn ? ` (${p.skillEn})` : ''}.\nIt takes a minute to rate — it helps other people pick a good worker.`,
      button: 'Rate now',
    },
  };
  return {
    subject: p.lang === 'hi' ? `${p.workerName} को रेटिंग दें · Rate ${p.workerName}` : `Rate ${p.workerName} · ${p.workerName} को रेटिंग दें`,
    ...layout(p.lang, blocks, p.link, FOOTER),
  };
}

/** To the worker: a customer rated them. */
export function newRatingEmail(p: { lang: Lang; workerName: string | null; customerName: string | null; stars: number; comment: string | null; link: string }): RenderedEmail {
  const who = { hi: p.customerName ?? 'एक ग्राहक', en: p.customerName ?? 'A customer' };
  const quote = p.comment ? `\n\n“${p.comment}”` : '';
  const blocks: Record<Lang, Block> = {
    hi: {
      heading: `आपको नई रेटिंग मिली: ${stars(p.stars)}`,
      body: `${p.workerName ? `${p.workerName} जी, ` : ''}${who.hi} ने आपके काम को ${p.stars} में से 5 स्टार दिए।${quote}\n\nआप रिव्यू का जवाब दे सकते हैं।`,
      button: 'रिव्यू देखें',
    },
    en: {
      heading: `You got a new rating: ${stars(p.stars)}`,
      body: `${p.workerName ? `${p.workerName}, ` : ''}${who.en} rated your work ${p.stars} out of 5.${quote}\n\nYou can reply to the review.`,
      button: 'See review',
    },
  };
  return {
    subject: p.lang === 'hi' ? `नई रेटिंग ${stars(p.stars)} · New rating` : `New rating ${stars(p.stars)} · नई रेटिंग`,
    ...layout(p.lang, blocks, p.link, FOOTER),
  };
}

/** A short notice with one button (plans and payments): same layout as the others. */
export function noticeEmail(p: { lang: Lang; subject: Record<Lang, string>; heading: Record<Lang, string>; body: Record<Lang, string>; button: Record<Lang, string>; link: string }): RenderedEmail {
  const blocks: Record<Lang, Block> = {
    hi: { heading: p.heading.hi, body: p.body.hi, button: p.button.hi },
    en: { heading: p.heading.en, body: p.body.en, button: p.button.en },
  };
  return { subject: p.subject[p.lang], ...layout(p.lang, blocks, p.link, FOOTER) };
}
