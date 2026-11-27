// Service templates: checklist, SOP steps, review chain, client documents, evidence.
// Process descriptions are general practice guidance for the demo — firms configure their own.
export const DOC_TYPES = {
  sales_register: 'Sales register', purchase_register: 'Purchase register & bills', bank_statement: 'Bank statement', expense_bills: 'Expense bills',
  salary_register: 'Salary register', vendor_payments: 'Vendor payment details', form16: 'Form 16', ais_26as: 'AIS / Form 26AS', bank_interest: 'Bank interest certificates',
  capital_gains: 'Capital gains statement', financials: 'Draft financial statements', board_resolution: 'Board resolution', agm_minutes: 'AGM minutes',
  fixed_assets: 'Fixed asset register', stock_statement: 'Stock statement', confirmations: 'Debtor/creditor confirmations', loan_statement: 'Loan statement',
  partner_pan: 'PAN of designated partners', partner_aadhaar: 'Aadhaar of designated partners', partner_photo: 'Passport photos', address_proof: 'Partner address proof',
  office_proof: 'Registered office proof (rent agreement / utility bill)', owner_noc: 'NOC from property owner', dsc_docs: 'DSC application documents',
  donation_receipts: 'Donation receipts register', pf_ecr: 'PF/ESI contribution details', rent_receipts: 'Rent receipts',
}
const C = (text, required = false) => ({ text, required })
export const TEMPLATES = {
  gst_r1: {
    name: 'GSTR-1', category: 'GST', statutory: true, chain: ['senior', 'manager'], estHours: 3, evidenceLabel: 'ARN', portal: 'GST portal', docs: ['sales_register'],
    checklist: [C('Sales register received and complete', true), C('B2B invoices validated — GSTIN, place of supply, rate', true), C('Credit/debit notes included'), C('HSN summary prepared'), C('Draft saved on portal; summary attached', true)],
    sop: [['Collect sales data', 'Confirm the sales register for the period is accepted in the client portal.'], ['Validate invoices', 'Check GSTIN, place of supply and tax rate for each B2B invoice; B2C summarised by state and rate.'], ['Prepare return', 'Upload invoices, add credit/debit notes and HSN summary; save the draft.'], ['Review', 'Submit for senior and manager review with the working file.'], ['File & record ARN', 'File on the GST portal and record the ARN as evidence.']],
  },
  gst_3b: {
    name: 'GSTR-3B', category: 'GST', statutory: true, chain: ['senior', 'manager', 'ca'], estHours: 4, evidenceLabel: 'ARN', portal: 'GST portal', clientApproval: true,
    docs: ['purchase_register', 'bank_statement'],
    checklist: [C('Purchase register & bank statement accepted', true), C('ITC reconciled with GSTR-2B; exceptions noted', true), C('Blocked credits excluded'), C('RCM liability checked'), C('Liability & set-off computed; working attached', true)],
    sop: [['Confirm documents', 'Purchase register and bank statement must be accepted. Auto-nudges chase the client; escalate if the deadline is at risk.'], ['Reconcile ITC with GSTR-2B', 'Use Accounting → GST → 2B reconciliation. Claim only credit reflected in 2B; flag mismatches to suppliers.'], ['Compute liability', 'Output tax from GSTR-1, eligible ITC, RCM; apply set-off; arrive at cash payable.'], ['Review chain', 'Senior verifies books, manager checks working & ITC exceptions, CA gives final approval.'], ['Client approval', 'Client approves the tax payable with an OTP from the magic-link portal.'], ['File & record ARN', 'File on the GST portal (external) and record the ARN and challan as evidence.']],
  },
  gst_9: {
    name: 'GSTR-9 annual return', category: 'GST', statutory: true, chain: ['senior', 'manager', 'ca'], estHours: 10, evidenceLabel: 'ARN', portal: 'GST portal', clientApproval: true, docs: ['financials'],
    checklist: [C('Monthly returns totals reconciled with books', true), C('ITC table reconciled with 2B/books', true), C('HSN-wise summary prepared'), C('Late fee / differences reviewed')],
    sop: [['Reconcile', 'Tie GSTR-1/3B totals for the year to the books.'], ['Prepare', 'Fill tables from reconciled data; document differences.'], ['Review & approve', 'Manager and CA review; client approves.'], ['File', 'File on the portal and record the ARN.']],
  },
  gst_9c: {
    name: 'GSTR-9C reconciliation', category: 'GST', statutory: true, chain: ['manager', 'ca'], estHours: 8, evidenceLabel: 'ARN', portal: 'GST portal', docs: ['financials'],
    checklist: [C('Audited turnover reconciled with GSTR-9', true), C('Tax paid reconciliation', true), C('Self-certification prepared')],
    sop: [['Reconcile', 'Reconcile audited financials with GSTR-9.'], ['Certify & file', 'Self-certify reconciliation and file.']],
  },
  tds_pay: {
    name: 'TDS payment', category: 'TDS', statutory: true, chain: ['senior'], estHours: 1, evidenceLabel: 'Challan CIN', portal: 'Income-tax portal', docs: ['vendor_payments'],
    checklist: [C('Deductions for the month verified', true), C('Challan generated for correct section & period', true), C('Payment confirmed')],
    sop: [['Verify deductions', 'Match TDS payable ledger with the month’s deductions.'], ['Pay', 'Generate challan and confirm payment with the client.'], ['Record', 'Record the challan CIN.']],
  },
  tds_return: {
    name: 'TDS return', category: 'TDS', statutory: true, chain: ['manager'], estHours: 3, evidenceLabel: 'Token no.', portal: 'TRACES / Income-tax portal', docs: ['salary_register', 'vendor_payments'],
    checklist: [C('Challans mapped to deductees', true), C('PAN validation done', true), C('Return validated with utility'), C('Certificates scheduled')],
    sop: [['Compile', 'Map challans to deductee entries; validate PANs.'], ['Validate', 'Generate and validate the return file.'], ['Review & file', 'Manager review, then file and record the token number.']],
  },
  adv_tax: {
    name: 'Advance tax instalment', category: 'Income Tax', statutory: true, chain: ['senior'], estHours: 2, evidenceLabel: 'Challan CIN', portal: 'Income-tax portal', clientApproval: true, docs: [],
    checklist: [C('Estimated income updated from books', true), C('Instalment computed', true), C('Client approved payment')],
    sop: [['Estimate', 'Project income for the year from books to date.'], ['Compute', 'Compute the cumulative instalment due.'], ['Approve & pay', 'Client approves via OTP; payment made; record challan.']],
  },
  itr_ind: {
    name: 'ITR — individual', category: 'Income Tax', statutory: true, chain: ['senior', 'ca'], estHours: 5, evidenceLabel: 'Acknowledgement no.', portal: 'Income-tax portal', clientApproval: true,
    docs: ['form16', 'ais_26as', 'bank_interest', 'capital_gains'],
    checklist: [C('AIS/26AS reconciled with income', true), C('Deductions verified with proofs', true), C('Computation prepared', true), C('Regime comparison documented')],
    sop: [['Collect', 'Request Form 16, AIS/26AS, interest and capital gains statements.'], ['Reconcile', 'Reconcile AIS/26AS with income and TDS.'], ['Compute', 'Prepare computation; document regime choice.'], ['Review & approve', 'Senior and CA review; client approves via OTP.'], ['File', 'File and e-verify; record acknowledgement.']],
  },
  itr_biz: {
    name: 'ITR — business / company', category: 'Income Tax', statutory: true, chain: ['senior', 'manager', 'ca'], estHours: 8, evidenceLabel: 'Acknowledgement no.', portal: 'Income-tax portal', clientApproval: true, docs: ['financials'],
    checklist: [C('Financial statements finalised', true), C('Tax computation prepared', true), C('Tax audit report filed (if applicable)'), C('MAT/AMT checked where relevant')],
    sop: [['Finalise accounts', 'Use the finalised trial balance from Accounting.'], ['Compute', 'Prepare the computation and schedules.'], ['Review & approve', 'Review chain, then client OTP approval.'], ['File', 'File and record acknowledgement.']],
  },
  tax_audit: {
    name: 'Tax audit report (3CD)', category: 'Income Tax', statutory: true, chain: ['manager', 'ca'], estHours: 16, evidenceLabel: 'Acknowledgement no.', portal: 'Income-tax portal', docs: ['financials', 'fixed_assets'],
    checklist: [C('Clause-wise working papers complete', true), C('Disallowances reviewed (e.g. cash payments)', true), C('UDIN generated')],
    sop: [['Plan', 'Agree scope and documents.'], ['Clause work', 'Complete clause-wise schedules with evidence.'], ['Sign-off', 'Manager review and CA sign-off with UDIN.'], ['Upload', 'Upload report; client accepts on portal.']],
  },
  roc_aoc4: {
    name: 'AOC-4 (financial statements)', category: 'ROC', statutory: true, chain: ['manager', 'ca'], estHours: 4, evidenceLabel: 'SRN', portal: 'MCA V3', docs: ['financials', 'agm_minutes'],
    checklist: [C('Audited financials & board report ready', true), C('AGM date confirmed', true), C('Form prepared & DSCs affixed', true)],
    sop: [['Collect', 'Audited financials, board report, AGM minutes.'], ['Prepare', 'Fill form, attach documents, affix DSCs.'], ['Review & file', 'Manager/CA review; file and record SRN.']],
  },
  roc_mgt7: {
    name: 'MGT-7 / 7A (annual return)', category: 'ROC', statutory: true, chain: ['manager', 'ca'], estHours: 3, evidenceLabel: 'SRN', portal: 'MCA V3', docs: ['agm_minutes'],
    checklist: [C('Shareholding & director details verified', true), C('Meetings & attendance captured'), C('Form prepared & certified', true)],
    sop: [['Collect', 'Shareholding pattern, meetings, director changes.'], ['Prepare & certify', 'Prepare form and obtain certification.'], ['File', 'File and record SRN.']],
  },
  dir3_kyc: {
    name: 'DIR-3 KYC', category: 'ROC', statutory: true, chain: ['senior'], estHours: 1, evidenceLabel: 'SRN', portal: 'MCA V3', docs: [],
    checklist: [C('Director mobile/email OTP verified', true), C('Form filed', true)],
    sop: [['Verify', 'Confirm director contact details and DSC.'], ['File', 'File and record SRN.']],
  },
  llp_f11: {
    name: 'LLP Form 11 (annual return)', category: 'LLP', statutory: true, chain: ['manager'], estHours: 2, evidenceLabel: 'SRN', portal: 'MCA V3', docs: [],
    checklist: [C('Partner contributions verified', true), C('Form prepared', true)],
    sop: [['Prepare', 'Update partner and contribution details.'], ['File', 'File and record SRN.']],
  },
  llp_f8: {
    name: 'LLP Form 8 (statement of accounts & solvency)', category: 'LLP', statutory: true, chain: ['manager', 'ca'], estHours: 3, evidenceLabel: 'SRN', portal: 'MCA V3', docs: ['financials'],
    checklist: [C('Statement of accounts finalised', true), C('Solvency declaration signed', true)],
    sop: [['Prepare', 'Statement of accounts and solvency from finalised books.'], ['Certify & file', 'Certify, file and record SRN.']],
  },
  trust_10b: {
    name: 'Trust audit report (Form 10B)', category: 'Income Tax', statutory: true, chain: ['manager', 'ca'], estHours: 10, evidenceLabel: 'Acknowledgement no.', portal: 'Income-tax portal', docs: ['financials', 'donation_receipts'],
    checklist: [C('Application of income verified', true), C('Donation records checked', true), C('UDIN generated')],
    sop: [['Audit', 'Verify application of income and donations.'], ['Sign-off & upload', 'CA sign-off with UDIN; upload.']],
  },
  pf_esi: {
    name: 'PF / ESI contribution', category: 'PF/ESI', statutory: true, chain: ['senior'], estHours: 1, evidenceLabel: 'Challan / TRRN', portal: 'EPFO / ESIC', docs: ['pf_ecr'],
    checklist: [C('Wage data verified', true), C('ECR uploaded & challan paid', true)],
    sop: [['Verify', 'Check wage data and headcount.'], ['Pay', 'Upload ECR, pay challan, record TRRN.']],
  },
  pt: {
    name: 'Professional tax', category: 'Professional Tax', statutory: true, chain: ['senior'], estHours: 1, evidenceLabel: 'Challan no.', portal: 'State PT portal', docs: [],
    checklist: [C('Employee count & slabs verified', true), C('Return filed / tax paid', true)],
    sop: [['Compute', 'Apply state slabs.'], ['Pay', 'Pay and record the challan.']],
  },
  bookkeeping: {
    name: 'Monthly bookkeeping & bank reconciliation', category: 'Accounting', statutory: false, chain: ['senior'], estHours: 6, evidenceLabel: '', portal: '', docs: ['bank_statement', 'expense_bills'],
    checklist: [C('All vouchers entered & posted', true), C('Bank reconciliation validated', true), C('GST ledgers tie to registers'), C('Anomalies reviewed')],
    sop: [['Enter vouchers', 'Use keyboard voucher entry (F4–F9).'], ['Reconcile bank', 'Banking → reconcile; investigate exceptions.'], ['Review', 'Senior reviews ledgers and anomalies.']],
  },
  stat_audit: {
    name: 'Statutory audit', category: 'Audit', statutory: false, chain: ['manager', 'ca'], estHours: 120, evidenceLabel: 'UDIN', portal: '', docs: ['financials', 'fixed_assets', 'stock_statement', 'confirmations', 'loan_statement'],
    checklist: [C('Audit plan & materiality approved', true), C('Workpapers complete for all areas', true), C('Findings discussed with management', true), C('Management representation received'), C('Report & CARO drafted', true)],
    sop: [['Plan', 'Understand the entity, assess risks, set materiality.'], ['Fieldwork', 'Complete workpapers: cash & bank, receivables, inventory, fixed assets, payables, revenue, statutory dues.'], ['Findings', 'Record observations with evidence; discuss with management.'], ['Review & sign-off', 'Manager review, partner sign-off with UDIN.']],
  },
  notice_reply: {
    name: 'Notice reply', category: 'Notices', statutory: true, chain: ['ca'], estHours: 6, evidenceLabel: 'Acknowledgement no.', portal: 'Department portal', docs: ['bank_statement'],
    checklist: [C('Notice read; issues & due date recorded', true), C('Supporting documents collected', true), C('Para-wise reply drafted', true), C('CA review of reply')],
    sop: [['Understand', 'Record the issues raised and the reply due date; check whether an extension is needed.'], ['Collect', 'Request supporting documents from the client portal.'], ['Draft', 'Prepare a para-wise reply with annexures.'], ['Approve & submit', 'CA approves; submit on the portal and record the acknowledgement.']],
  },
  // LLP incorporation project — a chained set of tasks generated on conversion
  llp_kyc: { name: 'Collect partner KYC & office proof', category: 'Incorporation', statutory: false, chain: [], estHours: 2, docs: ['partner_pan', 'partner_aadhaar', 'partner_photo', 'address_proof', 'office_proof', 'owner_noc'], checklist: [C('All partner KYC accepted', true), C('Office proof & NOC accepted', true)], sop: [['Request', 'Portal checklist sent automatically on conversion.'], ['Verify', 'Check names match across documents.']] },
  llp_dsc: { name: 'Procure DSC for designated partners', category: 'Incorporation', statutory: false, chain: ['senior'], estHours: 1, docs: ['dsc_docs'], checklist: [C('DSC applications submitted', true), C('Tokens received & registered', true)], sop: [['Apply', 'Submit DSC applications with KYC.'], ['Register', 'Record token custody.']] },
  llp_run: { name: 'RUN-LLP name reservation', category: 'Incorporation', statutory: true, chain: ['manager'], estHours: 1, evidenceLabel: 'SRN', portal: 'MCA V3', docs: [], checklist: [C('Two name options checked for availability', true), C('Application filed', true)], sop: [['Search', 'Check name availability and trademarks.'], ['File', 'File RUN-LLP and record SRN.']] },
  llp_fillip: { name: 'FiLLiP incorporation filing', category: 'Incorporation', statutory: true, chain: ['manager', 'ca'], estHours: 3, evidenceLabel: 'SRN', portal: 'MCA V3', docs: [], checklist: [C('Approved name & DSCs ready', true), C('Form with attachments prepared', true)], sop: [['Prepare', 'Fill FiLLiP with partner and office details.'], ['File', 'File and record SRN; track approval.']] },
  llp_agreement: { name: 'Draft LLP agreement', category: 'Incorporation', statutory: false, chain: ['manager'], estHours: 3, docs: [], checklist: [C('Capital contribution & profit ratio agreed', true), C('Agreement executed on stamp paper', true)], sop: [['Draft', 'Draft from the firm template.'], ['Execute', 'Partners sign; stamp duty paid.']] },
  llp_form3: { name: 'File Form 3 (LLP agreement)', category: 'Incorporation', statutory: true, chain: ['manager'], estHours: 1, evidenceLabel: 'SRN', portal: 'MCA V3', docs: [], checklist: [C('Executed agreement attached', true)], sop: [['File', 'File within the prescribed time and record SRN.']] },
  llp_pan_tan: { name: 'PAN, TAN & bank account support', category: 'Incorporation', statutory: false, chain: [], estHours: 1, docs: [], checklist: [C('PAN/TAN allotted', true), C('Bank account opening documents shared')], sop: [['Track', 'Confirm PAN/TAN allotment and share documents for bank account.']] },
}

// Engagement (service) catalogue used by lead conversion and onboarding.
export const SERVICES = {
  llp_registration: { name: 'LLP registration', frequency: 'one_time', fee: 14999, billing: '50% advance, 50% on incorporation', sla: 'Incorporation in ~15 working days subject to MCA approval', chain: ['llp_kyc', 'llp_dsc', 'llp_run', 'llp_fillip', 'llp_agreement', 'llp_form3', 'llp_pan_tan'], scope: ['Name reservation', 'DSC for 2 partners', 'FiLLiP filing', 'LLP agreement & Form 3', 'PAN/TAN'], rules: ['llp_f11', 'llp_f8', 'itr_llp'] },
  company_incorporation: { name: 'Company incorporation', frequency: 'one_time', fee: 19999, billing: '50% advance, 50% on incorporation', sla: '~15 working days subject to MCA approval', chain: [], scope: ['SPICe+ filing', 'DSC & DIN', 'MOA/AOA'], rules: [] },
  gst_monthly: { name: 'GST compliance (monthly)', frequency: 'monthly', fee: 4000, billing: 'Monthly in advance', sla: 'Returns filed 2 days before statutory due date', scope: ['GSTR-1', 'GSTR-3B', '2B reconciliation'], rules: ['gstr1_m', 'gstr3b_m'] },
  bookkeeping: { name: 'Bookkeeping & accounting', frequency: 'monthly', fee: 10000, billing: 'Monthly in advance', sla: 'Books closed by the 10th', scope: ['Voucher entry', 'Bank reconciliation', 'Monthly MIS'], rules: [] },
  itr: { name: 'Income-tax return', frequency: 'annual', fee: 12000, billing: 'On filing', sla: 'Filed 7 days before due date', scope: ['Computation', 'ITR filing'], rules: [] },
  tds: { name: 'TDS compliance', frequency: 'quarterly', fee: 6000, billing: 'Quarterly', sla: 'Challans by 7th; returns 5 days before due date', scope: ['TDS payments', 'Quarterly returns'], rules: ['tds_pay', 'tds_24q', 'tds_26q'] },
  roc_annual: { name: 'ROC annual compliance', frequency: 'annual', fee: 25000, billing: 'On filing', sla: 'Filed within statutory time', scope: ['AOC-4', 'MGT-7', 'DIR-3 KYC'], rules: ['aoc4', 'mgt7', 'dir3kyc'] },
  stat_audit: { name: 'Statutory audit', frequency: 'annual', fee: 240000, billing: '40% fieldwork, 60% on report', sla: 'Report before AGM', scope: ['Audit', 'CARO report'], rules: [] },
  vcfo: { name: 'Virtual CFO', frequency: 'monthly', fee: 45000, billing: 'Monthly', sla: 'MIS by 12th', scope: ['MIS', 'Cash-flow planning', 'Board reporting'], rules: [] },
}
