import { useState } from 'react'
import { useAuth } from '../lib/auth'

/**
 * Email sign-in. Students type their school email, get an email with a one-time
 * code (and a link), and type the code here. The code works even when the email
 * is opened on a different device, e.g. a phone, which a link alone does not.
 */
export default function SignIn() {
  const { sendCode, verifyCode } = useAuth()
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
          <form onSubmit={send}>
            <p className="muted">Sign in with your school email. We'll email you a sign-in code.</p>
            <input type="email" required autoFocus placeholder="you@byui.edu" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="primary big" disabled={busy}>{busy ? 'Sending…' : 'Email me a code'}</button>
          </form>
        ) : (
          <form onSubmit={verify}>
            <p>We sent a code to <b>{email}</b>. Enter it below, or click the link in the email on this device.</p>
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
      </div>
    </div>
  )
}
