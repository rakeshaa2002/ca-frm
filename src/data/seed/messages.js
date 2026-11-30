// Two recent client messages that still need a reply. ALL DATA IS FICTIONAL. Draws no random numbers.
export function seedMessages(db) {
  const add = (id, entityId, channel, minutesAgo, body, subject = '') => db.communications.push({ id, entityId, channel, direction: 'in', at: Date.now() - minutesAgo * 60000, body, subject, from: 'client', status: 'received', auto: false, taskId: null, leadId: null, template: null })
  add('cm_new1', 'e_kavya', 'whatsapp', 50, 'Video KYC for the DSC is done. What is the next step?')
  add('cm_new2', 'e_greenfield', 'email', 95, 'The signed financial statements will reach you on Friday. Please resend the final draft for our board.', 'Re: AOC-4 — signed financials pending')
}
