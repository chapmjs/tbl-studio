import { useState } from 'react'
import { useAuth } from '../lib/auth'

/**
 * Email sign-in. Students type their school email, get an email with a one-time
 * code (and a link), and type the code here. The code works even when the email
 * is opened on a different device, e.g. a phone, which a link alone does not.
 */
export default function SignIn() {
  const { signInGoogle, sendCode, verifyCode } = useAuth()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState('email')
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)

  const send = async (e) => {
    e?.preventDefault(); setErr(null); setBusy(true)
    const { error } = await sendCode(email.trim().toLowerCase())
    setBusy(false)
    if (error) setErr(/rate|seconds/i.test(error.message) ? 'Please wait a minute before asking for another code.' : error.message)
    else setStep('code')
  }
  const verify = async (e) => {
    e.preventDefault(); setErr(null); setBusy(true)
    const { error } = await verifyCode(email.trim().toLowerCase(), code.trim())
    setBusy(false)
    if (error) setErr('That code didn\'t work. Check it, or send a new one.')
  }

  return (
    <div className="center">
      <div className="card narrow signin">
        <h1>TBL Studio</h1>
        {step === 'email' ? (
          <>
            <button className="primary big" onClick={() => signInGoogle().then(({ error }) => error && setErr(error.message))}>
              <GoogleLogo /> Continue with Google
            </button>
            <div className="or"><span>or get a code by email</span></div>
            <form onSubmit={send}>
              <input type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
              <button disabled={busy}>{busy ? 'Sending…' : 'Email me a code'}</button>
            </form>
          </>
        ) : (
          <form onSubmit={verify}>
            <p>We sent a code to <b>{email}</b>. Enter the newest code below.</p>
            <input inputMode="numeric" autoComplete="one-time-code" autoFocus required placeholder="123456"
              className="code-input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 10))} />
            <button className="primary big" disabled={busy || code.length < 6}>{busy ? 'Checking…' : 'Sign in'}</button>
            <div className="inline small">
              <button type="button" className="link" onClick={send} disabled={busy}>Send a new code</button>
              <button type="button" className="link" onClick={() => { setStep('email'); setCode(''); setErr(null) }}>Use a different email</button>
            </div>
            <p className="muted small">No email after a minute? Check your junk folder.</p>
          </form>
        )}
        {err && <p className="error">{err}</p>}
        <p className="muted small center-text" style={{ marginTop: '1.2rem' }}><a href="./privacy.html">Privacy policy</a></p>
      </div>
    </div>
  )
}

const GoogleLogo = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" style={{ marginRight: 10, verticalAlign: '-3px', background: '#fff', borderRadius: 3, padding: 1 }}>
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
    <path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-2.9-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z" />
    <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
  </svg>
)
