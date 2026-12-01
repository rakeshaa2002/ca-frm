// Photos, files and voice messages sent in chat. They are kept in IndexedDB, not in the main database: localStorage
// is only a few MB, and filling it would stop every other change from being saved. Tabs of this browser share them.
// DEMO LIMIT: they never leave this browser. With a server, upload to private storage and scan the content instead.
const DB = 'caos.files'
const STORE = 'files'
// The type comes from the file extension, never from the browser or the sender, so a web page renamed to .pdf cannot run here.
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
const urls = new Map()

function run(mode, work) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(STORE, mode)
      const req = work(tx.objectStore(STORE))
      tx.oncomplete = () => { db.close(); resolve(req.result) }
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })
}

export async function saveFile(blob, name = '') {
  const id = `f_${crypto.randomUUID()}`
  const voice = !name
  const type = voice ? (/^audio\/[\w.+-]+/.exec(blob.type)?.[0] || 'audio/webm') : MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream'
  await run('readwrite', (s) => s.put(new Blob([blob], { type }), id))
  return { id, type, size: blob.size }
}
// an address for the file, or null when it is not in this browser
export async function fileUrl(id) {
  if (!urls.has(id)) {
    const blob = await run('readonly', (s) => s.get(id))
    if (!blob) return null
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob))
  }
  return urls.get(id)
}
export async function removeFile(id) {
  if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id) }
  await run('readwrite', (s) => s.delete(id))
}
export async function clearFiles() {
  for (const u of urls.values()) URL.revokeObjectURL(u)
  urls.clear()
  if (typeof indexedDB !== 'undefined') await run('readwrite', (s) => s.clear())
}
