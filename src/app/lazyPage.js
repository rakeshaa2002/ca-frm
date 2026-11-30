// React.lazy remembers a failed load, so one network hiccup (or a new release that replaced the old files) would
// leave a screen broken until the browser is refreshed. Try again once, then refresh the page at most once a minute.
import { lazy } from 'react'

const KEY = 'caos.pageReloadAt'
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function loadWithRetry(load) {
  try { return await load() } catch { await pause(600) }
  try { return await load() } catch (error) {
    if (navigator.onLine === false) throw error // a refresh would only show the browser's offline page
    try {
      if (Date.now() - (Number(sessionStorage.getItem(KEY)) || 0) < 60000) throw error
      sessionStorage.setItem(KEY, String(Date.now()))
    } catch { throw error } // already refreshed, or storage is blocked: show the error instead of looping
    window.location.reload()
    return new Promise(() => {}) // keep the loading state until the refresh happens
  }
}

export const lazyPage = (load) => lazy(() => loadWithRetry(load))
