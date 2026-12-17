import { useState } from 'react'
import { supabase, q, rpc } from '../lib/supabase'
import { useLoad } from '../lib/hooks'

const ITEMS = [
  ['prepared', 'Came prepared'],
  ['contributed', 'Contributed to our team\'s work'],
]
const LABELS = { 1: 'Not at all', 3: 'Somewhat', 5: 'Very much' }

/** Quick peer evaluation shown when a team finishes an activity. */
export default function PeerEval({ assessment, members, email }) {
  const mates = members.filter((m) => m.email !== email)
  const [state, err, reload] = useLoad(async () => {
    const [open, mine] = await Promise.all([
      rpc('peer_eval_open', { p_assessment: assessment.id }),
      q(supabase.from('peer_reviews').select('reviewee').eq('assessment_id', assessment.id).eq('reviewer', email)),
    ])
    return { open, done: mine.length > 0 }
  }, [assessment.id, assessment.status])
  const [form, setForm] = useState({})
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  if (!assessment.peer_eval) return null
  if (err) return <div className="card"><h2>Peer evaluation</h2><p className="error">Couldn't load the peer evaluation: {err}</p></div>
  if (!state) return null
  if (mates.length === 0) return (
    <div className="card"><h2>Peer evaluation</h2><p className="muted">You're the only one on your team, so there's no one to rate.</p></div>
  )
  if (state.done) return <div className="card center-text"><b>Peer evaluation submitted ✓</b> <span className="muted small">Thanks — your ratings are private to your instructor.</span></div>
  if (!state.open) return null

  const set = (who, k, v) => setForm({ ...form, [who]: { ...form[who], [k]: v } })
  const complete = mates.every((m) => ITEMS.every(([k]) => form[m.email]?.[k]))

  const submit = async () => {
    setBusy(true); setMsg(null)
    try {
      await rpc('submit_peer_eval', {
        p_assessment: assessment.id,
        p_reviews: mates.map((m) => ({ reviewee: m.email, ...form[m.email] })),
      })
      reload()
    } catch (x) { setMsg(x.message) } finally { setBusy(false) }
  }

  return (
    <div className="card peer">
      <h2>Peer evaluation</h2>
      <p className="muted small">Rate each teammate on today's work. Your ratings and private comments go only to your
        instructor. Comments "for your teammate" may be shared with them later without your name.</p>
      {mates.map((m) => (
        <div key={m.email} className="peer-person">
          <h3>{m.name}</h3>
          {ITEMS.map(([k, label]) => (
            <div key={k} className="peer-item">
              <span className="peer-label">{label}</span>
              <span className="scale">
                {[1, 2, 3, 4, 5].map((v) => (
                  <button key={v} type="button" className={form[m.email]?.[k] === v ? 'on' : ''} title={LABELS[v] || ''}
                    onClick={() => set(m.email, k, v)}>{v}</button>
                ))}
              </span>
            </div>
          ))}
          <div className="scale-legend muted small"><span>1 = not at all</span><span>5 = very much</span></div>
          <textarea rows={2} placeholder={`Optional: a comment for ${m.name.split(' ')[0]} (shared anonymously)`}
            value={form[m.email]?.comment_peer || ''} onChange={(e) => set(m.email, 'comment_peer', e.target.value)} />
          <textarea rows={2} placeholder="Optional: private note for your instructor only"
            value={form[m.email]?.comment_instructor || ''} onChange={(e) => set(m.email, 'comment_instructor', e.target.value)} />
        </div>
      ))}
      <div className="inline">
        <button className="primary" disabled={!complete || busy} onClick={submit}>Submit peer evaluation</button>
        {!complete && <span className="muted small">Rate every teammate on both items to submit.</span>}
        {msg && <span className="error">{msg}</span>}
      </div>
    </div>
  )
}

/** A student's own released feedback for one activity. */
export function MyPeerFeedback({ assessment }) {
  const [fb] = useLoad(() => (assessment.peer_released ? rpc('my_peer_feedback', { p_assessment: assessment.id }) : null),
    [assessment.id, assessment.peer_released])
  const row = fb?.[0]
  if (!row || !row.n) return null
  return (
    <div className="card">
      <h3>Feedback from your teammates</h3>
      <p>Came prepared: <b>{row.prepared}</b> / 5 · Contributed: <b>{row.contributed}</b> / 5 <span className="muted small">({row.n} ratings)</span></p>
      {row.comments.length > 0 && <ul>{row.comments.map((c, i) => <li key={i}>“{c}”</li>)}</ul>}
    </div>
  )
}
