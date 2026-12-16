import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase, q, rpc } from '../lib/supabase'
import { useLive, useLoad } from '../lib/hooks'
import { letter } from '../lib/format'

/**
 * Full-screen debrief view for the classroom projector.
 * Step 1: question + which teams are done.  Step 2: every team's result
 * (points, or the locked letter in simultaneous mode).  Step 3: the answer,
 * with how teams first answered.
 */
export default function Projector() {
  const { id } = useParams()
  const [d, err, reload] = useLoad(async () => {
    const a = await q(supabase.from('assessments').select('*').eq('id', id).single())
    const [questions, teams, grid] = await Promise.all([
      q(supabase.from('questions').select('*').eq('assessment_id', id).order('position')),
      q(supabase.from('teams').select('*').eq('course_id', a.course_id).order('name')),
      rpc('team_question_scores', { p_assessment: id }),
    ])
    const keys = questions.length ? await q(supabase.from('answer_keys').select('*').in('question_id', questions.map((x) => x.id))) : []
    return { a, questions, teams, grid, keys: Object.fromEntries(keys.map((k) => [k.question_id, k.correct])) }
  }, [id])
  useLive('projector', [{ table: 'team_progress' }, { table: 'appeals' }, { table: 'questions', filter: `assessment_id=eq.${id}` }], reload)
  const [idx, setIdx] = useState(0)
  const [missedOnly, setMissedOnly] = useState(false)
  const [pending, setPending] = useState(null) // { id, reveal } shown immediately while saving
  const [saveErr, setSaveErr] = useState(null)

  if (err) return <div className="projector"><p className="error">{err}</p></div>
  if (!d) return <div className="projector muted">Loading…</div>
  const { a, questions, teams, grid } = d
  const sim = a.feedback === 'simultaneous'
  const cellsFor = (qid) => grid.filter((g) => g.question_id === qid)
  const missCount = (qid) => cellsFor(qid).filter((c) => c.solved && (sim ? c.first_choice !== c.correct : c.tries > 1)).length
  const order = missedOnly
    ? questions.filter((x) => missCount(x.id) > 0).sort((p, r) => missCount(r.id) - missCount(p.id))
    : questions
  const question = order[Math.min(idx, order.length - 1)]

  const setReveal = async (reveal) => {
    setSaveErr(null); setPending({ id: question.id, reveal })
    try {
      const rows = await q(supabase.from('questions').update({ reveal }).eq('id', question.id).select('id'))
      if (!rows?.length) throw new Error('The change was not saved (no permission to update this question).')
      await reload()
    } catch (x) { console.error('reveal failed', x); setSaveErr(x.message) } finally { setPending(null) }
  }

  if (!question) {
    return (
      <div className="projector">
        <h1>{a.title}</h1>
        <p className="muted">{missedOnly ? 'No team missed any question. 🎉' : 'No questions yet.'}</p>
        {missedOnly && <button onClick={() => setMissedOnly(false)}>Show all questions</button>}
      </div>
    )
  }

  const cells = cellsFor(question.id)
  const done = cells.filter((c) => c.solved).length
  const stage = pending?.id === question.id ? pending.reveal : question.reveal
  const key = d.keys[question.id]
  const firsts = question.options.map((_, i) => cells.filter((c) => c.first_choice === i).length)
  const maxFirst = Math.max(1, ...firsts)

  return (
    <div className="projector">
      <div className="proj-top">
        <span>{a.title}</span>
        <span>Question {question.position}{missedOnly && ` · missed by ${missCount(question.id)} team${missCount(question.id) === 1 ? '' : 's'}`}</span>
        <span>{done}/{teams.length} teams done</span>
      </div>
      {saveErr && <div className="proj-error">Couldn't save: {saveErr}</div>}
      <div className="proj-stem">{question.stem}</div>
      {stage === 'answer' && key != null && <div className="proj-answer">Answer: {letter(key)}</div>}
      <div className="proj-options">
        {question.options.map((o, i) => (
          <div key={i} className={`proj-opt ${stage === 'answer' ? (i === key ? 'right' : 'dim') : ''}`}>
            <b>{letter(i)}</b><span>{o}{stage === 'answer' && i === key && ' ✓'}</span>
            {stage === 'answer' && <span className="proj-bar"><span style={{ width: `${(100 * firsts[i]) / maxFirst}%` }} /><em>{firsts[i] || ''}</em></span>}
          </div>
        ))}
      </div>
      <div className="proj-teams">
        {teams.map((t) => {
          const c = cells.find((x) => x.team_id === t.id)
          let body = c?.solved ? '✓' : c?.tries ? '…' : ''
          let cls = c?.solved ? 'done' : ''
          if (stage !== 'hidden' && c?.solved) {
            body = sim ? letter(c.first_choice) : `${c.points}`
            if (stage === 'answer') cls += c.points === c.max_points ? ' full' : c.points > 0 ? ' part' : ' zero'
          }
          return <div key={t.id} className={`proj-team ${cls}`}><div className="tn">{t.name}</div><div className="tv">{body}</div>
            {stage !== 'hidden' && !sim && c?.solved && <div className="tt">{c.tries} tr{c.tries === 1 ? 'y' : 'ies'}</div>}</div>
        })}
      </div>
      <div className="proj-controls">
        <button onClick={() => setIdx(Math.max(0, idx - 1))} disabled={idx === 0}>←</button>
        <span>{Math.min(idx, order.length - 1) + 1} / {order.length}</span>
        <button onClick={() => setIdx(Math.min(order.length - 1, idx + 1))} disabled={idx >= order.length - 1}>→</button>
        <span className="sep" />
        <button className={stage === 'hidden' ? 'on' : ''} onClick={() => setReveal('hidden')}>Question</button>
        <button className={stage === 'scores' ? 'on' : ''} onClick={() => setReveal('scores')}>{sim ? 'Show team choices' : 'Show team scores'}</button>
        <button className={stage === 'answer' ? 'on' : ''} onClick={() => setReveal('answer')}>Reveal answer</button>
        <span className="sep" />
        <label><input type="checkbox" checked={missedOnly} onChange={(e) => { setMissedOnly(e.target.checked); setIdx(0) }} /> Missed questions only</label>
      </div>
    </div>
  )
}
