import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { supabase, q, rpc, attachModels } from '../lib/supabase'
import { useLive, useLoad } from '../lib/hooks'
import { letter } from '../lib/format'
import RichStem from '../components/RichStem'
import { photoUrls } from '../lib/photos'
import { ModelResult } from '../components/TeamModel'
import { num, matchesKey, summarize } from '../lib/modeler'
import ModelerView from '../components/ModelerView'

/**
 * Full-screen debrief view for the classroom projector.
 * Step 1: question + which teams are done.
 * Step 2: which option each team chose (1st try by default; 2nd, 3rd… on request),
 *         shown as team names beside the options, to start a class discussion. No scores.
 * Step 3: the answer, with the team choices still showing.
 */
export default function Projector() {
  const { id } = useParams()
  const [d, err, reload] = useLoad(async () => {
    const a = await q(supabase.from('assessments').select('*').eq('id', id).single())
    const [questions, teams, grid] = await Promise.all([
      q(supabase.from('questions').select('*').eq('assessment_id', id).order('position')).then(attachModels),
      q(supabase.from('teams').select('*').eq('course_id', a.course_id).order('name')),
      rpc('team_question_scores', { p_assessment: id }),
    ])
    const ids = questions.map((x) => x.id)
    const [keys, progress, open, models, mkeys] = ids.length ? await Promise.all([
      q(supabase.from('answer_keys').select('*').in('question_id', ids)),
      q(supabase.from('team_progress').select('question_id, team_id, tried').in('question_id', ids)),
      questions.some((x) => x.kind === 'open')
        ? q(supabase.from('open_answers').select('*').in('question_id', ids)).catch(() => []) : [],
      questions.some((x) => x.kind === 'model')
        ? q(supabase.from('team_models').select('*').in('question_id', ids)).catch(() => []) : [],
      questions.some((x) => x.kind === 'model')
        ? q(supabase.from('model_keys').select('*').in('question_id', ids)).catch(() => []) : [],
    ]) : [[], [], [], [], []]
    const openBy = {}
    for (const r of open) (openBy[r.question_id] ||= {})[r.team_id] = r.body
    const modelBy = {}
    for (const r of models) (modelBy[r.question_id] ||= {})[r.team_id] = r
    const modelKey = Object.fromEntries(mkeys.map((k) => [k.question_id, k]))
    const tried = {}
    for (const p of progress) (tried[p.question_id] ||= {})[p.team_id] = p.tried || []
    return { a, questions, teams, grid, tried, openBy, modelBy, modelKey, keys: Object.fromEntries(keys.map((k) => [k.question_id, k.correct])) }
  }, [id])
  useLive('projector', [{ table: 'team_progress' }, { table: 'appeals' }, { table: 'open_answers' }, { table: 'team_models' }, { table: 'questions', filter: `assessment_id=eq.${id}` }], reload)
  const [idx, setIdx] = useState(0)
  const [missedOnly, setMissedOnly] = useState(false)
  const [pending, setPending] = useState(null) // { id, reveal } shown immediately while saving
  const [saveErr, setSaveErr] = useState(null)
  const [attemptFor, setAttemptFor] = useState({}) // question id → which try to show (1 = first choice)
  const [teamWork, setTeamWork] = useState(false)  // show every team's notepad + photos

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
  const triedBy = d.tried[question.id] || {}
  const maxTries = Math.max(1, ...Object.values(triedBy).map((t) => t.length))
  const attempt = Math.min(attemptFor[question.id] || 1, maxTries)
  const pickOf = (teamId) => triedBy[teamId]?.[attempt - 1]      // that team's choice on this try, or undefined
  const showChoices = stage !== 'hidden'
  const teamsOn = (i) => teams.filter((t) => pickOf(t.id) === i)
  const ord = (n) => ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][n - 1] || `${n}th`

  return (
    <div className="projector">
      <div className="proj-top">
        <span>{a.title}</span>
        <span>Question {question.position}{missedOnly && ` · missed by ${missCount(question.id)} team${missCount(question.id) === 1 ? '' : 's'}`}</span>
        <span>{done}/{teams.length} teams done</span>
      </div>
      {saveErr && <div className="proj-error">Couldn't save: {saveErr}</div>}
      <RichStem stem={question.stem} className="proj-stem" imgClass="proj-img"
        after={question.image_url && <img className="proj-img" src={question.image_url} alt="" />} />
      {teamWork ? <TeamWork question={question} teams={teams} /> : question.kind === 'model' ? (
        <ModelCompare key={question.id} question={question} teams={teams} rows={d.modelBy[question.id] || {}} k={d.modelKey[question.id]} stage={stage} />
      ) : question.kind === 'open' ? (
        <>
          {stage === 'answer' && question.model_answer && (
            <div className="proj-answer proj-model"><div>Model answer</div><RichStem stem={question.model_answer} className="proj-model-body" imgClass="proj-img" /></div>
          )}
          {stage === 'hidden'
            ? <div className="proj-teams">{teams.map((t) => {
                const has = d.openBy[question.id]?.[t.id] != null
                return <div key={t.id} className={`proj-team ${has ? 'done' : ''}`}><div className="tn">{t.name}</div><div className="tv">{has ? '✓' : ''}</div></div>
              })}</div>
            : <div className="proj-open-grid">{teams.map((t) => {
                const body = d.openBy[question.id]?.[t.id]
                return <div key={t.id} className={`proj-open ${body ? '' : 'empty'}`}><div className="tn">{t.name}</div><div className="ob">{body || 'No answer yet'}</div></div>
              })}</div>}
        </>
      ) : (<>
      <div className="proj-subhead">
        {stage === 'answer' && key != null && <span className="proj-answer">Answer: {letter(key)}</span>}
        {showChoices && !sim && maxTries > 1 && (
          <span className="proj-tries">
            Teams' choice on their
            {Array.from({ length: maxTries }, (_, k) => (
              <button key={k} className={attempt === k + 1 ? 'on' : ''}
                onClick={() => setAttemptFor({ ...attemptFor, [question.id]: k + 1 })}>{ord(k + 1)} try</button>
            ))}
          </span>
        )}
        {showChoices && (sim || maxTries === 1) && <span className="proj-tries">Teams' {sim ? 'locked-in' : 'first'} choices</span>}
      </div>
      <div className="proj-options">
        {question.options.map((o, i) => {
          const on = showChoices ? teamsOn(i) : []
          return (
            <div key={i} className={`proj-opt ${stage === 'answer' ? (i === key ? 'right' : 'dim') : ''} ${on.length ? 'chosen' : ''}`}>
              <b>{letter(i)}</b><span>{o}{stage === 'answer' && i === key && ' ✓'}</span>
              <span className="proj-chips">{on.map((t) => <span key={t.id} className="proj-chip">{t.name}</span>)}</span>
            </div>
          )
        })}
      </div>
      <div className="proj-teams">
        {teams.map((t) => {
          const path = triedBy[t.id] || []
          const c = cells.find((x) => x.team_id === t.id)
          let body = c?.solved ? '✓' : path.length ? '…' : ''
          let sub = null
          if (showChoices) {
            const pick = pickOf(t.id)
            body = pick != null ? letter(pick) : path.length && path.length < attempt ? '✓' : '—'
            if (path.length && path.length < attempt) sub = `got it on try ${path.length}`
            if (stage === 'answer' && path.length > 1) sub = path.map(letter).join(' → ')
          }
          return <div key={t.id} className={`proj-team ${c?.solved ? 'done' : ''}`}>
            <div className="tn">{t.name}</div><div className="tv">{body}</div>{sub && <div className="tt">{sub}</div>}</div>
        })}
      </div>
      </>)}
      <div className="proj-controls">
        <button onClick={() => setIdx(Math.max(0, idx - 1))} disabled={idx === 0}>←</button>
        <span>{Math.min(idx, order.length - 1) + 1} / {order.length}</span>
        <button onClick={() => setIdx(Math.min(order.length - 1, idx + 1))} disabled={idx >= order.length - 1}>→</button>
        <span className="sep" />
        <button className={stage === 'hidden' ? 'on' : ''} onClick={() => setReveal('hidden')}>Question</button>
        <button className={stage === 'scores' ? 'on' : ''} onClick={() => setReveal('scores')}>Show team answers</button>
        <button className={stage === 'answer' ? 'on' : ''} onClick={() => setReveal('answer')}>Reveal answer</button>
        <span className="sep" />
        <button className={teamWork ? 'on' : ''} onClick={() => setTeamWork(!teamWork)}>Team work</button>
        <span className="sep" />
        <label><input type="checkbox" checked={missedOnly} onChange={(e) => { setMissedOnly(e.target.checked); setIdx(0) }} /> Missed questions only</label>
      </div>
    </div>
  )
}

const keyResult = (k) => { try { return summarize(k.model) } catch { return { status: k.status, value: k.value, x: {}, binding: [] } } }

/** Team models side by side. Step 1: who has submitted; step 2: every team's result; step 3: plus the model answer. */
function ModelCompare({ question, teams, rows, k, stage }) {
  const [shown, setShown] = useState(null)   // 'key' or a team id: shown in the modeler below
  const results = Object.fromEntries(Object.entries(rows).map(([t, r]) => [t, r.result]))
  useEffect(() => { if (shown) document.querySelector('.proj-modeler')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [shown])
  const key = (r) => !r ? '' : r.status === 'optimal' ? num(r.value) : r.status
  const counts = {}
  for (const t of teams) { const k = key(results[t.id]); if (k) counts[k] = (counts[k] || 0) + 1 }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  const agree = top && top[1] > 1 ? top[0] : null
  return (
    <>
      {stage === 'answer' && (question.model_answer || k) && (
        <div className="proj-answer proj-model">
          <div>Answer</div>
          {k && <div className="proj-key"><ModelResult result={keyResult(k)} />
            <button className={shown === 'key' ? 'on' : ''} onClick={() => setShown(shown === 'key' ? null : 'key')}>{shown === 'key' ? 'Hide the key' : 'Show the key in the modeler'}</button></div>}
          {question.model_answer && <RichStem stem={question.model_answer} className="proj-model-body" imgClass="proj-img" />}
        </div>
      )}
      {stage === 'hidden'
        ? <div className="proj-teams">{teams.map((t) => (
            <div key={t.id} className={`proj-team ${results[t.id] ? 'done' : ''}`}><div className="tn">{t.name}</div><div className="tv">{results[t.id] ? '✓' : ''}</div></div>
          ))}</div>
        : <>
            {Object.keys(counts).length > 1 && <div className="proj-subhead"><span className="proj-tries">Teams found {Object.keys(counts).length} different answers</span></div>}
            <div className="proj-open-grid">{teams.map((t) => {
              const r = results[t.id]
              const hit = stage === 'answer' && k && r ? matchesKey(r, k) : null
              return <div key={t.id} className={`proj-open ${r ? 'clickable' : 'empty'} ${r && key(r) === agree ? 'same' : ''} ${shown === t.id ? 'sel' : ''}`}
                title={r ? 'Show this team\'s model in the modeler' : ''} onClick={() => r && setShown(shown === t.id ? null : t.id)}>
                <div className="tn">{t.name}{hit != null && <span className={hit ? 'proj-match' : 'proj-nomatch'}>{hit ? ' ✓ matches the key' : ' ✗ differs from the key'}</span>}</div>
                {r ? <ModelResult result={r} /> : <div className="ob">No model yet</div>}</div>
            })}</div>
            {stage !== 'answer' && Object.keys(rows).length > 0 && <p className="proj-hint">Click a team to show its model in the modeler.</p>}
          </>}
      {shown && (shown === 'key' ? k : rows[shown]) && (
        <div className="proj-modeler">
          <div className="proj-modeler-head">{shown === 'key' ? 'The key' : `${teams.find((t) => t.id === shown)?.name}'s model`}
            <button onClick={() => setShown(null)}>Close</button></div>
          <ModelerView ctx={`view-${question.id}`} model={shown === 'key' ? k.model : rows[shown].model} />
        </div>
      )}
    </>
  )
}

/** Every team's notepad and photos for one question; click a team to show it alone. */
function TeamWork({ question, teams }) {
  const [data, err, reload] = useLoad(async () => {
    const [notes, imgs] = await Promise.all([
      q(supabase.from('notes').select('team_id, plain').eq('question_id', question.id)),
      q(supabase.from('note_images').select('*').eq('question_id', question.id).order('created_at')).catch(() => []),
    ])
    const urls = await photoUrls(imgs.map((r) => r.path)).catch(() => ({}))
    return {
      text: Object.fromEntries(notes.map((n) => [n.team_id, n.plain])),
      photos: imgs.reduce((m, r) => { (m[r.team_id] ||= []).push(urls[r.path]); return m }, {}),
    }
  }, [question.id])
  useLive(`teamwork-${question.id}`, [{ table: 'notes', filter: `question_id=eq.${question.id}` },
    { table: 'note_images', filter: `question_id=eq.${question.id}` }], reload)
  const [one, setOne] = useState(null) // index into teams, or null for the grid
  if (err) return <p className="error">{err}</p>
  if (!data) return <p className="muted">Loading team work…</p>
  const has = (t) => (data.text[t.id] || '').trim() || (data.photos[t.id] || []).length
  const card = (t, big) => (
    <div key={t.id} className={`tw-card ${big ? 'big' : ''} ${has(t) ? '' : 'empty'}`} onClick={big ? undefined : () => setOne(teams.indexOf(t))}>
      <div className="tn">{t.name}</div>
      {(data.text[t.id] || '').trim() ? <div className="tw-text">{data.text[t.id]}</div> : <div className="tw-text muted">No notes</div>}
      {(data.photos[t.id] || []).length > 0 && (
        <div className="tw-photos">{data.photos[t.id].filter(Boolean).map((u, i) => <img key={i} src={u} alt="" />)}</div>
      )}
    </div>
  )
  if (one != null) {
    const t = teams[one]
    return (
      <div className="tw-spot">
        <div className="tw-nav">
          <button onClick={() => setOne(null)}>All teams</button>
          <button disabled={one === 0} onClick={() => setOne(one - 1)}>← {teams[one - 1]?.name || ''}</button>
          <button disabled={one === teams.length - 1} onClick={() => setOne(one + 1)}>{teams[one + 1]?.name || ''} →</button>
        </div>
        {card(t, true)}
      </div>
    )
  }
  return (
    <>
      <p className="tw-hint">Click a team to show its work on its own.</p>
      <div className="tw-grid">{teams.map((t) => card(t, false))}</div>
    </>
  )
}
