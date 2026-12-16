import { createContext, useContext, useEffect, useState } from 'react'
import { supabase, rpc } from './supabase'

const AuthCtx = createContext(null)
export const useAuth = () => useContext(AuthCtx)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined) // undefined = loading
  const [profile, setProfile] = useState(null)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    if (!session) { setProfile(null); return }
    const meta = session.user.user_metadata || {}
    const name = meta.full_name || meta.name || null
    rpc('hello', { p_name: name })
      .then((p) => setProfile({ ...p, name: name || p.email }))
      .catch((e) => setProfile({ email: session.user.email, name, error: e.message }))
  }, [session])

  const signInGoogle = () =>
    supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin + window.location.pathname, queryParams: { prompt: 'select_account' } },
    })
  const sendCode = (email) =>
    supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin + window.location.pathname } })
  const verifyCode = (email, token) => supabase.auth.verifyOtp({ email, token, type: 'email' })
  const signOut = () => supabase.auth.signOut()

  return (
    <AuthCtx.Provider value={{ session, profile, email: profile?.email, signInGoogle, sendCode, verifyCode, signOut }}>
      {children}
    </AuthCtx.Provider>
  )
}
