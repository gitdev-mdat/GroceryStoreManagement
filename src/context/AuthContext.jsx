import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { supabase, getCurrentUser, signIn as supabaseSignIn, signOut as supabaseSignOut } from '../lib/supabase'
import { clearQueryCache } from '../lib/queryCache'

const AuthContext = createContext(null)

// The signed-in profile is remembered on this device so the app can open on the
// last screen immediately, while the profile is re-checked in the background.
// Data access is still enforced by Supabase (session token + RLS); an inactive
// or deleted account is signed out as soon as the background check answers.
const PROFILE_CACHE_KEY = 'hk-profile-v1'

function readCachedProfile(userId) {
  try {
    const cached = JSON.parse(localStorage.getItem(PROFILE_CACHE_KEY) || 'null')
    return cached && cached.id === userId && cached.is_active !== false ? cached : null
  } catch {
    return null
  }
}

function writeCachedProfile(profile) {
  try {
    if (profile) localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify(profile))
    else localStorage.removeItem(PROFILE_CACHE_KEY)
  } catch { /* storage unavailable: just skip the shortcut */ }
}

// A failed profile read caused by the network must not sign the user out (and
// lose what they were typing); only a definite answer from the server should.
function isDefinitiveDenial(result) {
  if (!result) return true // no session or no profile row
  const message = String(result.error?.message || '')
  if (/vô hiệu hóa/i.test(message)) return true
  if (result.error?.code === 'PGRST116') return true // profile row missing
  return false
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)         // { id, email, full_name, role, is_active }
  const [loading, setLoading] = useState(true)  // true while we restore session
  const userRef = useRef(null)

  const applyUser = useCallback((next) => {
    // Same profile → keep the same object, so screens that depend on `user`
    // (e.g. Tài khoản re-reading the profile on change) do not loop or re-render.
    if (next && userRef.current && JSON.stringify(next) === JSON.stringify(userRef.current)) return
    userRef.current = next
    setUser(next)
    writeCachedProfile(next)
    if (!next) clearQueryCache()
  }, [])

  const doSignIn = useCallback(async (email, password) => {
    const result = await supabaseSignIn(email, password)
    if (result.error) return result
    // supabaseSignIn already calls getCurrentUser() which checks is_active
    applyUser(result.data.user)
    return result
  }, [applyUser])

  const doSignOut = useCallback(async () => {
    await supabaseSignOut()
    applyUser(null)
  }, [applyUser])

  const refreshProfile = useCallback(async () => {
    const result = await getCurrentUser()
    if (result && !result.error) applyUser(result)
    else if (isDefinitiveDenial(result)) applyUser(null)
    return result
  }, [applyUser])

  // ── Session restoration on mount ──────────────────────────────────────
  useEffect(() => {
    let cancelled = false

    async function init() {
      const { data } = await supabase.auth.getSession() // local read unless the token must be refreshed
      if (cancelled) return
      const sessionUser = data?.session?.user
      const cached = sessionUser ? readCachedProfile(sessionUser.id) : null
      if (cached) {
        // Open the app now; verify the profile in parallel with the first screen's data.
        userRef.current = cached
        setUser(cached)
        setLoading(false)
        const result = await getCurrentUser()
        if (cancelled) return
        if (result && !result.error) applyUser(result)
        else if (isDefinitiveDenial(result)) { await supabaseSignOut(); applyUser(null) }
        return
      }
      const result = sessionUser ? await getCurrentUser() : null
      if (cancelled) return
      applyUser(result && !result.error ? result : null)
      setLoading(false)
    }

    init()
    return () => { cancelled = true }
  }, [applyUser])

  // ── Auth events ────────────────────────────────────────────────────────
  // supabase-js fires SIGNED_IN again each time the tab becomes visible and
  // TOKEN_REFRESHED every hour; neither changes who is signed in, so the
  // profile is only re-read when the account actually changes.
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') { applyUser(null); return }
      if (event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') return
      const sameUser = session?.user?.id && session.user.id === userRef.current?.id
      if (event === 'SIGNED_IN' && sameUser) return
      // Never await Supabase calls inside this callback (supabase-js lock).
      setTimeout(() => { refreshProfile() }, 0)
    })

    return () => subscription.unsubscribe()
  }, [applyUser, refreshProfile])

  const value = useMemo(
    () => ({ user, loading, signIn: doSignIn, signOut: doSignOut, refreshProfile }),
    [user, loading, doSignIn, doSignOut, refreshProfile],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth() must be used inside <AuthProvider>.')
  }
  return ctx
}
