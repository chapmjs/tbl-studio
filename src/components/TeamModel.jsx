// A model problem in an application exercise: the team builds the model in the embedded modeler
// and one person submits it for the team. Locked once submitted; shown side by side on the projector.
import { useEffect, useRef, useState } from 'react'
import { rpc } from '../lib/supabase'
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

export default function TeamModel({ question, team, data }) {
  const sub = data.teamModels?.[question.id]
  const frame = useRef(null)
  const [err, setErr] = useState(null)
  const ctx = `ae-${question.id}-${team.id}`

  useEffect(() => {
    if (sub) return
    const onMsg = async (e) => {
      if (e.origin !== MODELER_ORIGIN || e.source !== frame.current?.contentWindow || e.data?.ctx !== ctx) return
      if (e.data.type !== 'opt-modeler:submit') return
      const reply = (message, correct = false) => frame.current?.contentWindow.postMessage({ type: 'opt-modeler:feedback', correct, message }, MODELER_ORIGIN)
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
  }, [sub, ctx, question.id, data])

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
        </div>
      ) : (
        <>
          <p className="small muted">Build the model together in the modeler. When your team agrees, one person clicks <b>Submit for team</b> (top right of the modeler).</p>
          <iframe ref={frame} title={`Modeler for question ${question.position}`}
            src={`${MODELER_URL}?embed=1&ctx=${encodeURIComponent(ctx)}&label=${encodeURIComponent('Submit for team')}`}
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
