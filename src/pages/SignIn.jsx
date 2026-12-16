import { useState } from 'react'
import { useAuth } from '../lib/auth'

export default function SignIn() {
  const { signInMicrosoft, signInEmail } = useAuth()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [err, setErr] = useState(null)
  const emailEnabled = import.meta.env.VITE_ENABLE_EMAIL_LINK !== 'false'

  return (
    <div className="center">
      <div className="card narrow signin">
        <h1>TBL Studio</h1>
        <p className="muted">Readiness assurance, team activities and peer evaluation.</p>
        <button className="primary big" onClick={() => signInMicrosoft().catch((e) => setErr(e.message))}>
          <MsLogo /> Sign in with your university Microsoft account
        </button>
        {emailEnabled && (
          <>
            <div className="or"><span>or</span></div>
            {sent ? (
              <p>Check <b>{email}</b> for a sign-in link.</p>
            ) : (
              <form onSubmit={async (e) => {
                e.preventDefault(); setErr(null)
                const { error } = await signInEmail(email.trim().toLowerCase())
                if (error) setErr(error.message); else setSent(true)
              }}>
                <input type="email" required placeholder="you@byui.edu" value={email} onChange={(e) => setEmail(e.target.value)} />
                <button type="submit">Email me a sign-in link</button>
              </form>
            )}
          </>
        )}
        {err && <p className="error">{err}</p>}
      </div>
    </div>
  )
}

const MsLogo = () => (
  <svg width="16" height="16" viewBox="0 0 21 21" aria-hidden="true" style={{ marginRight: 8, verticalAlign: '-2px' }}>
    <rect x="1" y="1" width="9" height="9" fill="#f25022" /><rect x="11" y="1" width="9" height="9" fill="#7fba00" />
    <rect x="1" y="11" width="9" height="9" fill="#00a4ef" /><rect x="11" y="11" width="9" height="9" fill="#ffb900" />
  </svg>
)
