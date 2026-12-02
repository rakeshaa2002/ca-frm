// The side menu of the accounting workspace. Every entry opens one screen and no screen is listed twice, so this is also
// the list used by "Find a screen" and the open-screen tabs.
// to: path inside /accounting/:eid (with the query that picks a view)   also: other addresses of the same screen
// tab: longer name for the open-screen tab   inv: needs stock-keeping books   sub: a second list   more: after the divider (not in the reference menu)
import { LayoutDashboard, TrendingUp, ShoppingBag, Landmark, Boxes, Store, Factory, Building2, UsersRound, Percent, ClipboardList } from 'lucide-react'

const prices = (side, word) => [
  { label: 'Price List', to: `${side}-prices`, tab: `${word} Price List` },
  { label: `Party-${word} Discount Rate`, to: `${side}-prices?v=party` },
  { label: `Brandwise ${word} Charges`, to: `${side}-prices?v=brand` },
  { label: `Party-Brandwise ${word} Charges`, to: `${side}-prices?v=party_brand` },
]

export const MENU = [
  { key: 'home', label: 'Home', icon: LayoutDashboard, to: '', also: ['dashboard'] },
  { key: 'sales', label: 'Sales', icon: TrendingUp, items: [
    { label: 'Customer', to: 'customers' },
    { label: 'Sales Price List', inv: true, sub: prices('sales', 'Sales') },
    { label: 'Estimate', to: 'estimates', find: 'quotation quote' },
    { label: 'Sales Order', to: 'sales-orders' },
    { label: 'Dispatch', to: 'dispatches', inv: true, find: 'delivery challan' },
    { label: 'Sales Return Challan', to: 'sales-return-challans', inv: true },
    { label: 'Sales Invoice', to: 'sales', find: 'tax invoice F8' },
    { label: 'Sales Credit Note', to: 'sales-credit-notes' },
    { label: 'Sales Debit Note', to: 'sales-debit-notes' },
    { label: 'Sales Return', to: 'sales-returns', inv: true },
    { label: 'Payment Receipt', to: 'payment-receipts', find: 'receive money bill wise' },
    { label: 'Cheque Return', to: 'cheque-returns', find: 'bounce dishonour' },
    { label: 'Salesman/Agent Commission Rate (Sales)', to: 'sales-agents', tab: 'Sales Commission' },
    { label: 'Bulk Dispatch/Invoice', inv: true, sub: [{ label: 'Bulk Dispatch', to: 'bulk-dispatch' }, { label: 'Bulk Invoice', to: 'bulk-invoice' }] },
    { label: 'Collection', sub: [{ label: 'Collection Due List', to: 'collections' }, { label: 'Follow-up History', to: 'collections?v=log' }] },
    { label: 'E-Commerce', inv: true, sub: [{ label: 'Marketplace Orders', to: 'ecom-orders' }, { label: 'Marketplace Settlement', to: 'ecom-settlements' }] },
    { label: 'Recurring Invoice', to: 'recurring-invoices', more: true },
  ] },
  { key: 'purchase', label: 'Purchase', icon: ShoppingBag, items: [
    { label: 'Supplier', to: 'suppliers', find: 'vendor msme' },
    { label: 'Purchase Price List', inv: true, sub: prices('purchase', 'Purchase') },
    { label: 'Purchase Requisition', to: 'requisitions' },
    { label: 'Purchase Order', to: 'purchase-orders', find: 'po' },
    { label: 'Goods Receipt Note', to: 'grns', inv: true, find: 'grn' },
    { label: 'Purchase Return Challan', to: 'purchase-return-challans', inv: true },
    { label: 'Purchase Bill', to: 'purchases', find: 'supplier invoice F9' },
    { label: 'Purchase Credit Note', to: 'purchase-credit-notes' },
    { label: 'Purchase Debit Note', to: 'purchase-debit-notes' },
    { label: 'Purchase Return', to: 'purchase-returns', inv: true },
    { label: 'Agent Commission Rate (Purchase)', to: 'purchase-agents', tab: 'Purchase Commission' },
    { label: 'Bulk GRN/Purchase', inv: true, sub: [{ label: 'Bulk GRN', to: 'bulk-grn' }, { label: 'Bulk Purchase Bill', to: 'bulk-bill' }] },
    { label: 'Bill Payment', to: 'bill-payments', find: 'pay supplier bill wise' },
    { label: 'Payment Dues', to: 'payment-dues', find: 'payable msme 45 days' },
    { label: 'Online Payment', to: 'online-payments', find: 'bank file neft batch' },
    { label: 'Progress Milestone', sub: [{ label: 'Milestone Plans', to: 'milestones' }, { label: 'Milestones To Certify Or Bill', to: 'milestones?v=due' }] },
  ] },
  { key: 'finance', label: 'Finance', icon: Landmark, items: [
    { label: 'Chart of Accounts', to: 'accounts', find: 'ledger group new ledger' },
    { label: 'Receipt Payment Voucher', to: 'voucher?type=receipt', also: ['voucher?type=payment', 'voucher'], find: 'F5 F6' },
    { label: 'Transfer Journal', to: 'voucher?type=contra', find: 'contra cash bank F4' },
    { label: 'Reversal Journal', to: 'reversal-journals', find: 'provision accrual' },
    { label: 'Journal Voucher', to: 'voucher?type=journal', find: 'F7' },
    { label: 'Expense Journal', to: 'expenses', find: 'tds rcm' },
    { label: 'GST Adjustment Voucher', to: 'gst-adjustments', find: 'set off pay interest late fee' },
    { label: 'GST ITC Reversal', to: 'itc-reversals', find: 'rule 37 42 43 180 days 17(5) reclaim' },
    { label: 'Bank Reconciliation', to: 'banking', find: 'brs statement' },
    { label: 'Post Dated Cheque Receipt', to: 'pdc-received', find: 'pdc' },
    { label: 'Post Dated Cheque Issued', to: 'pdc-issued', find: 'pdc' },
    { label: 'Adhoc Adjustment with Bill', to: 'bill-adjustments', find: 'advance write off discount bad debt' },
    { label: 'Recurring Journal', to: 'recurring', more: true },
    { label: 'Budget', to: 'budgets', more: true },
    { label: 'Cost Centre', to: 'costcentres', more: true },
    { label: 'Period Lock & Year End', to: 'close', more: true },
  ] },
  { key: 'inventory', label: 'Inventory', icon: Boxes, inv: true, items: [
    { label: 'Item Master', to: 'inventory', find: 'product stock' },
    { label: 'Sub Item', to: 'sub-items', find: 'variant size colour pack' },
    { label: 'Stock Adjustment', to: 'stock-adjustments', find: 'physical count' },
    { label: 'Material Issue', to: 'material-issues' },
    { label: 'Material Receipt', to: 'material-receipts' },
    { label: 'Returnable Delivery Challan', to: 'returnable-challans', find: 'rdc approval' },
    { label: 'Inter Branch', sub: [{ label: 'Branches And Locations', to: 'locations' }, { label: 'Stock Transfer', to: 'transfers', find: 'branch transfer out' }, { label: 'Receive Transfer', to: 'transfers?v=in' }] },
    { label: 'Job Work Outward', sub: [{ label: 'Send Material', to: 'jobwork-out', tab: 'Job Work: Send' }, { label: 'Receive Goods', to: 'jobwork-receipts', tab: 'Job Work: Receive' }, { label: 'Pending Material And ITC-04', to: 'jobwork-status', tab: 'Job Work: Pending' }] },
    { label: 'Job Work inward', sub: [{ label: 'Receive Material', to: 'jobwork-in', tab: 'Job Work In: Receive' }, { label: 'Return Goods', to: 'jobwork-in-returns', tab: 'Job Work In: Return' }, { label: 'Customer Goods With Us', to: 'jobwork-held' }] },
  ] },
  { key: 'pos', label: 'Point Of Sale', icon: Store, inv: true, items: [
    { label: 'Counter Sale', to: 'pos', find: 'billing barcode' },
    { label: 'Counter Bills And Day Close', to: 'pos-bills' },
  ] },
  { key: 'production', label: 'Production', icon: Factory, inv: true, items: [
    { label: 'Production Team', to: 'teams' },
    { label: 'Bill Of Material', to: 'boms', find: 'bom recipe' },
    { label: 'Production Assembling', to: 'assembling', find: 'manufacture' },
    { label: 'Dis Assembling', to: 'disassembling' },
    { label: 'Issue Request From Production Floor', to: 'floor-requests' },
    { label: 'Material Issue To Production Floor', to: 'floor-issues' },
    { label: 'Material Received From Production Floor', to: 'floor-receipts' },
  ] },
  { key: 'asset', label: 'Asset', icon: Building2, to: 'assets', title: 'Fixed Assets', find: 'depreciation register' },
  { key: 'employee', label: 'Employee', icon: UsersRound, items: [
    { label: 'Employee Master', to: 'employees', find: 'staff salary structure' },
    { label: 'Attendance', to: 'attendance', find: 'days leave' },
    { label: 'Salary Sheet', to: 'salary', find: 'payroll pf esi' },
  ] },
  { key: 'tax', label: 'GST & TDS', icon: Percent, items: [
    { label: 'GST Returns And 2B Match', to: 'gst', find: 'gstr-1 gstr-3b gstr-2b registers' },
    { label: 'TDS Register', to: 'tds', find: 'challan form 16a 26q' },
  ] },
  { key: 'report', label: 'Report', icon: ClipboardList, items: [
    { label: 'Day Book And Approvals', to: 'daybook', find: 'vouchers drafts' },
    { label: 'Ledger', to: 'ledgers', find: 'cash book bank book account statement' },
    { label: 'Trial Balance', to: 'reports?r=tb', also: ['reports'] },
    { label: 'Profit And Loss', to: 'reports?r=pnl' },
    { label: 'Balance Sheet', to: 'reports?r=bs' },
    { label: 'Cash Flow', to: 'reports?r=cf' },
    { label: 'Receivables And Payables Ageing', to: 'reports?r=aging' },
    { label: 'Stock Summary', to: 'stock-report', inv: true },
    { label: 'Stock By Location', to: 'stock-report?v=place', inv: true },
    { label: 'Pending Orders', to: 'pending-orders' },
    { label: 'Not Billed Or Not Invoiced', to: 'cut-off', inv: true, find: 'grn accrual period end' },
    { label: 'Quality Check', to: 'quality', find: 'errors duplicates anomalies' },
  ] },
]

const fits = (x, inventory) => inventory || !x.inv
// The menu for one set of books: stock screens are left out when the client does not keep stock.
export const menuFor = (inventory) => MENU.filter((g) => fits(g, inventory)).map((g) => (g.items ? { ...g, items: g.items.filter((i) => fits(i, inventory)) } : g))
// Every screen as one flat list.
export const screensOf = (menu) => menu.flatMap((g) => (g.items ? g.items.flatMap((i) => (i.sub ? i.sub.map((s) => ({ ...s, group: g.label, under: i.label })) : [{ ...i, group: g.label }])) : [{ ...g, label: g.title || g.label, group: '' }]))

// The screen at an address. An entry with a query must match it; otherwise the plain path wins.
export function screenAt(menu, path, search) {
  const now = new URLSearchParams(search)
  let best = null, score = -1
  for (const s of screensOf(menu)) for (const address of [s.to, ...(s.also || [])]) {
    const [p, q = ''] = address.split('?')
    if (p !== path) continue
    const want = [...new URLSearchParams(q)]
    if (want.every(([k, v]) => now.get(k) === v) && want.length > score) { best = s; score = want.length }
  }
  return best
}
