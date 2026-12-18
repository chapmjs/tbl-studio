import { useEffect, useRef, useState } from 'react'
import { rpc } from '../lib/supabase'
import { plainStem } from './RichStem'

/** Team appeal write-ups for burning questions the team missed. */
export default function Appeals({ questions, data }) {
  const burned = questions.filter((qq) => data.burns.some((b) => b.question_id === qq.id))
  if (!burned.length) return null
  const allSent = burned.every((qq) => { const ap = data.appeals.find((a) => a.question_id === qq.id); return ap && ap.status !== 'draft' })
  return (
    <div className="card appeals">
      <h2>🔥 Appeals</h2>
      {!allSent && <p className="muted small">
        Once your team finishes, write 2–3 sentences for each burning question explaining why your answer should
        also count — cite the reading where you can. Anyone on the team can type; one person submits.
        Approved appeals give everyone on your team full credit for that question.
      </p>}
      {burned.map((qq) => <AppealBox key={qq.id} question={qq} appeal={data.appeals.find((a) => a.question_id === qq.id)} reload={data.reload} />)}
    </div>
  )
}

function AppealBox({ question, appeal, reload }) {
  const [body, setBody] = useState(appeal?.body || '')
  const [err, setErr] = useState(null)
  const focused = useRef(false)
  const status = appeal?.status || 'draft'
  useEffect(() => { if (!focused.current) setBody(appeal?.body || '') }, [appeal?.body])

  const save = async (submit) => {
    setErr(null)
    if (submit && !confirm('Submit this appeal? It can\'t be edited afterward.')) return
    try { await rpc('save_appeal', { p_question: question.id, p_body: body, p_submit: submit }); reload() } catch (x) { setErr(x.message) }
  }

  return (
    <div className="appeal">
      <div><b>Question {question.position}.</b> <span className="muted">{plainStem(question.stem).slice(0, 140)}{plainStem(question.stem).length > 140 ? '…' : ''}</span></div>
      {status === 'draft' ? (
        <>
          <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)}
            onFocus={() => { focused.current = true }} onBlur={() => { focused.current = false; if (body !== (appeal?.body || '')) save(false) }}
            placeholder="We believe … because …" />
          <div className="inline">
            <button onClick={() => save(false)}>Save draft</button>
            <button className="primary" onClick={() => save(true)}>Submit appeal</button>
            {appeal?.updated_by && <span className="muted small">last edited by {appeal.updated_by}</span>}
          </div>
        </>
      ) : (
        <div className={`appeal-done s-${status}`}>
          <p>{appeal.body}</p>
          <p className="small"><b>{status === 'submitted' ? 'Submitted — your instructor will review it after class.' : status === 'approved' ? 'Approved ✓ Full credit awarded.' : 'Not approved.'}</b>
            {appeal.instructor_note && <> Note: {appeal.instructor_note}</>}</p>
        </div>
      )}
      {err && <p className="error">{err}</p>}
    </div>
  )
}
