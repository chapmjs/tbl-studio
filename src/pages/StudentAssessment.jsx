import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase, q, rpc, attachModels } from '../lib/supabase'
import { useLive, useLoad, useTeamChannel } from '../lib/hooks'
import { useAuth } from '../lib/auth'
import { letter } from '../lib/format'
import IratForm from '../components/IratForm'
import TeamQuestion from '../components/TeamQuestion'
import Appeals from '../components/Appeals'
import Notepad from '../components/Notepad'
import PeerEval from '../components/PeerEval'
import { StudentHomework } from './Homework'

export default function StudentAssessment() {
  const { id } = useParams()
  const { email } = useAuth()
  const [base, err, reload] = useLoad(async () => {
    if (!email) return undefined
    const a = await q(supabase.from('assessments').select('*, courses(name)').eq('id', id).single())
    const questions = await attachModels(await q(supabase.from('questions').select('*').eq('assessment_id', id).order('position')))
    const me = (await q(supabase.from('enrollments').select('team_id, teams(id, name)').eq('course_id', a.course_id).eq('email', email)))[0]
    const submitted = a.kind === 'rat'
      ? (await q(supabase.from('irat_submissions').select('submitted_at').eq('assessment_id', id).eq('email', email))).length > 0
      : false
    const makeup = a.kind === 'rat' && !submitted
      ? (await q(supabase.from('irat_makeups').select('*').eq('assessment_id', id).eq('email', email)).catch(() => []))[0] || null
      : null
    const makeupOpen = Boolean(makeup && (!makeup.until || new Date(makeup.until) > new Date()))
    return { a, questions, team: me?.teams || null, submitted, makeup, makeupOpen }
  }, [id, email])
  useLive('assessment', [
    { table: 'assessments', filter: `id=eq.${id}` },
    { table: 'questions', filter: `assessment_id=eq.${id}` },
    { table: 'irat_makeups', filter: `assessment_id=eq.${id}` },
  ], reload)

  if (err) return <p className="error">{err}</p>
  if (!base) return <p className="muted">Loading…</p>
  const { a, questions, team, submitted, makeup, makeupOpen } = base

  let body
  if (a.kind === 'hw') body = a.status === 'draft' ? <p className="card muted">This homework isn't open yet.</p> : <StudentHomework a={a} />
  else if (makeupOpen && a.status !== 'irat') {
    body = (
      <>
        <div className="card warn">
          <b>Makeup iRAT.</b> Your instructor reopened this iRAT for you
          {makeup.until ? <> until <b>{new Date(makeup.until).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</b></> : ''}.
          Take it on your own, without notes from your team. Team results and answers stay hidden until you submit.
        </div>
        <IratForm assessment={a} questions={questions} email={email} onSubmitted={reload} />
      </>
    )
  } else if (a.status === 'closed' || a.scores_released) body = <Results a={a} questions={questions} team={team} email={email} />
  else if (a.kind === 'rat' && a.status === 'irat') {
    body = submitted
      ? <div className="card center-text"><h2>iRAT submitted ✓</h2><p className="muted">Wait for your instructor to start the team test. This page will update on its own.</p></div>
      : <IratForm assessment={a} questions={questions} email={email} onSubmitted={reload} />
  } else if ((a.kind === 'rat' && a.status === 'trat') || (a.kind === 'ae' && a.status === 'open')) {
    body = team ? <TeamRunner a={a} questions={questions} team={team} email={email} />
      : <p className="card">You haven't been placed on a team yet. Let your instructor know.</p>
  } else body = <p className="card muted">This activity isn't open right now.</p>

  return (
    <div>
      <div className="crumbs"><Link to={`/c/${a.course_id}`}>{a.courses?.name}</Link></div>
      <h1>{a.title} <span className="muted small">{makeupOpen && a.status !== 'irat' ? 'Makeup iRAT' : phase(a)}</span></h1>
      {body}
    </div>
  )
}

const phase = (a) => a.kind === 'hw' ? (a.status === 'closed' ? 'closed' : 'Homework') : a.status === 'closed' ? 'closed'
  : a.kind === 'rat' ? (a.status === 'irat' ? 'Individual (iRAT)' : a.status === 'trat' ? 'Team (tRAT)' : '')
  : 'Team exercise'

function useTeamData(a, questions, team, active = true) {
  const [data, , reload] = useLoad(async () => {
    const ids = questions.map((x) => x.id)
    const [members, picks, progress, attempts, burns, appeals, keys, openRows, modelRows, modelKeyRows] = await Promise.all([
      q(supabase.from('enrollments').select('email, name').eq('team_id', team.id).order('name')),
      q(supabase.from('team_picks').select('*').eq('team_id', team.id).in('question_id', ids)),
      q(supabase.from('team_progress').select('*').eq('team_id', team.id).in('question_id', ids)),
      q(supabase.from('team_attempts').select('*').eq('team_id', team.id).in('question_id', ids).order('id')),
      q(supabase.from('burns').select('*').eq('team_id', team.id).in('question_id', ids)),
      q(supabase.from('appeals').select('*').eq('team_id', team.id).in('question_id', ids)),
      q(supabase.from('answer_keys').select('*').in('question_id', ids)),
      questions.some((x) => x.kind === 'open')
        ? q(supabase.from('open_answers').select('*').eq('team_id', team.id).in('question_id', ids)).catch(() => [])
        : [],
      questions.some((x) => x.kind === 'model')
        ? q(supabase.from('team_models').select('*').eq('team_id', team.id).in('question_id', ids)).catch(() => [])
        : [],
      questions.some((x) => x.kind === 'model' && x.reveal === 'answer')
        ? q(supabase.from('model_keys').select('*').in('question_id', ids)).catch(() => [])
        : [],
    ])
    const spreadRows = a.kind === 'rat' ? await rpc('team_irat_spread', { p_assessment: a.id }).catch(() => []) : []
    const spread = {}
    for (const r of spreadRows || []) (spread[r.question_id] ||= { total: r.total, pts: {} }).pts[r.option_index] = r.points
    return {
      members, picks, attempts, burns, appeals, spread,
      openAnswers: Object.fromEntries(openRows.map((r) => [r.question_id, r])),
      teamModels: Object.fromEntries(modelRows.map((r) => [r.question_id, r])),
      modelKeys: Object.fromEntries(modelKeyRows.map((r) => [r.question_id, r])),
      progress: Object.fromEntries(progress.map((p) => [p.question_id, p])),
      keys: Object.fromEntries(keys.map((k) => [k.question_id, k.correct])),
    }
  }, [team.id, questions.map((x) => x.id + x.reveal).join()])
  const f = `team_id=eq.${team.id}`
  useLive(`team-${team.id}`, ['team_picks', 'team_progress', 'team_attempts', 'burns', 'appeals', 'open_answers', 'team_models'].map((table) => ({ table, filter: f })), reload, active)
  return data ? { ...data, reload } : null
}

function TeamRunner({ a, questions, team, email }) {
  const data = useTeamData(a, questions, team)
  const [present] = useTeamChannel(team.id, a.id, email)
  const [idx, setIdx] = useState(0)
  const [showAll, setShowAll] = useState(false)
  const [notes, setNotes] = useState(a.kind === 'ae')
  const [view, setView] = useState('questions')   // 'questions' | 'wrapup'
  const inOrder = a.kind === 'rat'   // tRAT: answer each question correctly before moving on
  const firstOpen = data ? questions.findIndex((x) => !data.progress[x.id]?.solved) : -1
  const unlockedUpTo = !inOrder ? questions.length - 1 : firstOpen === -1 ? questions.length - 1 : firstOpen

  const wrapShown = useRef(false)
  // Land on the team's current question when the page opens.
  const placed = useRef(false)
  useEffect(() => {
    if (data && !placed.current) { placed.current = true; if (inOrder && firstOpen > 0) setIdx(firstOpen) }
  }, [data, firstOpen, inOrder])

  // When the current question is solved (by anyone on the team), move on after a moment.
  const cur = questions[idx]
  const curSolved = Boolean(cur && data?.progress[cur.id]?.solved)
  const last = useRef({ id: cur?.id, solved: curSolved })
  useEffect(() => {
    const prev = last.current
    last.current = { id: cur?.id, solved: curSolved }
    // Only advance when THIS question just flipped from unsolved to solved — not when navigating back.
    if (inOrder && prev.id === cur?.id && !prev.solved && curSolved && idx < questions.length - 1) {
      const t = setTimeout(() => setIdx((i) => (i === idx ? i + 1 : i)), 1800)
      return () => clearTimeout(t)
    }
  }, [cur?.id, curSolved, idx, inOrder, questions.length])

  // tRAT only: when the whole team is done, move everyone to the wrap-up (score + appeals) automatically.
  // Application exercises stay on the exercise so the class can discuss it.
  const allSolved = Boolean(data) && questions.every((x) => data.progress[x.id]?.solved)
  const sawUnfinished = useRef(false)
  useEffect(() => {
    if (!data || a.kind !== 'rat') return
    if (!allSolved) { sawUnfinished.current = true; return }
    if (wrapShown.current) return
    wrapShown.current = true
    // Finished just now → pause so the team sees the last answer; already finished on arrival → go straight there.
    const t = setTimeout(() => { setView('wrapup'); window.scrollTo({ top: 0, behavior: 'smooth' }) }, sawUnfinished.current ? 2200 : 0)
    return () => clearTimeout(t)
  }, [data, allSolved, a.kind])

  if (!data) return <p className="muted">Loading team…</p>
  return <TeamRunnerBody {...{ a, questions, team, email, data, present, idx, setIdx, showAll, setShowAll, notes, setNotes, view, setView, inOrder, unlockedUpTo, curSolved }} />
}

function TeamRunnerBody({ a, questions, team, email, data, present, idx, setIdx, showAll, setShowAll, notes, setNotes, view, setView, inOrder, unlockedUpTo, curSolved }) {
  const doneCount = questions.filter((x) => data.progress[x.id]?.solved).length
  const allDone = doneCount === questions.length
  if (view === 'wrapup') return <WrapUp a={a} questions={questions} team={team} data={data} email={email} onBack={() => setView('questions')} />
  const shown = showAll && !inOrder ? questions : [questions[idx]].filter(Boolean)

  const peerOpen = a.peer_eval && a.peer_open
  return (
    <div>
      {peerOpen && (
        <div className="card peer-banner">
          <span><b>Peer evaluation is open.</b> When your instructor says so, rate your teammates for today's class.</span>
          <button className="primary" onClick={() => { setView('wrapup'); window.scrollTo({ top: 0 }) }}>Go to peer evaluation →</button>
        </div>
      )}
      <div className="team-bar card">
        <b>{team.name}</b>
        <span className="members">
          {data.members.map((m) => (
            <span key={m.email} className={`member ${present.includes(m.email) ? 'here' : ''}`} title={present.includes(m.email) ? 'here' : 'not on this page'}>
              {m.name}{m.email === email ? ' (you)' : ''}
            </span>
          ))}
        </span>
        <span className="spacer" />
        <span className="muted small">{doneCount}/{questions.length} done</span>
      </div>
      <div className="qnav">
        {questions.map((x, i) => {
          const p = data.progress[x.id]
          const missed = data.attempts.some((t) => t.question_id === x.id && t.correct === false)
          const locked = i > unlockedUpTo
          return (
            <button key={x.id} disabled={locked} title={locked ? 'Answer the earlier questions first' : ''}
              className={`qdot ${i === idx && !showAll ? 'cur' : ''} ${p?.solved ? (missed ? 'missed' : 'done') : p?.tried?.length ? 'missed' : ''}`}
              onClick={() => { setShowAll(false); setIdx(i) }}>{locked ? '🔒' : x.position}</button>
          )
        })}
        {!inOrder && <button className="link small" onClick={() => setShowAll(!showAll)}>{showAll ? 'One at a time' : 'Show all'}</button>}
        <label className="check small"><input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> Notepad</label>
      </div>
      {shown.map((x) => (
        <TeamQuestion key={x.id} question={x} assessment={a} team={team} data={data} me={email} present={present} showNotepad={notes} />
      ))}
      {!(showAll && !inOrder) && (
        <div className="inline">
          <button disabled={idx === 0} onClick={() => setIdx(idx - 1)}>← Previous</button>
          <button className={curSolved ? 'primary' : ''} disabled={idx >= questions.length - 1 || idx + 1 > unlockedUpTo}
            onClick={() => setIdx(idx + 1)}>Next →</button>
          {inOrder && !curSolved && <span className="muted small">Answer this question correctly to unlock the next one.</span>}
        </div>
      )}
      {allDone && a.kind === 'rat' && (
        <div className="card center-text">
          <button className="primary big" onClick={() => { setView('wrapup'); window.scrollTo({ top: 0 }) }}>
            {data.burns.length ? 'Continue to appeals →' : 'See your team\'s result →'}
          </button>
        </div>
      )}
    </div>
  )
}

/** After a tRAT (score + appeals) or when the instructor opens peer evaluation. */
function WrapUp({ a, questions, team, data, email, onBack }) {

  let pts = 0, max = 0
  for (const x of questions) {
    const n = x.options.length; max += n
    const wrong = data.attempts.filter((t) => t.question_id === x.id && t.correct === false).length
    if (data.progress[x.id]?.solved) pts += Math.max(n - wrong, 0)
  }
  const missed = questions.filter((x) => data.attempts.some((t) => t.question_id === x.id && t.correct === false))
  const hasAppeals = a.kind === 'rat' && data.burns.length > 0
  const finished = questions.every((x) => data.progress[x.id]?.solved)
  const peerOpen = a.peer_eval && a.peer_open
  const burnedQs = new Set(data.burns.map((b) => b.question_id))
  const appealsToWrite = hasAppeals && [...burnedQs].some((qid) => {
    const ap = data.appeals.find((x) => x.question_id === qid)
    return !ap || ap.status === 'draft'
  })
  const peer = (
    <>
      {peerOpen && <div className="step-label">{appealsToWrite ? 'Step 2 · ' : ''}Peer evaluation (just you)</div>}
      {peerOpen && <PeerEval assessment={a} members={data.members} email={email} />}
    </>
  )
  return (
    <div>
      <div className="card center-text wrap-head">
        <h2>{a.kind === 'rat' && finished ? `${team.name} finished! 🎉` : `${team.name} · ${a.title}`}</h2>
        {a.kind === 'rat' && finished && (
          <p><span className="big-score">{pts}</span><span className="muted"> / {max} points</span>
            {missed.length > 0 && <span className="muted small"> · missed on the first try: {missed.map((x) => x.position).join(', ')}</span>}</p>
        )}
        {a.kind === 'ae' && <p className="muted">Rate your teammates for today's class.</p>}
        <button className="link small" onClick={onBack}>← Back to the {a.kind === 'rat' ? 'questions' : 'exercise'}</button>
      </div>
      {appealsToWrite ? (
        <>
          <div className="step-label">Step 1 · Team appeals</div><Appeals questions={questions} data={data} />
          {peer}
        </>
      ) : (
        <>
          {peer}
          {hasAppeals && <><div className="step-label">Team appeals</div><Appeals questions={questions} data={data} /></>}
        </>
      )}
    </div>
  )
}

function Results({ a, questions, team, email }) {
  const [data, err] = useLoad(async () => {
    const [mine, grid, irat, keys, members, appeals] = await Promise.all([
      rpc('assessment_scores', { p_assessment: a.id }),
      team ? rpc('team_question_scores', { p_assessment: a.id }) : [],
      a.kind === 'rat' ? q(supabase.from('irat_responses').select('*').eq('assessment_id', a.id).eq('email', email)) : [],
      q(supabase.from('answer_keys').select('*').in('question_id', questions.map((x) => x.id))),
      team ? q(supabase.from('enrollments').select('email, name').eq('team_id', team.id).order('name')) : null,
      team && a.kind === 'rat'
        ? q(supabase.from('appeals').select('*').eq('team_id', team.id).in('question_id', questions.map((x) => x.id)).neq('status', 'draft'))
        : [],
    ])
    return {
      members, appeals,
      me: mine[0], grid: Object.fromEntries(grid.map((g) => [g.question_id, g])),
      irat: Object.fromEntries(irat.map((r) => [r.question_id, r.allocation])),
      keys: Object.fromEntries(keys.map((k) => [k.question_id, k.correct])),
    }
  }, [a.id, a.status, a.scores_released, a.peer_released, team?.id])
  const [openNote, setOpenNote] = useState(null)
  if (err) return <p className="card muted">{err}</p>
  if (!data) return <p className="muted">Loading results…</p>
  const { me } = data
  const qById = Object.fromEntries(questions.map((x) => [x.id, x]))
  const STATUS = { submitted: 'Under review', approved: 'Approved ✓ — full credit', denied: 'Not approved' }
  return (
    <div>
      <div className="score-cards">
        {a.kind === 'rat' && <div className="card stat"><div className="big">{me?.irat ?? 0}<span className="muted">/{me?.irat_max}</span></div>iRAT</div>}
        <div className="card stat"><div className="big">{me?.team_score ?? 0}<span className="muted">/{me?.team_max}</span></div>{a.kind === 'rat' ? 'tRAT' : 'Team'}</div>
      </div>
      <table className="tbl">
        <thead><tr><th>#</th><th>Answer</th>{a.kind === 'rat' && <th>Your iRAT</th>}<th>Team</th><th>Appeal</th><th /></tr></thead>
        <tbody>
          {questions.map((x) => {
            const k = data.keys[x.id], g = data.grid[x.id], al = data.irat[x.id]
            return (
              <tr key={x.id}>
                <td>{x.position}</td>
                <td>{x.kind === 'open' || x.kind === 'model' ? <span className="muted">{x.kind === 'model' ? 'model' : 'open'}</span> : k != null ? letter(k) : '—'}</td>
                {a.kind === 'rat' && <td>{al ? `${al[k] ?? 0}/${x.options.length}` : '—'}</td>}
                <td>{g ? `${g.points}/${g.max_points}` : '—'}</td>
                <td>{g?.appeal_status === 'approved' ? 'approved ✓' : g?.appeal_status === 'submitted' ? 'under review' : g?.appeal_status || ''}</td>
                <td>{team && <button className="link small" onClick={() => setOpenNote(openNote === x.id ? null : x.id)}>notes</button>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {openNote && team && <Notepad teamId={team.id} questionId={openNote} readOnly />}
      {team && data.members && <PeerEval assessment={a} members={data.members} email={email} />}
      {data.appeals.length > 0 && (
        <div className="card appeals">
          <h3>Your team's appeals</h3>
          {[...data.appeals].sort((x, y) => qById[x.question_id].position - qById[y.question_id].position).map((ap) => (
            <div key={ap.question_id} className={`appeal-done s-${ap.status}`}>
              <div className="inline">
                <b>Question {qById[ap.question_id].position}</b>
                <span className={`status s-appeal-${ap.status}`}>{STATUS[ap.status]}</span>
              </div>
              <p className="small muted" style={{ margin: '.2rem 0' }}>Your team wrote: “{ap.body}”</p>
              {ap.instructor_note && <p className="small" style={{ margin: '.2rem 0' }}><b>Instructor:</b> {ap.instructor_note}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
