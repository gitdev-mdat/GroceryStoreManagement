// Tiny stale-while-revalidate cache for Supabase reads (no extra dependency).
//
// - One entry per key; concurrent reads of the same key share one request.
// - Cached data is shown immediately and refreshed in the background when it
//   is older than `staleMs`, when the tab becomes visible again, or when the
//   device comes back online, so a change saved on another family member's
//   phone shows up without a manual reload.
// - A write (`setQueryData`) bumps the entry's version; a read that started
//   before the write is discarded instead of overwriting the newer value.
// - A failed refresh keeps the last good data and reports the error; it never
//   turns into an empty result.

import { useCallback, useEffect, useSyncExternalStore } from 'react'

const entries = new Map()
const DEFAULT_STALE_MS = 30_000

function blank() {
  return { status: 'idle', data: undefined, error: null, updatedAt: 0, isFetching: false }
}

function entryOf(key) {
  let entry = entries.get(key)
  if (!entry) {
    entry = { snapshot: blank(), version: 0, promise: null, listeners: new Set(), fetcher: null, staleMs: DEFAULT_STALE_MS }
    entries.set(key, entry)
  }
  return entry
}

function publish(entry, patch) {
  entry.snapshot = { ...entry.snapshot, ...patch }
  for (const listener of entry.listeners) listener()
}

export function getQueryState(key) {
  return entries.get(key)?.snapshot || blank()
}

export function isFresh(key, staleMs = DEFAULT_STALE_MS) {
  const snap = getQueryState(key)
  return snap.status === 'success' && Date.now() - snap.updatedAt < staleMs
}

/**
 * Read `key`, sharing an in-flight request. Resolves with the data (or rejects
 * with the error). Fresh data is returned without a request unless `force`.
 */
export function fetchQuery(key, fetcher, { staleMs = DEFAULT_STALE_MS, force = false } = {}) {
  const entry = entryOf(key)
  if (fetcher) entry.fetcher = fetcher
  entry.staleMs = staleMs
  if (entry.promise) return entry.promise
  if (!force && isFresh(key, staleMs)) return Promise.resolve(entry.snapshot.data)
  if (!entry.fetcher) return Promise.reject(new Error(`No fetcher for ${key}`))

  const startedVersion = entry.version
  publish(entry, { isFetching: true, status: entry.snapshot.status === 'success' ? 'success' : 'loading' })
  const promise = Promise.resolve()
    .then(() => entry.fetcher())
    .then(data => {
      entry.promise = null
      if (entry.version !== startedVersion) {
        // A save landed while this read was in flight: keep the saved value.
        publish(entry, { isFetching: false })
        return entry.snapshot.data
      }
      entry.version += 1
      publish(entry, { status: 'success', data, error: null, updatedAt: Date.now(), isFetching: false })
      return data
    }, error => {
      entry.promise = null
      const hasData = entry.snapshot.status === 'success'
      publish(entry, { status: hasData ? 'success' : 'error', error, isFetching: false })
      throw error
    })
  entry.promise = promise
  return promise
}

/** Start a read in the background (errors are kept on the entry, not thrown). */
export function prefetchQuery(key, fetcher, options) {
  fetchQuery(key, fetcher, options).catch(() => {})
}

/** Replace cached data after a confirmed write. `updater` gets the old data. */
export function setQueryData(key, updater) {
  const entry = entryOf(key)
  const next = typeof updater === 'function' ? updater(entry.snapshot.data) : updater
  entry.version += 1
  publish(entry, { status: 'success', data: next, error: null, updatedAt: Date.now() })
}

/** Mark matching entries stale; those on screen are refreshed right away. */
export function invalidateQueries(match) {
  const test = typeof match === 'function' ? match : (key) => key.startsWith(match)
  for (const [key, entry] of entries) {
    if (!test(key)) continue
    entry.snapshot = { ...entry.snapshot, updatedAt: 0 }
    if (entry.listeners.size && entry.fetcher) prefetchQuery(key, null, { staleMs: entry.staleMs })
  }
}

/**
 * Forget matching entries so the next visit waits for fresh data instead of
 * briefly showing figures that a confirmed write has made wrong. Entries on
 * screen are re-read in place.
 */
export function removeQueries(match) {
  const test = typeof match === 'function' ? match : (key) => key.startsWith(match)
  for (const [key, entry] of [...entries]) {
    if (!test(key)) continue
    if (entry.listeners.size) invalidateQueries(k => k === key)
    else entries.delete(key)
  }
}

export function clearQueryCache() {
  entries.clear()
}

function revalidateVisible() {
  for (const [key, entry] of entries) {
    if (entry.listeners.size && entry.fetcher && !isFresh(key, Math.min(entry.staleMs, 10_000))) {
      prefetchQuery(key, null, { staleMs: entry.staleMs, force: true })
    }
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('focus', revalidateVisible)
  window.addEventListener('online', revalidateVisible)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') revalidateVisible() })
}

/**
 * React binding. Returns { data, error, status, isFetching, refetch }.
 * status: 'idle' | 'loading' | 'success' | 'error' ('success' keeps data while a
 * background refresh runs or fails).
 */
export function useQuery(key, fetcher, { staleMs = DEFAULT_STALE_MS, enabled = true } = {}) {
  const subscribe = useCallback((listener) => {
    if (!key) return () => {}
    const entry = entryOf(key)
    entry.listeners.add(listener)
    return () => entry.listeners.delete(listener)
  }, [key])
  const snapshot = useSyncExternalStore(subscribe, () => (key ? getQueryState(key) : IDLE))

  useEffect(() => {
    if (!key || !enabled) return
    prefetchQuery(key, fetcher, { staleMs })
    // The fetcher is keyed: a new function identity for the same key is not a new query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled, staleMs])

  const refetch = useCallback(() => (key ? fetchQuery(key, fetcher, { staleMs, force: true }) : Promise.resolve()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, staleMs])
  return { ...snapshot, refetch }
}

const IDLE = blank()
