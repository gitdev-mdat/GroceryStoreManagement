import test from 'node:test'
import assert from 'node:assert/strict'
import { clearQueryCache, fetchQuery, getQueryState, removeQueries, setQueryData } from '../src/lib/queryCache.js'
import { indexMonthRows, shiftMonthKeepDay, withSavedRow, withoutDay } from '../src/lib/dailyRevenue.js'

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }

test('concurrent reads of one key share a single request', async () => {
  clearQueryCache()
  let calls = 0
  const fetcher = async () => { calls += 1; return [1] }
  const [a, b] = await Promise.all([fetchQuery('k', fetcher), fetchQuery('k', fetcher)])
  assert.equal(calls, 1)
  assert.equal(a, b)
  await fetchQuery('k', fetcher) // fresh: no request
  assert.equal(calls, 1)
  await fetchQuery('k', fetcher, { force: true })
  assert.equal(calls, 2)
})

test('a read that started before a confirmed write never overwrites it', async () => {
  clearQueryCache()
  const slow = deferred()
  const pending = fetchQuery('m', () => slow.promise)
  setQueryData('m', { value: 'saved' })
  slow.resolve({ value: 'stale server copy' })
  assert.deepEqual(await pending, { value: 'saved' })
  assert.deepEqual(getQueryState('m').data, { value: 'saved' })
})

test('a failed refresh keeps the last good data; a failed first load is an error, not empty', async () => {
  clearQueryCache()
  await fetchQuery('r', async () => ['ok'])
  await assert.rejects(fetchQuery('r', async () => { throw new Error('offline') }, { force: true }))
  assert.equal(getQueryState('r').status, 'success')
  assert.deepEqual(getQueryState('r').data, ['ok'])
  await assert.rejects(fetchQuery('x', async () => { throw new Error('offline') }))
  assert.equal(getQueryState('x').status, 'error')
  assert.equal(getQueryState('x').data, undefined)
})

test('removeQueries forgets entries so stale figures are not shown', async () => {
  clearQueryCache()
  await fetchQuery('report:month:2026-11', async () => 1)
  removeQueries('report:')
  assert.equal(getQueryState('report:month:2026-11').status, 'idle')
})

test('month index: O(1) lookup by date and explicit conflicts', () => {
  const month = indexMonthRows('2026-11', [
    { id: 'a', sale_date: '2026-11-01', total_amount: 1000 },
    { id: 'b', sale_date: '2026-11-02', total_amount: 2000 },
    { id: 'c', sale_date: '2026-11-02', total_amount: 3000 },
  ])
  assert.equal(month.byDate.get('2026-11-01').id, 'a')
  assert.equal(month.byDate.has('2026-11-03'), false)
  assert.deepEqual(month.conflicts, ['2026-11-02'])
})

test('month index after save and delete', () => {
  let month = indexMonthRows('2026-11', [{ id: 'a', sale_date: '2026-11-05', total_amount: 1000 }])
  month = withSavedRow(month, { id: 'n', sale_date: '2026-11-03', total_amount: 5000 })
  assert.deepEqual(month.rows.map(r => r.sale_date), ['2026-11-03', '2026-11-05'])
  month = withSavedRow(month, { id: 'n', sale_date: '2026-11-03', total_amount: 6000 })
  assert.equal(month.rows.length, 2)
  assert.equal(month.byDate.get('2026-11-03').total_amount, 6000)
  month = withoutDay(month, '2026-11-05')
  assert.deepEqual([...month.byDate.keys()], ['2026-11-03'])
  // A save into an unloaded month starts that month's index.
  const fresh = withSavedRow(undefined, { id: 'z', sale_date: '2026-12-01', total_amount: 1 })
  assert.equal(fresh.ym, '2026-12')
})

test('month arrows keep the day number, clamped to the month length', () => {
  assert.equal(shiftMonthKeepDay('2026-10-31', 1), '2026-11-30')
  assert.equal(shiftMonthKeepDay('2026-03-31', -1), '2026-02-28')
  assert.equal(shiftMonthKeepDay('2026-01-15', -1), '2025-12-15')
})
