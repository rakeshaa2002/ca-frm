// Zero-touch ingestion (UI brief) with blueprint guard-rails: extracted values carry provenance and
// confidence and must be verified by a person before a client is created (§16 "AI with human
// verification"). This MVP simulates OCR: sample documents return their known fields; any other file
// returns low-confidence placeholders that the user must fill in.
import { makeGstin } from '../lib/validate.js'
import { addDays } from '../lib/dates.js'

const PAN = 'AAKCN4812F'
export function sampleDocs(today) {
  const inc = addDays(today, -150)
  return [
    { id: 'coi', kind: 'Certificate of Incorporation', file: 'COI_Nimbus_Analytics.pdf', fields: [
      ['legalName', 'Legal name', 'NIMBUS ANALYTICS PRIVATE LIMITED', 0.99, 'Line 2 — “hereby certify that … is incorporated”'],
      ['type', 'Entity type', 'Pvt Ltd', 0.97, '“company limited by shares … private”'],
      ['cin', 'CIN', 'U72900KA2026PTC193841', 0.98, 'Field “Corporate Identity Number”'],
      ['incorporatedOn', 'Date of incorporation', inc, 0.95, 'Footer — “Given under my hand at Manesar on …”'],
      ['pan', 'PAN', PAN, 0.96, 'Field “Permanent Account Number (PAN)”'],
      ['tan', 'TAN', 'BLRN18452E', 0.94, 'Field “Tax Deduction Account Number (TAN)”'],
      ['address', 'Registered office', 'No. 42, 3rd Cross, HSR Layout Sector 6, Bengaluru 560102', 0.88, 'Field “Registered office address”'],
      ['stateCode', 'State', '29', 0.93, 'Derived from CIN state code “KA”'],
    ] },
    { id: 'pan', kind: 'PAN card (company)', file: 'PAN_Nimbus_Analytics.jpg', fields: [
      ['legalName', 'Name on PAN', 'NIMBUS ANALYTICS PRIVATE LIMITED', 0.97, 'Card face — name line'],
      ['pan', 'PAN', PAN, 0.99, 'Card face — PAN number'],
      ['incorporatedOn', 'Date of incorporation', inc, 0.9, 'Card face — date line'],
    ] },
    { id: 'gst', kind: 'GST registration certificate (REG-06)', file: 'GST_REG06_Nimbus.pdf', fields: [
      ['gstin', 'GSTIN', makeGstin('29', PAN, '1'), 0.98, 'Header — “Registration Number”'],
      ['tradeName', 'Trade name', 'Nimbus Analytics', 0.92, 'Item 2 — “Trade Name, if any”'],
      ['gstFrequency', 'Return frequency', 'monthly', 0.7, 'Not on certificate — inferred, please confirm'],
    ] },
    { id: '26as', kind: 'Form 26AS (individual)', file: '26AS_Ravi_Kulkarni.pdf', fields: [
      ['legalName', 'Assessee name', 'Dr. Ravi Kulkarni', 0.97, 'Part header — “Name of Assessee”'],
      ['type', 'Entity type', 'Individual', 0.99, 'PAN 4th character “P”'],
      ['pan', 'PAN', 'ABCPK7214M', 0.99, 'Part header — “Permanent Account Number”'],
      ['tdsTotal', 'TDS credited (FY)', '₹3,84,200', 0.86, 'Part A totals'],
      ['stateCode', 'State', '29', 0.6, 'From address on file — please confirm'],
    ] },
  ]
}
const KIND_BY_NAME = [[/pan/i, 'PAN card'], [/coi|incorp/i, 'Certificate of Incorporation'], [/26as|ais/i, 'Form 26AS'], [/gst|reg-?06/i, 'GST certificate']]

export function extractFromFile(file, today) {
  const sample = sampleDocs(today).find((s) => s.file === file.name)
  if (sample) return { kind: sample.kind, simulated: false, fields: sample.fields.map(([key, label, value, confidence, source]) => ({ key, label, value, confidence, source: `${sample.file} · ${source}` })) }
  const kind = KIND_BY_NAME.find(([re]) => re.test(file.name))?.[1] || 'Unrecognised document'
  return {
    kind, simulated: true,
    fields: [
      { key: 'legalName', label: 'Legal name', value: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '), confidence: 0.35, source: `${file.name} · demo placeholder (OCR not connected)` },
      { key: 'pan', label: 'PAN', value: '', confidence: 0, source: 'Not extracted — enter manually' },
    ],
  }
}
// Merge field results from several documents: highest confidence wins, conflicts are reported.
export function mergeFields(results) {
  const best = {}; const conflicts = []
  for (const r of results) for (const f of r.fields) {
    if (!f.value) continue
    const cur = best[f.key]
    if (cur && String(cur.value).toLowerCase() !== String(f.value).toLowerCase() && !['legalName', 'tradeName'].includes(f.key)) conflicts.push({ key: f.key, a: cur, b: f })
    if (!cur || f.confidence > cur.confidence) best[f.key] = f
  }
  return { fields: best, conflicts }
}
export const NEEDS_REVIEW = 0.9
