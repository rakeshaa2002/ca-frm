// Builds the complete demo database relative to `today`, deterministically.
import { todayIso, fyOf, prevFy } from '../../lib/dates.js'
import { buildFirm, buildUsers, buildHolidays } from './firm.js'
import { buildEntities, buildEngagements } from './entities.js'
import { seedGrowth } from './growth.js'
import { seedWork } from './work.js'
import { seedPeople } from './people.js'
import { seedBilling } from './billing.js'
import { seedSharma } from './books-sharma.js'
import { seedBluepeak } from './books-bluepeak.js'
import { seedSundaram } from './books-sundaram.js'
import { seedFirmBooks } from './books-firm.js'
import { seedDocuments, seedComms, seedNotifications } from './comms.js'
import { seedAdmin } from './admin.js'
import { seedTrade } from './trade.js'
import { seedAudit } from './audit.js'
import { seedControls } from './controls.js'
import { seedTax } from './tax.js'
import { seedPractice } from './practice.js'
import { seedMovement } from './movement.js'
import { seedHrms } from './hrms.js'
import { seedEmployees } from './employees.js'
import { seedLifecycle } from './lifecycle.js'
import { seedApplicability } from './applicability.js'
import { seedDocumentExtras } from './documents.js'
import { seedMessages } from './messages.js'
import { seedAgreements } from './agreements.js'
import { seedEsign } from './esign.js'
import { seedQueries } from './queries.js'
import { seedTaxRecords } from './taxrecords.js'
import { seedErp } from './erp.js'

export const SEED_VERSION = 27

export function buildSeed(today = todayIso()) {
  const curFy = fyOf(today)
  const pfy = prevFy(curFy)
  const { entities, firmEntity } = buildEntities(today)
  const db = {
    meta: { version: SEED_VERSION, seededOn: today, createdAt: Date.now(), updatedAt: Date.now(), tenantId: 't_iyermenon' },
    firm: buildFirm(), users: buildUsers(today), holidays: buildHolidays(curFy), entities, firmEntity,
    engagements: [], obligations: [], tasks: [], docRequests: [], documents: [], docFolders: [], communications: [], notifications: [],
    leads: [], spamLeads: [], invoices: [], extraWork: [], timesheets: [], attendance: [], attendanceCorrections: [], leaves: [], staffAssets: [], employees: [], employeeDocs: [], performance: [],
    books: { settings: {}, accounts: [], journals: [], items: [], counters: {}, bank: {}, gst2b: {} },
    portalLinks: [], audit: [], webhooks: [], idempotency: {}, rateLimits: {}, supportGrants: [], backups: [], restoreDrills: [],
    handovers: [], conflicts: [], overrides: [], site: { pages: [] }, settings: {}, metricsHistory: [],
  }
  db.engagements = buildEngagements(entities, today)
  seedGrowth(db, { today })
  const { focus } = seedWork(db, { curFy, today })
  seedPeople(db, { curFy, today })
  seedBilling(db, { curFy, today })
  seedSharma(db, { prevFy: pfy, curFy, today })
  seedBluepeak(db, { prevFy: pfy, curFy, today })
  seedSundaram(db, { prevFy: pfy, curFy, today })
  seedFirmBooks(db, { curFy, today })
  seedTrade(db, { today })
  seedAudit(db, { today })
  seedControls(db, { curFy, prevFy: pfy, today })
  seedTax(db, { today })
  seedDocuments(db, { curFy, today, focus })
  seedComms(db, { today, focus })
  seedNotifications(db, { today })
  seedAdmin(db, { today })
  seedPractice(db, { today })
  seedMovement(db, { today })
  seedHrms(db, { today })
  seedEmployees(db, { today })
  seedLifecycle(db, { today })
  seedApplicability(db, { today })
  seedDocumentExtras(db, { today })
  seedMessages(db)
  seedAgreements(db, { today })
  seedEsign(db, { today })
  seedQueries(db, { today })
  seedTaxRecords(db, { today })
  seedErp(db, { today })
  db.meta.focusMonth = focus
  return db
}
