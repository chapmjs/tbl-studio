import { useState } from 'react'
import { rpc } from '../lib/supabase'
import { letter } from '../lib/format'
import Notepad from './Notepad'

const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()

/**
 * One team question (tRAT or application exercise).
 * Everyone picks an option; when every teammate on the page has picked, the last
 * person to pick confirms the team's answer. Immediate mode reveals right/wrong
 * at once and lets the team retry for one fewer point; simultaneous mode locks
 * the answer until the instructor reveals it.
 */
export default function TeamQuestion({ question, assessment, team, data, me, present, showNotepad }) {
  const { members, picks, progress, attempts, burns, keys } = data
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
  const byChoice = {}
  current.forEach((p) => { (byChoice[p.choice] ||= []).push(p) })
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
      <div className="stem">{question.stem}</div>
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
              <span className="who">
                {(byChoice[i] || []).map((p) => (
                  <span key={p.email} className={`ini ${p.email === me ? 'me' : ''}`} title={nameOf[p.email]}>{initials(nameOf[p.email] || p.email)}</span>
                ))}
              </span>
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
