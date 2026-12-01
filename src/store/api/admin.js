// Admin: branding, website CMS, support access, backups/restore drill, data export (portability),
// session/MFA and notifications (blueprint §1, §13, §16).
import { chatExtra } from './helpers.js'
import { channelMessages } from '../../domain/comms.js'
import { fileLabel } from '../../domain/chat.js'
import { fail } from '../../domain/errors.js'
import { requirePerm, can, STAFF_ROLES, ROLES, BASE_ROLES, ALL_PERMS, ROLE_SCOPES, PARTNER_LOCKED_PERMS, PARTNER_ONLY_PERMS, cloneRoles, syncRoles } from '../../domain/rbac.js'
import { recordClientApproval } from '../../domain/tasks.js'
import { uid, hashStr } from '../../lib/rng.js'
import { maskPhone } from '../../lib/format.js'

const DEMO_MFA = '246810'
export const checksum = (obj) => {
  const s = JSON.stringify(obj); let h = 0
  for (let i = 0; i < s.length; i += 97) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return `${s.length.toString(16)}-${h.toString(16)}`
}
const countsOf = (d) => ({ entities: d.entities.length, tasks: d.tasks.length, journals: d.books.journals.length, documents: d.documents.length, invoices: d.invoices.length, leads: d.leads.length })

export function adminApi(ctx) {
  const { tx, done, now, today, notify, comm } = ctx
  return {
    session: {
      mfaHint: DEMO_MFA,
      needsMfa: (userId) => { const u = ctx.db().users.find((x) => x.id === userId); return !!(u && ctx.db().settings.security?.mfaRoles?.includes(u.role)) },
      login(userId, { otp = '' } = {}) {
        return tx(userId, 'auth.login', (d, u) => {
          if (u.role === 'client') fail('FORBIDDEN', 'Clients sign in with their magic link')
          const mfa = d.settings.security?.mfaRoles?.includes(u.role)
          if (mfa && otp !== DEMO_MFA) fail('MFA_REQUIRED', 'Enter the 6-digit code from your authenticator app')
          return done(u.id, { target: { type: 'user', id: u.id }, summary: `Signed in${mfa ? ' with MFA' : ''}` })
        })
      },
      switchTo(userId) { return tx(userId, 'auth.demo_switch', (d, u) => done(u.id, { target: { type: 'user', id: u.id }, summary: 'Demo persona switch (bypasses MFA — demo only)' })) },
    },
    notifications: {
      markRead(actorId, id) { return ctx.store.transact((d) => { const n = d.notifications.find((x) => x.id === id && x.userId === actorId); if (n) n.read = true }) },
      markAllRead(actorId) { return ctx.store.transact((d) => { for (const n of d.notifications) if (n.userId === actorId) n.read = true }) },
    },
    updateBrand(actorId, patch) {
      return tx(actorId, 'settings.brand', (d, u) => {
        requirePerm(u, 'settings.manage', 'change branding')
        const before = { name: d.firm.name, accent: d.firm.accent }
        for (const k of ['name', 'shortName', 'initials', 'tagline', 'accent', 'logo']) if (k in patch) d.firm[k] = patch[k]
        if (patch.name && d.firmEntity) { d.firmEntity.legalName = patch.name; d.firmEntity.tradeName = `${patch.name} (firm)` }
        return done(true, { target: { type: 'firm', id: d.firm.id }, summary: 'Firm branding updated', before, after: { name: d.firm.name, accent: d.firm.accent } })
      })
    },
    updateSitePage(actorId, slug, patch) {
      return tx(actorId, 'site.update', (d, u) => {
        requirePerm(u, 'settings.manage', 'edit website pages')
        const p = d.site.pages.find((x) => x.slug === slug) || fail('NOT_FOUND', 'Page not found')
        if (patch.published && !p.icaiReviewed && !patch.icaiReviewed) fail('VALIDATION', 'Confirm professional-advertising review before publishing')
        Object.assign(p, patch, { updatedAt: now(), reviewedBy: patch.icaiReviewed ? u.id : p.reviewedBy })
        return done(true, { target: { type: 'page', id: slug }, summary: `Website page /${slug} updated${patch.published != null ? ` (${patch.published ? 'published' : 'unpublished'})` : ''}` })
      })
    },
    requestSupport(actorId, { reason, hours = 2, scope = ['Integration logs'] }) {
      return tx(actorId, 'support.request', (d, u) => {
        if (u.role !== 'support') fail('FORBIDDEN', 'Only Arquette support raises access requests')
        if (!reason?.trim()) fail('VALIDATION', 'State the reason')
        const g = { id: uid('sg'), requestedBy: u.id, reason, scope, hours: Math.min(4, Number(hours) || 2), requestedAt: now(), status: 'pending' }
        d.supportGrants.unshift(g)
        notify(d, 'u_rajiv', { type: 'support', title: 'Support access requested', body: reason, link: '/' })
        return done(g.id, { summary: `Support requested ${g.hours} h access: ${reason}` })
      })
    },
    decideSupport(actorId, id, approve) {
      return tx(actorId, 'support.decide', (d, u) => {
        requirePerm(u, 'support.grant', 'grant support access')
        const g = d.supportGrants.find((x) => x.id === id) || fail('NOT_FOUND', 'Request not found')
        if (g.status !== 'pending') fail('INVALID_TRANSITION', 'Already decided')
        g.status = approve ? 'active' : 'denied'; g.approvedBy = u.id; g.approvedAt = now()
        if (approve) g.expiresAt = now() + g.hours * 3600000
        return done(g.status, { target: { type: 'supportGrant', id }, summary: `Support access ${approve ? `granted for ${g.hours} h (auto-expires; no client financial data)` : 'denied'}` })
      })
    },
    revokeSupport(actorId, id) {
      return tx(actorId, 'support.revoke', (d, u) => {
        requirePerm(u, 'support.grant', 'revoke support access')
        const g = d.supportGrants.find((x) => x.id === id) || fail('NOT_FOUND', 'Grant not found')
        g.status = 'revoked'; g.expiresAt = now()
        return done(true, { target: { type: 'supportGrant', id }, summary: 'Support access revoked' })
      })
    },
    runBackup(actorId) {
      return tx(actorId, 'backup.run', (d, u) => {
        requirePerm(u, 'settings.manage', 'run backups')
        const b = { id: uid('bk'), at: now(), sizeMb: Math.round(JSON.stringify(d).length / 1048576 * 140), location: 'Encrypted object storage (primary) + offsite copy', status: 'completed', checksum: checksum(d) }
        d.backups.unshift(b)
        return done(b.id, { summary: `Manual encrypted backup completed (${b.checksum})` })
      })
    },
    // Restore drill: serialise → restore into an isolated copy → compare counts and checksum.
    restoreDrill(actorId) {
      return tx(actorId, 'backup.restore_drill', (d, u) => {
        requirePerm(u, 'settings.manage', 'run restore drills')
        const t0 = Date.now()
        const snapshot = JSON.stringify(d)
        const restored = JSON.parse(snapshot)
        const ok = checksum(restored) === checksum(d) && JSON.stringify(countsOf(restored)) === JSON.stringify(countsOf(d))
        const drill = { id: uid('rd'), at: now(), by: u.id, target: 'Isolated in-memory sandbox', rpoHours: 24, rtoMinutes: Math.max(1, Math.round((Date.now() - t0) / 60000)), result: ok ? 'passed' : 'failed', note: `${Object.entries(countsOf(restored)).map(([k, v]) => `${v} ${k}`).join(', ')} verified; checksum ${checksum(restored)}` }
        d.restoreDrills.unshift(drill)
        return done(drill, { summary: `Restore drill ${drill.result}: ${drill.note}` })
      })
    },
    exportData(actorId) {
      return tx(actorId, 'data.export', (d, u) => {
        requirePerm(u, 'settings.manage', 'export firm data')
        const copy = JSON.parse(JSON.stringify(d))
        for (const e of copy.entities) for (const v of e.vault || []) v.secret = '[redacted in export — re-enter after import]'
        return done(JSON.stringify(copy, null, 1), { summary: 'Full firm data exported (JSON, vault secrets redacted)' })
      })
    },
    updateSetting(actorId, path, value) {
      return tx(actorId, 'settings.update', (d, u) => {
        requirePerm(u, 'settings.manage', 'change settings')
        const keys = path.split('.'); let o = d.settings
        for (const k of keys.slice(0, -1)) o = o[k] ||= {}
        const before = o[keys.at(-1)]; o[keys.at(-1)] = value
        return done(true, { summary: `Setting ${path} changed`, before: { [path]: before }, after: { [path]: value } })
      })
    },
    addBranch(actorId, { name, address, city = '' }) {
      return tx(actorId, 'settings.branch', (d, u) => {
        requirePerm(u, 'settings.manage', 'add branches')
        if (!name?.trim() || !address?.trim()) fail('VALIDATION', 'Branch name and address are required')
        if (d.firm.branches.some((b) => b.name.toLowerCase() === name.trim().toLowerCase())) fail('DUPLICATE', 'A branch with this name exists')
        const b = { id: uid('br'), name: name.trim(), address: address.trim(), city: city.trim() }
        d.firm.branches.push(b)
        return done(b.id, { target: { type: 'branch', id: b.id, label: b.name }, summary: `Branch added: ${b.name}` })
      })
    },
    setUserBranch(actorId, userId, branchId) {
      return tx(actorId, 'users.branch', (d, u) => {
        requirePerm(u, 'settings.users', 'move staff between branches')
        const t = d.users.find((x) => x.id === userId) || fail('NOT_FOUND', 'User not found')
        if (!d.firm.branches.some((b) => b.id === branchId)) fail('VALIDATION', 'Unknown branch')
        const before = t.branchId; t.branchId = branchId
        return done(true, { target: { type: 'user', id: t.id, label: t.name }, summary: `${t.name} moved to ${d.firm.branches.find((b) => b.id === branchId).name}`, before: { branchId: before }, after: { branchId } })
      })
    },
    addUser(actorId, { name, email, phone = '', role = 'article', title = '', team = '', managerId = null, branchId = '', mfa = false } = {}) {
      return tx(actorId, 'users.create', (d, u) => {
        requirePerm(u, 'settings.users', 'add staff')
        const cleanName = String(name || '').trim()
        const cleanEmail = String(email || '').trim().toLowerCase()
        if (!cleanName) fail('VALIDATION', 'Staff name is required')
        if (!cleanEmail || !cleanEmail.includes('@')) fail('VALIDATION', 'Enter a valid work email')
        if (d.users.some((x) => (x.email || '').toLowerCase() === cleanEmail)) fail('DUPLICATE', 'A user with this email already exists')
        if (!STAFF_ROLES.includes(role)) fail('VALIDATION', 'Unknown role')
        if (role === 'partner' && u.role !== 'partner') fail('FORBIDDEN', 'Only a partner can create a partner account')
        const defaultBranch = d.firm.branches[0]?.id || 'br_blr'
        const chosenBranch = branchId || defaultBranch
        if (!d.firm.branches.some((b) => b.id === chosenBranch)) fail('VALIDATION', 'Unknown branch')
        let validManager = null
        if (managerId) {
          const mgr = d.users.find((x) => x.id === managerId && !['client', 'support'].includes(x.role) && x.active !== false)
          if (!mgr) fail('VALIDATION', 'Unknown reporting manager')
          validManager = mgr.id
        }
        const defaultTeam = ['hr', 'admin', 'billing'].includes(role) ? 'Admin' : role === 'partner' ? 'Leadership' : role === 'ca' ? 'Audit' : 'Tax'
        const enforceMfa = !!d.settings.security?.mfaRoles?.includes(role)
        const staff = {
          id: uid('u'),
          name: cleanName,
          role,
          title: String(title || '').trim() || ROLES[role].label,
          team: String(team || '').trim() || defaultTeam,
          managerId: validManager,
          skills: [],
          costRate: 0,
          billRate: 0,
          joinedOn: today(),
          email: cleanEmail,
          phone: String(phone || '').trim(),
          active: true,
          status: 'active',
          mfa: enforceMfa || !!mfa,
          capacity: 8,
          branchId: chosenBranch,
          leaveBalance: { casual: 12, earned: 18, sick: 7 },
        }
        d.users.push(staff)
        if (validManager && validManager !== u.id) {
          notify(d, validManager, { type: 'security', title: `New team member: ${staff.name}`, body: ROLES[role].short, link: '/people' })
        }
        return done(staff.id, {
          target: { type: 'user', id: staff.id, label: staff.name },
          summary: `Added staff: ${staff.name} (${ROLES[role].short})`,
          after: { name: staff.name, email: staff.email, role, branchId: chosenBranch, managerId: validManager, mfa: staff.mfa },
        })
      })
    },
    // Role / reporting-line / MFA changes for staff accounts — audited with before/after.
    updateUser(actorId, userId, patch) {
      return tx(actorId, 'users.update', (d, u) => {
        requirePerm(u, 'settings.users', 'manage users')
        const t = d.users.find((x) => x.id === userId) || fail('NOT_FOUND', 'User not found')
        if (['client', 'support'].includes(t.role)) fail('FORBIDDEN', 'Client and support accounts are managed elsewhere')
        if (t.id === u.id && 'role' in patch && patch.role !== t.role) fail('MAKER_CHECKER', 'You cannot change your own role')
        if ('role' in patch && !STAFF_ROLES.includes(patch.role)) fail('VALIDATION', 'Unknown role')
        if (patch.role === 'partner' && u.role !== 'partner') fail('FORBIDDEN', 'Only a partner can grant the partner role')
        if (t.role === 'partner' && patch.role && patch.role !== 'partner' && d.users.filter((x) => x.role === 'partner' && x.active !== false).length < 2) fail('VALIDATION', 'The firm must keep at least one active partner')
        const before = {}, after = {}
        for (const k of ['role', 'managerId', 'mfa', 'capacity']) if (k in patch && patch[k] !== t[k]) { before[k] = t[k]; after[k] = patch[k]; t[k] = patch[k] }
        if (!Object.keys(after).length) return done(false, { summary: 'No change' })
        notify(d, t.id, { type: 'security', title: 'Your account was updated', body: Object.keys(after).join(', '), link: '/' })
        return done(true, { target: { type: 'user', id: t.id, label: t.name }, summary: `User ${t.name} updated: ${Object.entries(after).map(([k, v]) => `${k} → ${v}`).join(', ')}`, before, after })
      })
    },
    createRole(actorId, { label, short = '', scope = 'assigned', perms = [], copyFrom = '' } = {}) {
      return tx(actorId, 'roles.create', (d, u) => {
        requirePerm(u, 'settings.users', 'create roles')
        const cleanLabel = String(label || '').trim()
        if (!cleanLabel) fail('VALIDATION', 'Role name is required')
        d.roles ||= cloneRoles(ROLES)
        if (Object.values(d.roles).some((r) => r.label.toLowerCase() === cleanLabel.toLowerCase())) {
          fail('DUPLICATE', 'A role with this name already exists')
        }
        const baseSlug = cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'custom_role'
        let key = baseSlug
        let n = 2
        while (d.roles[key] || ['client', 'support', 'system'].includes(key)) { key = `${baseSlug}_${n++}` }
        const cleanShort = String(short || '').trim() || cleanLabel.slice(0, 20)
        if (!ROLE_SCOPES.some(([k]) => k === scope)) fail('VALIDATION', 'Unknown data scope')
        if (scope === 'firm' && u.role !== 'partner') fail('FORBIDDEN', 'Only a partner can grant firm-wide scope')
        const seedPerms = Array.isArray(perms) && perms.length ? perms : copyFrom && (d.roles[copyFrom] || ROLES[copyFrom]) ? (d.roles[copyFrom] || ROLES[copyFrom]).perms : []
        const cleanPerms = [...new Set(seedPerms.filter((p) => ALL_PERMS.includes(p) && !['portal.use', 'support.console'].includes(p)))]
        if (u.role !== 'partner' && cleanPerms.some((p) => PARTNER_ONLY_PERMS.includes(p))) {
          fail('FORBIDDEN', 'Only a partner can grant administrative permissions')
        }
        d.roles[key] = { label: cleanLabel, short: cleanShort, scope, perms: cleanPerms, custom: true }
        syncRoles(d.roles)
        return done(key, {
          target: { type: 'role', id: key, label: cleanLabel },
          summary: `Added role: ${cleanLabel} (${cleanPerms.length} permissions)`,
          after: { label: cleanLabel, short: cleanShort, scope, perms: cleanPerms },
        })
      })
    },
    updateRole(actorId, roleKey, patch = {}) {
      return tx(actorId, 'roles.update', (d, u) => {
        requirePerm(u, 'settings.users', 'manage roles and permissions')
        d.roles ||= cloneRoles(ROLES)
        const cur = d.roles[roleKey]
        if (!cur) fail('NOT_FOUND', 'Role not found')
        if (['client', 'support'].includes(roleKey)) fail('FORBIDDEN', 'System portal roles cannot be modified')
        if (roleKey === 'partner' && u.role !== 'partner') fail('FORBIDDEN', 'Only a partner can edit the partner role')
        const nextLabel = 'label' in patch ? String(patch.label || '').trim() : cur.label
        if (!nextLabel) fail('VALIDATION', 'Role name is required')
        if (Object.entries(d.roles).some(([k, r]) => k !== roleKey && r.label.toLowerCase() === nextLabel.toLowerCase())) {
          fail('DUPLICATE', 'A role with this name already exists')
        }
        const nextShort = 'short' in patch ? (String(patch.short || '').trim() || nextLabel.slice(0, 20)) : cur.short
        const nextScope = 'scope' in patch ? patch.scope : cur.scope
        if (!ROLE_SCOPES.some(([k]) => k === nextScope)) fail('VALIDATION', 'Unknown data scope')
        if (nextScope === 'firm' && nextScope !== cur.scope && u.role !== 'partner') fail('FORBIDDEN', 'Only a partner can grant firm-wide scope')
        const nextPerms = 'perms' in patch
          ? [...new Set((patch.perms || []).filter((p) => ALL_PERMS.includes(p) && !['portal.use', 'support.console'].includes(p)))]
          : [...cur.perms]
        if (roleKey === 'partner') {
          for (const p of PARTNER_LOCKED_PERMS) if (!nextPerms.includes(p)) nextPerms.push(p)
        }
        const added = nextPerms.filter((p) => !cur.perms.includes(p))
        const removed = cur.perms.filter((p) => !nextPerms.includes(p))
        if (u.role !== 'partner' && [...added, ...removed].some((p) => PARTNER_ONLY_PERMS.includes(p))) {
          fail('FORBIDDEN', 'Only a partner can change administrative permissions')
        }
        if (nextLabel === cur.label && nextShort === cur.short && nextScope === cur.scope && !added.length && !removed.length) {
          return done(false, { summary: 'No role changes' })
        }
        const before = { label: cur.label, short: cur.short, scope: cur.scope, perms: [...cur.perms] }
        d.roles[roleKey] = {
          ...cur,
          label: nextLabel,
          short: nextShort,
          scope: nextScope,
          perms: nextPerms,
          ...(BASE_ROLES[roleKey] ? { system: true } : { custom: true }),
        }
        syncRoles(d.roles)
        const parts = []
        if (nextLabel !== cur.label) parts.push(`renamed to ${nextLabel}`)
        if (nextScope !== cur.scope) parts.push(`scope → ${nextScope}`)
        if (added.length) parts.push(`granted ${added.join(', ')}`)
        if (removed.length) parts.push(`removed ${removed.join(', ')}`)
        return done(true, {
          target: { type: 'role', id: roleKey, label: nextLabel },
          summary: `Updated role ${cur.short}: ${parts.join('; ')}`,
          before,
          after: { label: nextLabel, short: nextShort, scope: nextScope, perms: nextPerms },
        })
      })
    },
    deleteRole(actorId, roleKey) {
      return tx(actorId, 'roles.delete', (d, u) => {
        requirePerm(u, 'settings.users', 'delete roles')
        d.roles ||= cloneRoles(ROLES)
        const cur = d.roles[roleKey]
        if (!cur) fail('NOT_FOUND', 'Role not found')
        if (BASE_ROLES[roleKey] || cur.system) fail('FORBIDDEN', 'Built-in roles cannot be deleted')
        if (d.users.some((x) => x.role === roleKey)) fail('CONFLICT', 'Reassign staff off this role before deleting it')
        delete d.roles[roleKey]
        syncRoles(d.roles)
        return done(true, { target: { type: 'role', id: roleKey, label: cur.label }, summary: `Deleted custom role: ${cur.label}` })
      })
    },
    // Client portal (magic link + OTP; client sees only own entity)
    portal: {
      openLink(token) {
        const d = ctx.db(); const l = d.portalLinks.find((x) => x.token === token)
        if (!l) fail('NOT_FOUND', 'This link is not valid')
        if (l.expiresAt < now()) fail('EXPIRED', 'This link has expired — ask your CA for a new one')
        const u = d.users.find((x) => x.id === l.userId); const e = d.entities.find((x) => x.id === l.entityId)
        return { entityName: e.tradeName, userName: u.name, phone: maskPhone(u.phone), userId: u.id }
      },
      sendOtp(token, purpose = 'login') {
        return ctx.store.transact((d) => {
          const l = d.portalLinks.find((x) => x.token === token) || fail('NOT_FOUND', 'Invalid link')
          const code = String(100000 + (hashStr(`${token}${now()}`) % 900000))
          d.otps = { ...(d.otps || {}), [`${token}:${purpose}`]: { code, exp: now() + 300000, tries: 0 } }
          return code
        })
      },
      verifyOtp(token, code, purpose = 'login') {
        return ctx.store.transact((d) => {
          const l = d.portalLinks.find((x) => x.token === token) || fail('NOT_FOUND', 'Invalid link')
          const o = d.otps?.[`${token}:${purpose}`]
          if (!o || o.exp < now()) fail('EXPIRED', 'Code expired — request a new one')
          if (o.tries >= 5) fail('RATE_LIMITED', 'Too many attempts')
          if (o.code !== String(code).trim()) { o.tries++; fail('VALIDATION', 'Incorrect code') }
          delete d.otps[`${token}:${purpose}`]
          l.lastUsedAt = now()
          const u = d.users.find((x) => x.id === l.userId)
          ctx.audit(d, u, purpose === 'login' ? 'portal.login' : 'portal.otp_verified', { entityId: l.entityId, summary: purpose === 'login' ? 'Client signed in with magic link + OTP' : `OTP verified for ${purpose}` })
          return u.id
        })
      },
      approveFiling(clientUserId, taskId, { approved, token, code }) {
        if (approved) this.verifyOtp(token, code, `approve:${taskId}`)
        return tx(clientUserId, 'portal.approve_filing', (d, u) => {
          const t = d.tasks.find((x) => x.id === taskId) || fail('NOT_FOUND', 'Item not found')
          if (t.entityId !== u.entityId) fail('FORBIDDEN', 'Not your filing')
          recordClientApproval(t, { approved, by: u.id, now: now(), note: approved ? 'Approved with OTP on the client portal' : 'Client asked for changes' })
          notify(d, t.assigneeId, { type: 'approval', title: `Client ${approved ? 'approved' : 'rejected'}: ${t.title}`, body: approved ? 'OTP verified — you can file now' : 'Client asked for changes', link: `/work/task/${t.id}` })
          return done(true, { target: { type: 'task', id: t.id, label: t.title }, entityId: t.entityId, summary: `Client ${approved ? 'approved' : 'rejected'} ${t.title}${approved ? ' (OTP verified)' : ''}` })
        })
      },
      acceptLetter(clientUserId, letterId, { token, code, accept = true }) {
        if (accept) this.verifyOtp(token, code, `letter:${letterId}`)
        return tx(clientUserId, accept ? 'portal.letter_accept' : 'portal.letter_decline', (d, u) => {
          const l = (d.engagementLetters || []).find((x) => x.id === letterId) || fail('NOT_FOUND', 'Letter not found')
          if (l.entityId !== u.entityId) fail('FORBIDDEN', 'Not your engagement letter')
          if (l.status !== 'sent') fail('INVALID_TRANSITION', 'This letter is not awaiting acceptance')
          l.status = accept ? 'accepted' : 'declined'; l.decidedAt = now(); l.decidedBy = u.id; l.method = accept ? 'OTP e-acceptance on client portal' : 'declined on portal'
          notify(d, l.sentBy || 'u_rajiv', { type: 'approval', title: `Engagement letter ${l.status} — ${d.entities.find((e) => e.id === l.entityId)?.tradeName}`, body: l.fy, link: `/clients/${l.entityId}?tab=agreements` })
          return done(l.status, { target: { type: 'letter', id: l.id }, entityId: l.entityId, summary: `Engagement letter ${l.fy} ${l.status} by client${accept ? ' (OTP verified)' : ''}` })
        })
      },
      message(clientUserId, text = '', extra = {}) {
        return tx(clientUserId, 'portal.message', (d, u) => {
          if (u.role !== 'client') fail('FORBIDDEN', 'Only clients send messages from the portal')
          const more = chatExtra(extra, (id) => channelMessages(d, u.entityId, 'portal').some((m) => m.id === id))
          if (!text?.trim() && !more.file) fail('VALIDATION', 'Message is empty')
          Object.assign(comm(d, { entityId: u.entityId, channel: 'portal', direction: 'in', from: u.id, body: text.trim() }), more)
          const g = d.engagements.find((x) => x.entityId === u.entityId)
          notify(d, g?.team?.preparer || 'u_rajiv', { type: 'message', title: `Message from ${u.name}`, body: (text.trim() || fileLabel(more.file)).slice(0, 100), link: `/comms?c=portal:${u.entityId}` })
          return done(true, { entityId: u.entityId, summary: 'Secure message sent from client portal' })
        })
      },
    },
    canManage: (u) => can(u, 'settings.manage'),
  }
}
