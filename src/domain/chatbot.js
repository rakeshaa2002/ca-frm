// Website chatbot: answers only firm-approved FAQs, never gives personalised advice, never
// collects PAN/Aadhaar, and hands off to a human with a conversation summary (blueprint §6).
export const FAQ = [
  { id: 'docs', q: 'What documents are needed for LLP registration?', keys: ['document', 'documents', 'papers', 'required', 'kyc', 'proof'], a: 'For each partner: PAN, Aadhaar or another ID/address proof, a photo, mobile and email. For the registered office: a rent agreement or ownership proof, a recent utility bill and a NOC from the owner. We send a checklist to your phone once you go ahead.' },
  { id: 'time', q: 'How long does it take?', keys: ['how long', 'time', 'days', 'duration', 'quick', 'fast', 'weeks'], a: 'Usually about 2–3 weeks end to end, depending on name approval and MCA processing time.' },
  { id: 'fee', q: 'What are your fees?', keys: ['fee', 'fees', 'cost', 'price', 'charges', 'charge', 'package', 'how much does'], a: 'Our LLP registration package starts at ₹14,999 plus government fees and stamp duty at actuals. We confirm an exact quote after a short call.' },
  { id: 'dsc', q: 'Do partners need a DSC?', keys: ['dsc', 'digital signature', 'signature'], a: 'Yes — designated partners need a Class 3 digital signature for MCA filings. We arrange it as part of the package.' },
  { id: 'partners', q: 'How many partners are needed?', keys: ['partners', 'partner', 'minimum', 'how many', 'designated'], a: 'An LLP needs at least two partners, including at least two designated partners — one of whom must be resident in India.' },
  { id: 'capital', q: 'Is there a minimum capital?', keys: ['capital', 'contribution', 'investment'], a: 'There is no minimum capital requirement. Partners agree their contribution in the LLP agreement.' },
  { id: 'annual', q: 'What compliance is needed every year?', keys: ['annual', 'yearly', 'every year', 'compliance', 'form 8', 'form 11', 'return'], a: 'Typically an annual return (Form 11), a statement of accounts and solvency (Form 8) and the income-tax return. Audit applies above certain limits — we track all of these for you.' },
  { id: 'gst', q: 'Can you also do GST registration?', keys: ['gst'], a: 'Yes — we can register the LLP for GST and take care of monthly returns.' },
  { id: 'office', q: 'Where are you located?', keys: ['where', 'office', 'location', 'address', 'visit', 'meet'], a: 'Our head office is in Bengaluru with a branch in Chennai. Consultations are also available online.' },
]
const ADVICE = [/\bshould i\b/i, /better (for me|option)/i, /how much tax/i, /save tax/i, /\bmy case\b/i, /\bis it legal\b/i, /\bpenalt(y|ies) for me\b/i, /which (is|one is) best/i, /\brecommend\b/i, /\bnotice\b/i, /\bavoid tax\b/i]
const PII = [/\b[A-Z]{5}[0-9]{4}[A-Z]\b/i, /\b[2-9][0-9]{3}\s?[0-9]{4}\s?[0-9]{4}\b/]
export const DISCLAIMER = 'General information only — not professional advice.'

export const containsPii = (text) => PII.some((re) => re.test(text || ''))
export const redactPii = (text) => (text || '').replace(/\b([A-Z]{5})[0-9]{4}([A-Z])\b/gi, '$1••••$2').replace(/\b([2-9][0-9]{3})\s?[0-9]{4}\s?([0-9]{4})\b/g, '$1 •••• $2')

export function botReply(text) {
  const t = (text || '').toLowerCase()
  if (containsPii(text)) return { type: 'pii', text: 'Please don’t share PAN or Aadhaar numbers in chat — we collect documents securely after you engage us. I’ve hidden what you typed.' }
  if (ADVICE.some((re) => re.test(text))) return { type: 'handoff', reason: 'Personalised advice requested', text: 'That depends on your specific situation, so a Chartered Accountant should advise you. Can I take your name and number for a quick call back?' }
  let best = null
  for (const f of FAQ) {
    const hits = f.keys.filter((k) => t.includes(k)).length
    if (hits && (!best || hits > best.hits)) best = { f, hits }
  }
  if (!best) return { type: 'handoff', reason: 'Low confidence', text: 'I’m not sure I can answer that accurately. Shall I ask one of our CAs to call you?' }
  return { type: 'answer', faqId: best.f.id, confidence: Math.min(0.98, 0.6 + best.hits * 0.15), text: best.f.a }
}
export function summarise(messages) {
  const user = messages.filter((m) => m.from === 'user').map((m) => redactPii(m.text))
  const topics = messages.filter((m) => m.faqId).map((m) => FAQ.find((f) => f.id === m.faqId)?.q).filter(Boolean)
  return `Visitor asked ${user.length} question(s). ${topics.length ? `Topics answered: ${[...new Set(topics)].join('; ')}.` : ''} Last message: “${user.at(-1) || '—'}”.`
}
