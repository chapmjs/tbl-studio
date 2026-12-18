import { useRef, useState } from 'react'
import { rpc } from '../lib/supabase'
import { letter } from '../lib/format'
import Notepad from './Notepad'
import RichStem from './RichStem'
import TeamPhotos from './TeamPhotos'
import TeamModel from './TeamModel'


/**
 * One team question (tRAT or application exercise).
 * Everyone picks an option; when every teammate on the page has picked, the last
 * person to pick confirms the team's answer. Immediate mode reveals right/wrong
 * at once and lets the team retry for one fewer point; simultaneous mode locks
 * the answer until the instructor reveals it.
 */
export default function TeamQuestion(props) {
  if ((props.question.kind || 'mc') === 'open') return <OpenQuestion {...props} />
  if (props.question.kind === 'model') return <TeamModel {...props} />
  return <ChoiceQuestion {...props} />
}

/** Open-response question: the team drafts in a shared box and one person submits it. */
function OpenQuestion({ question, assessment, team, data }) {
  const answer = data.openAnswers?.[question.id]
  const api = useRef(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    const body = api.current?.getText() || ''
    if (!body.trim()) { setErr('Write your team\'s answer in the box first.'); return }
    if (!confirm('Submit this as your team\'s answer? Nobody on your team can change it afterward.')) return
    setBusy(true); setErr(null)
    try { await api.current?.save(); await rpc('submit_open_answer', { p_question: question.id, p_body: body }); data.reload() }
    catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  const revealed = question.reveal === 'answer' && question.model_answer
  return (
    <div className="card question team">
      <div className="qhead">
        <span className="qnum">{question.position}</span>
        <span className="pts">{answer ? 'Submitted ✓' : 'Open response · not scored'}</span>
      </div>
      <RichStem stem={question.stem} after={question.image_url && <img className="q-img" src={question.image_url} alt="" />} />
      {answer ? (
        <div className="open-done">
          <div className="small muted">Your team's answer (submitted by {data.members.find((m) => m.email === answer.submitted_by)?.name || answer.submitted_by}):</div>
          <div className="open-body">{answer.body}</div>
          <TeamPhotos teamId={team.id} questionId={question.id} readOnly />
        </div>
      ) : (
        <>
          <Notepad teamId={team.id} questionId={question.id} label="Your team's answer — everyone can type here" rows={8}
            placeholder="Work it out together. Show your reasoning; when you agree, one person submits." onReady={(x) => { api.current = x }} />
          <div className="inline"><button className="primary" disabled={busy} onClick={submit}>Submit team answer</button></div>
        </>
      )}
      {revealed && <div className="flash-msg right model-reveal"><div>Model answer</div><RichStem stem={question.model_answer} className="stem" /></div>}
      {err && <p className="error">{err}</p>}
    </div>
  )
}

function ChoiceQuestion({ question, assessment, team, data, me, present, showNotepad }) {
  const { members, picks, progress, attempts, burns, keys, spread } = data
  const sp = spread?.[question.id]
  const n = question.options.length
  const prog = progress[question.id] || { tried: [], solved: false }
  const tried = prog.tried || []
  const round = tried.length
  const myAttempts = attempts.filter((a) => a.question_id === question.id)
  const wrong = new Set(myAttempts.filter((a) => a.correct === false).map((a) => a.choice))
  const right = myAttempts.find((a) => a.correct === true)?.choice
  const simultaneous = assessment.feedback === 'simultaneous'
  const revealedKey = keys[question.id]
  const done = prog.solved
  const current = picks.filter((p) => p.question_id === question.id && p.round === round)
  const myPick = current.find((p) => p.email === me)?.choice
  const nameOf = Object.fromEntries(members.map((m) => [m.email, m.name]))
  const here = members.filter((m) => present.includes(m.email))
  const waiting = here.filter((m) => !current.some((p) => p.email === m.email))
  const allPicked = here.length > 0 && waiting.length === 0
  const last = [...current].sort((a, b) => new Date(b.picked_at) - new Date(a.picked_at))[0]
  const canConfirm = !done && allPicked && myPick != null && last && (last.email === me || !present.includes(last.email))
  const unanimous = new Set(current.filter((p) => present.includes(p.email)).map((p) => p.choice)).size === 1
  const myBurn = burns.some((b) => b.question_id === question.id && b.email === me)
  const burnCount = burns.filter((b) => b.question_id === question.id).length
  const canBurn = assessment.kind === 'rat' && wrong.size > 0

  const [err, setErr] = useState(null)
  const [flash, setFlash] = useState(null)
  const [busy, setBusy] = useState(false)

  const pick = async (i) => {
    setErr(null)
    try { await rpc('set_pick', { p_question: question.id, p_choice: i }); data.reload() } catch (x) { setErr(x.message) }
  }
  const confirmAnswer = async () => {
    setBusy(true); setErr(null)
    try {
      const r = await rpc('confirm_team_choice', { p_question: question.id, p_choice: myPick })
      setFlash(r.correct === true ? 'right' : r.correct === false ? 'wrong' : 'locked')
      setTimeout(() => setFlash(null), 2500)
      data.reload()
    } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  const toggleBurn = async () => {
    try { await rpc('set_burn', { p_question: question.id, p_on: !myBurn }); data.reload() } catch (x) { setErr(x.message) }
  }

  const earned = simultaneous
    ? (revealedKey != null && done ? (tried[0] === revealedKey ? n : 0) : null)
    : done ? n - wrong.size : null

  return (
    <div className={`card question team ${flash ? 'flash-' + flash : ''}`}>
      <div className="qhead">
        <span className="qnum">{question.position}</span>
        {!simultaneous && !done && <span className="pts">{n - wrong.size} points available</span>}
        {earned != null && <span className="pts ok">Earned {earned} / {n}</span>}
        {simultaneous && done && revealedKey == null && <span className="pts">Locked in — waiting for reveal</span>}
      </div>
      <RichStem stem={question.stem} after={question.image_url && <img className="q-img" src={question.image_url} alt="" />} />
      <div className="options">
        {question.options.map((o, i) => {
          const isWrong = wrong.has(i) || (simultaneous && revealedKey != null && tried[0] === i && i !== revealedKey)
          const isRight = right === i || (revealedKey === i)
          const locked = simultaneous && tried[0] === i
          const cls = ['opt', isWrong && 'wrong', isRight && 'right', locked && revealedKey == null && 'locked',
            myPick === i && !done && 'mine'].filter(Boolean).join(' ')
          return (
            <button key={i} className={cls} disabled={done || isWrong} onClick={() => pick(i)}>
              <b>{letter(i)}.</b> <span className="opt-body">{o}</span>
              {sp?.total > 0 && (() => {
                const pct = Math.round((100 * (sp.pts[i] || 0)) / sp.total)
                return (
                  <span className="irat-pct" title="Share of your team's iRAT points on this option">
                    <span className="minibar"><span style={{ width: `${pct}%` }} /></span>{pct}%
                  </span>
                )
              })()}
              {isWrong && <span className="mark">✗</span>}
              {isRight && <span className="mark">✓</span>}
            </button>
          )
        })}
      </div>

      {!done && (
        <div className="team-status">
          {myPick == null && <span>Choose your answer.</span>}
          {myPick != null && waiting.length > 0 && <span className="muted">Waiting for {waiting.map((m) => m.name.split(' ')[0]).join(', ')}…</span>}
          {allPicked && !canConfirm && last && <span className="muted">{nameOf[last.email]?.split(' ')[0]} will confirm for the team.</span>}
          {canConfirm && (
            <span className="confirm">
              {!unanimous && <span className="warn-text">Your team hasn't agreed yet. </span>}
              <button className="primary" disabled={busy} onClick={confirmAnswer}>
                Confirm team answer: {letter(myPick)}
              </button>
            </span>
          )}
          {members.length - here.length > 0 && (
            <span className="muted small"> · Not here: {members.filter((m) => !present.includes(m.email)).map((m) => m.name.split(' ')[0]).join(', ')}</span>
          )}
        </div>
      )}
      {flash === 'right' && <div className="flash-msg right">Correct!</div>}
      {flash === 'wrong' && <div className="flash-msg wrong">Not quite — try again for {n - wrong.size} points.</div>}
      {flash === 'locked' && <div className="flash-msg locked">Locked in.</div>}

      {canBurn && (
        <label className="burn">
          <input type="checkbox" checked={myBurn} onChange={toggleBurn} /> 🔥 Burning question — I'd like to appeal this
          {burnCount > 0 && <span className="muted small"> ({burnCount} on your team)</span>}
        </label>
      )}
      {err && <p className="error">{err}</p>}
      {showNotepad && <Notepad teamId={team.id} questionId={question.id} />}
    </div>
  )
}
