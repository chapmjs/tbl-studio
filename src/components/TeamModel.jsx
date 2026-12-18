// A model problem in an application exercise: the team builds the model in the embedded modeler
// and one person submits it for the team. Locked once submitted; shown side by side on the projector.
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase, q, rpc } from '../lib/supabase'
import { useLive } from '../lib/hooks'
import Notepad from './Notepad'
import { MODELER_URL, MODELER_ORIGIN, summarize, num, openInModeler, STATUS_WORD, matchesKey } from '../lib/modeler'
import RichStem from './RichStem'

/** The result of one model: objective, plan and binding constraints. */
export function ModelResult({ result, compact }) {
  if (!result) return null
  if (result.status !== 'optimal') return <div className="mr-status bad">{STATUS_WORD[result.status] || result.status}</div>
  return (
    <div className={`model-result ${compact ? 'compact' : ''}`}>
      <div className="mr-value">{num(result.value)}</div>
      <div className="mr-plan">{Object.entries(result.x || {}).map(([k, v]) => <span key={k}><b>{k}</b> = {num(v)}</span>)}</div>
      <div className="mr-bind">Binding: {(result.binding || []).length ? result.binding.join(', ') : 'none'}</div>
    </div>
  )
}

export default function TeamModel({ question, team, data, me, present = [], showNotepad }) {
  const sub = data.teamModels?.[question.id]
  const frame = useRef(null)
  const [err, setErr] = useState(null)
  const [ready, setReady] = useState(false)
  const ctx = `ae-${question.id}-${team.id}`

  // The team's live draft and who is driving (follow the driver).
  const [draft, setDraft] = useState(null)
  const loadDraft = useCallback(async () => {
    try {
      const rows = await q(supabase.from('team_drafts').select('*').eq('question_id', question.id).eq('team_id', team.id))
      setDraft(rows[0] || null)
    } catch { /* table missing until migration 014 is run */ }
  }, [question.id, team.id])
  useEffect(() => { loadDraft() }, [loadDraft])
  useLive(`draft-${question.id}-${team.id}`, [{ table: 'team_drafts', filter: `team_id=eq.${team.id}` }], loadDraft, !sub)
  const driver = draft?.driver || null
  const amDriver = driver === me
  const amDriverRef = useRef(amDriver)
  useEffect(() => { amDriverRef.current = amDriver }, [amDriver])
  const following = !!driver && !amDriver
  const nameOf = (e) => data.members.find((m) => m.email === e)?.name || e
  const driverAway = following && present.length > 0 && !present.includes(driver)

  const post = useCallback((msg) => frame.current?.contentWindow?.postMessage(msg, MODELER_ORIGIN), [])
  // Tell the frame whether it is following someone, and show the driver's latest draft.
  useEffect(() => {
    if (!ready) return
    post({ type: 'opt-modeler:mode', readOnly: following, banner: following ? `Following ${nameOf(driver)}. Their changes appear here as they type.` : '' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, following, driver, post])
  const shownAt = useRef(null)
  useEffect(() => {
    if (!ready || !draft?.model || amDriver && shownAt.current) return
    if (shownAt.current === draft.updated_at) return
    shownAt.current = draft.updated_at
    post({ type: 'opt-modeler:follow', model: draft.model, alg: draft.alg, mode: draft.mode })
  }, [ready, draft, amDriver, post])

  // Saving the driver's changes: one request at a time, always the latest.
  const pending = useRef(null), busy = useRef(false)
  const pump = useCallback(function next() {
    if (busy.current || !pending.current) return
    const m = pending.current; pending.current = null; busy.current = true
    rpc('save_team_draft', { p_question: question.id, p_model: m.model, p_alg: m.alg, p_mode: m.mode })
      .then(() => { setErr(null); if (!amDriverRef.current) loadDraft() })   // just became the driver
      .catch((x) => { setErr(x.message); loadDraft() })
      .finally(() => { busy.current = false; next() })
  }, [question.id, loadDraft])

  useEffect(() => {
    if (sub) return
    const onMsg = async (e) => {
      if (e.origin !== MODELER_ORIGIN || e.source !== frame.current?.contentWindow || e.data?.ctx !== ctx) return
      if (e.data.type === 'opt-modeler:ready') { setReady(true); return }
      if (e.data.type === 'opt-modeler:change') { if (!following) { pending.current = e.data; pump() } return }
      if (e.data.type !== 'opt-modeler:submit') return
      const reply = (message, correct = false) => post({ type: 'opt-modeler:feedback', correct, message })
      try {
        const model = e.data.model
        const result = summarize(model)
        if (result.status === 'empty') { reply('Build the model first.'); return }
        if (!confirm(`Submit this model for your team?\n\nResult: ${result.status === 'optimal' ? num(result.value) : result.status}\n\nNobody on your team can change it afterward.`)) { reply('Not submitted.'); return }
        await rpc('submit_team_model', { p_question: question.id, p_model: model, p_result: result })
        setErr(null); data.reload()
      } catch (x) { setErr(x.message); reply(x.message) }
    }
    addEventListener('message', onMsg)
    return () => removeEventListener('message', onMsg)
  }, [sub, ctx, question.id, data, following, pump, post])

  const takeOver = async () => {
    try { await rpc('take_team_drive', { p_question: question.id }); shownAt.current = null; await loadDraft() } catch (x) { setErr(x.message) }
  }

  const k = question.reveal === 'answer' ? data.modelKeys?.[question.id] : null
  const revealed = question.reveal === 'answer' && (question.model_answer || k)
  const keyRes = k ? (() => { try { return summarize(k.model) } catch { return null } })() : null
  const by = sub && (data.members.find((m) => m.email === sub.submitted_by)?.name || sub.submitted_by)
  return (
    <div className="card question team">
      <div className="qhead">
        <span className="qnum">{question.position}</span>
        <span className="pts">{sub ? 'Submitted ✓' : 'Team model · not scored'}</span>
      </div>
      <RichStem stem={question.stem} after={question.image_url && <img className="q-img" src={question.image_url} alt="" />} />
      {sub ? (
        <div className="open-done">
          <div className="small muted">Your team's model (submitted by {by}):</div>
          <ModelResult result={sub.result} />
          <button className="link small" onClick={() => openInModeler(sub.model, `Team ${team.name} model`)}>Open your model in the modeler ↗</button>
          {showNotepad && <Notepad teamId={team.id} questionId={question.id} />}
        </div>
      ) : (
        <>
          {showNotepad && <Notepad teamId={team.id} questionId={question.id} />}
          <div className={`driver-bar ${amDriver ? 'me' : following ? 'other' : ''}`}>
            {amDriver ? <span><b>You're driving.</b> Your teammates see your model update as you type. When your team agrees, click <b>Submit for team</b> in the modeler.</span>
              : following ? <><span><b>{nameOf(driver)}</b> is driving{driverAway ? ' (not on this page right now)' : ''}. Your modeler follows theirs.</span>
                  <button onClick={takeOver}>Take over</button></>
              : <span>Nobody is driving yet. Whoever starts editing the model drives; teammates follow along.</span>}
          </div>
          <iframe ref={frame} title={`Modeler for question ${question.position}`}
            src={`${MODELER_URL}?embed=1&live=1&ctx=${encodeURIComponent(ctx)}&label=${encodeURIComponent('Submit for team')}`}
            style={{ width: '100%', height: '1100px', border: '1px solid var(--line)', borderRadius: 8, background: '#fff' }} />
        </>
      )}
      {revealed && <div className="flash-msg right model-reveal"><div>Answer</div>
        {keyRes && <>
          <ModelResult result={keyRes} />
          {sub && <div className="small">{matchesKey(sub.result, k) ? 'Your team\'s model matches the key ✓' : 'Your team\'s model differs from the key'}</div>}
          <button className="link small" onClick={() => openInModeler(k.model, `Key for question ${question.position}`)}>Open the key in the modeler ↗</button>
        </>}
        {question.model_answer && <RichStem stem={question.model_answer} className="stem" />}</div>}
      {err && <p className="error">{err}</p>}
    </div>
  )
}
