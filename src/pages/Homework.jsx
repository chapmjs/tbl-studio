// Individual homework built in the optimization modeler (activity kind 'hw', question kind 'model').
// The modeler runs in a frame; it posts the student's model here, TBL Studio solves it again with
// the same solver, and the database compares the result with the key (migration 011).
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase, q, rpc } from '../lib/supabase'
import { useLive, useLoad } from '../lib/hooks'
import { downloadCsv } from '../lib/format'
import { solveLP } from '../lib/lp'
import RichStem, { plainStem } from '../components/RichStem'
import { STATUS_LABEL } from './Course'

export const MODELER_URL = import.meta.env.VITE_MODELER_URL || 'https://chapmjs.github.io/opt-modeler/'
const MODELER_ORIGIN = new URL(MODELER_URL, location.href).origin

const pct = (c) => `${Math.round(Number(c) * 100)}%`
const num = (v) => v == null ? '' : (Math.round(Number(v) * 1e4) / 1e4).toLocaleString(undefined, { maximumFractionDigits: 4 })
const resultText = (status, value) => status === 'optimal' ? num(value) : status || ''

// Solve a model file from the modeler; returns { status, value }.
function solveFile(m) {
  if (!m || !Array.isArray(m.vars) || !Array.isArray(m.cons) || !m.sense) throw new Error('That isn\'t a model file from the modeler')
  const r = solveLP({ sense: m.sense, vars: m.vars, obj: m.obj || {}, cons: m.cons })
  return { status: r.status, value: r.status === 'optimal' ? r.value : null }
}

// Open a model in the modeler in a new tab (works when TBL Studio and the modeler share a site, as on GitHub Pages).
function openInModeler(model, name) {
  try { localStorage.setItem('optModeler-open', JSON.stringify({ text: JSON.stringify(model), name })) } catch { /* ignore */ }
  window.open(MODELER_URL, '_blank')
}

// ======================= Instructor =======================
export function InstructorHomework({ a, reload: reloadA }) {
  const [d, err, reload] = useLoad(async () => {
    const questions = await q(supabase.from('questions').select('*').eq('assessment_id', a.id).order('position'))
    const ids = questions.map((x) => x.id)
    const [keys, scores, subs] = await Promise.all([
      ids.length ? q(supabase.from('model_keys').select('*').in('question_id', ids)) : [],
      rpc('model_scores', { p_assessment: a.id }),
      ids.length ? q(supabase.from('model_submissions').select('question_id, email, attempt, model, status, value, correct, submitted_at').in('question_id', ids)) : [],
    ])
    return { questions, keys: Object.fromEntries(keys.map((k) => [k.question_id, k])), scores: scores || [], subs }
  }, [a.id])
  useLive('hw-instructor', [{ table: 'model_submissions' }, { table: 'questions', filter: `assessment_id=eq.${a.id}` }], reload)
  const [msg, setMsg] = useState(null)
  if (err) return <p className="error">{err}</p>
  if (!d) return <p className="muted">Loading…</p>

  const setA = async (patch, warn) => {
    if (warn && !confirm(warn)) return
    try { await q(supabase.from('assessments').update(patch).eq('id', a.id)); reloadA() } catch (x) { setMsg(x.message) }
  }
  const missing = d.questions.filter((x) => !d.keys[x.id]).length
  return (
    <>
      <div className="card controls">
        <div className="inline">
          <span className="muted small">Homework · individual · built in the <a href={MODELER_URL} target="_blank" rel="noreferrer">optimization modeler ↗</a></span>
          <span className={`status s-${a.status}`}>{STATUS_LABEL[a.status]}</span>
        </div>
        <div className="stepper-bar">
          {[['draft', 'Draft'], ['open', 'Open'], ['closed', 'Close']].map(([s, label]) => (
            <button key={s} className={a.status === s ? 'on' : ''} disabled={a.status === s || (s === 'open' && (d.questions.length === 0 || missing > 0))}
              onClick={() => setA({ status: s }, s === 'closed' ? 'Close this homework? Students can no longer submit, and they will see the key.' : null)}>{label}</button>
          ))}
          <label className="check">Credit for a correct resubmission&nbsp;
            <select value={String(a.resubmit_credit ?? 0.7)} onChange={(e) => setA({ resubmit_credit: Number(e.target.value) })}>
              {[1, 0.9, 0.8, 0.7, 0.5, 0].map((v) => <option key={v} value={String(v)}>{pct(v)}</option>)}
            </select>
          </label>
        </div>
        {missing > 0 && <p className="warn-text small">{missing} problem(s) have no key yet. Add a key before you open the homework.</p>}
        {msg && <p className="error">{msg}</p>}
      </div>

      {d.questions.map((x) => <ProblemCard key={x.id} a={a} x={x} k={d.keys[x.id]} hasSubs={d.subs.some((s) => s.question_id === x.id)} reload={reload} />)}
      <AddProblem a={a} n={d.questions.length} reload={reload} />
      {d.questions.length > 0 && <HwScores a={a} d={d} />}
    </>
  )
}

function ProblemCard({ a, x, k, hasSubs, reload }) {
  const [stem, setStem] = useState(x.stem)
  const [msg, setMsg] = useState(null)
  const file = useRef()
  const uploadKey = async (f) => {
    setMsg(null)
    try {
      const m = JSON.parse(await f.text())
      const r = solveFile(m)
      if (!['optimal', 'infeasible', 'unbounded'].includes(r.status)) throw new Error(`The key model didn't solve (${r.status})`)
      await q(supabase.from('model_keys').upsert({ question_id: x.id, sense: m.sense, status: r.status, value: r.value, model: m }))
      reload()
    } catch (e) { setMsg(e.message) }
  }
  return (
    <div className="card">
      <h3>Problem {x.position}</h3>
      <textarea rows={Math.min(12, Math.max(3, stem.split('\n').length + 1))} value={stem} onChange={(e) => setStem(e.target.value)} />
      <div className="inline">
        <button disabled={stem === x.stem || !stem.trim()} onClick={async () => {
          try { await q(supabase.from('questions').update({ stem: stem.trim() }).eq('id', x.id)); reload() } catch (e) { setMsg(e.message) }
        }}>Save wording</button>
        <span className="spacer" />
        {k ? <span className="small">Key: <b>{k.status === 'optimal' ? `${k.sense === 'max' ? 'maximum' : 'minimum'} ${num(k.value)}` : k.status}</b></span>
          : <span className="warn-text small">No key yet</span>}
        <button onClick={() => file.current.click()}>{k ? 'Replace key…' : 'Upload key (.json)…'}</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { if (e.target.files[0]) uploadKey(e.target.files[0]); e.target.value = '' }} />
        {k && <button onClick={() => openInModeler(k.model, `Key for problem ${x.position}`)}>Open key in modeler ↗</button>}
        <button className="danger" disabled={hasSubs} title={hasSubs ? 'Students have submitted to this problem' : ''} onClick={async () => {
          if (!confirm(`Delete problem ${x.position}?`)) return
          try { await q(supabase.from('questions').delete().eq('id', x.id)); reload() } catch (e) { setMsg(e.message) }
        }}>Delete</button>
      </div>
      <p className="muted small">Build the key in the <a href={MODELER_URL} target="_blank" rel="noreferrer">modeler</a>, click Export, and upload the file here. Students' results are compared with the key's: same status, and the same objective value to within 0.01%.</p>
      {msg && <p className="error">{msg}</p>}
    </div>
  )
}

function AddProblem({ a, n, reload }) {
  const [stem, setStem] = useState('')
  const [msg, setMsg] = useState(null)
  return (
    <form className="card" onSubmit={async (e) => {
      e.preventDefault()
      try {
        await q(supabase.from('questions').insert({ assessment_id: a.id, position: n + 1, stem: stem.trim(), options: [], kind: 'model' }))
        setStem(''); reload()
      } catch (x) { setMsg(x.message) }
    }}>
      <h3>Add a problem</h3>
      <textarea rows={5} value={stem} onChange={(e) => setStem(e.target.value)} required
        placeholder={'Problem text students see above the modeler.\nA line "Image: <link>" shows a picture.'} />
      <div className="inline"><button className="primary">Add problem</button>{msg && <span className="error">{msg}</span>}</div>
    </form>
  )
}

function HwScores({ a, d }) {
  const people = [...new Map(d.scores.map((s) => [s.email, s.name])).entries()]
  const cell = (email, qid) => d.scores.find((s) => s.email === email && s.question_id === qid)
  const latest = (email, qid) => d.subs.filter((s) => s.email === email && s.question_id === qid).sort((x, y) => y.attempt - x.attempt)[0]
  // Re-solve each latest submission here; flag any whose stored result doesn't match its own model.
  const mismatch = (s) => {
    if (!s) return false
    try { const r = solveFile(s.model); return r.status !== s.status || (r.status === 'optimal' && Math.abs(r.value - Number(s.value)) > 1e-4 * Math.max(1, Math.abs(r.value))) }
    catch { return true }
  }
  const total = (email) => d.questions.reduce((t, x) => t + Number(cell(email, x.id)?.credit || 0), 0)
  const csv = () => downloadCsv(`${a.title}.csv`, [
    ['Name', 'Email', ...d.questions.flatMap((x) => [`P${x.position} credit`, `P${x.position} tries`]), 'Total', 'Out of'],
    ...people.map(([email, name]) => [name, email, ...d.questions.flatMap((x) => { const c = cell(email, x.id); return [Number(c?.credit || 0), c?.attempts || 0] }), total(email), d.questions.length]),
  ])
  return (
    <div className="card">
      <div className="inline"><h3 style={{ margin: 0 }}>Results</h3><span className="spacer" /><button onClick={csv}>⬇ Download CSV</button></div>
      <div style={{ overflowX: 'auto' }}>
        <table className="tbl">
          <thead><tr><th>Student</th>{d.questions.map((x) => <th key={x.id} title={plainStem(x.stem)}>Problem {x.position}</th>)}<th>Total</th></tr></thead>
          <tbody>
            {people.map(([email, name]) => (
              <tr key={email}>
                <td>{name}<div className="muted small">{email}</div></td>
                {d.questions.map((x) => {
                  const c = cell(email, x.id), s = latest(email, x.id)
                  if (!c || !c.attempts) return <td key={x.id} className="muted small">not started</td>
                  return (
                    <td key={x.id}>
                      <b className={c.first_correct ? 'ok' : ''}>{c.first_correct ? `${pct(c.credit)} ✓` : '0%'}</b>
                      <div className="muted small">{c.attempts} {c.attempts === 1 ? 'try' : 'tries'} · last: {resultText(c.last_status, c.last_value)}</div>
                      {mismatch(s) && <div className="error small">Stored result doesn't match the model</div>}
                      {s && <button className="link small" onClick={() => openInModeler(s.model, `${name}, problem ${x.position}, try ${s.attempt}`)}>Open latest ↗</button>}
                    </td>
                  )
                })}
                <td><b>{num(total(email))}</b> / {d.questions.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ======================= Student =======================
export function StudentHomework({ a }) {
  const [d, err, reload] = useLoad(async () => {
    const questions = await q(supabase.from('questions').select('*').eq('assessment_id', a.id).order('position'))
    const ids = questions.map((x) => x.id)
    const [subs, keys] = await Promise.all([
      ids.length ? q(supabase.from('model_submissions').select('*').in('question_id', ids).order('attempt')) : [],
      ids.length && a.status === 'closed' ? q(supabase.from('model_keys').select('question_id, sense, status, value').in('question_id', ids)).catch(() => []) : [],
    ])
    return { questions, subs, keys: Object.fromEntries(keys.map((k) => [k.question_id, k])) }
  }, [a.id, a.status])
  const frames = useRef({})
  const dRef = useRef(d)
  useEffect(() => { dRef.current = d }, [d])

  useEffect(() => {
    const onMsg = async (e) => {
      if (e.origin !== MODELER_ORIGIN || !e.data?.type) return
      const ctx = e.data.ctx
      const frame = frames.current[ctx]
      if (!frame || e.source !== frame.contentWindow) return
      const reply = (m) => frame.contentWindow.postMessage(m, MODELER_ORIGIN)
      const mine = (dRef.current?.subs || []).filter((s) => s.question_id === ctx)
      if (e.data.type === 'opt-modeler:ready') {
        // Fresh frame with nothing drafted: show the student's last submission.
        if (!e.data.hasDraft && mine.length) reply({ type: 'opt-modeler:load', model: mine[mine.length - 1].model })
      }
      if (e.data.type === 'opt-modeler:submit') {
        try {
          const r = solveFile(e.data.model)
          const out = await rpc('submit_model', { p_question: ctx, p_model: e.data.model, p_status: r.status, p_value: r.value })
          const credit = out.correct ? ` Credit: ${pct(out.credit)}.` : ''
          reply({ type: 'opt-modeler:feedback', correct: out.correct, message: `Try ${out.attempt}: ${out.feedback}${credit}` })
          reload()
        } catch (x) { reply({ type: 'opt-modeler:feedback', correct: false, message: x.message }) }
      }
    }
    addEventListener('message', onMsg)
    return () => removeEventListener('message', onMsg)
  }, [reload])
  useLive('hw-student', [{ table: 'model_submissions' }], reload)

  if (err) return <p className="error">{err}</p>
  if (!d) return <p className="muted">Loading…</p>
  if (!d.questions.length) return <p className="card muted">No problems yet.</p>
  const open = a.status === 'open'
  return (
    <>
      <p className="muted">Build each model in the modeler below and click <b>Submit</b> (top right of the modeler). You get feedback right away.
        A correct first try earns full credit; a correct later try earns {pct(a.resubmit_credit ?? 0.7)}.</p>
      {d.questions.map((x) => {
        const mine = d.subs.filter((s) => s.question_id === x.id)
        const right = mine.find((s) => s.correct)
        const k = d.keys[x.id]
        return (
          <div key={x.id} className="card">
            <h3>Problem {x.position}</h3>
            <RichStem stem={x.stem} />
            <div className="inline">
              {right ? <span className="status s-open">Correct on try {right.attempt} · {pct(right.attempt === 1 ? 1 : a.resubmit_credit ?? 0.7)}</span>
                : mine.length ? <span className="status">{mine.length} {mine.length === 1 ? 'try' : 'tries'} so far</span>
                : <span className="muted small">Not submitted yet</span>}
              {mine.length > 0 && <button className="link small" onClick={() => { const s = right || mine.at(-1); openInModeler(s.model, `Problem ${x.position}, try ${s.attempt}`) }}>
                Open {right ? 'your correct model' : 'your last try'} in the modeler ↗</button>}
              {k && <span className="small">Key: <b>{k.status === 'optimal' ? num(k.value) : k.status}</b></span>}
              {k && <button className="link small" onClick={() => openInModeler(k.model, `Key for problem ${x.position}`)}>Open the key ↗</button>}
            </div>
            {mine.length > 0 && (
              <details className="small"><summary>Your tries (open any one in the modeler)</summary>
                <table className="tbl"><tbody>{mine.map((s) => (
                  <tr key={s.attempt}><td>Try {s.attempt}</td><td>{resultText(s.status, s.value)}</td><td className={s.correct ? 'ok' : ''}>{s.feedback}</td>
                    <td className="muted">{new Date(s.submitted_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</td>
                    <td><button className="link small" onClick={() => openInModeler(s.model, `Problem ${x.position}, try ${s.attempt}`)}>Open ↗</button></td></tr>
                ))}</tbody></table>
              </details>
            )}
            {open && !right && (
              <iframe ref={(el) => { if (el) frames.current[x.id] = el }} title={`Modeler for problem ${x.position}`}
                src={`${MODELER_URL}?embed=1&ctx=${x.id}`} style={{ width: '100%', height: '1100px', border: '1px solid var(--line)', borderRadius: 8, background: '#fff' }} />
            )}
            {!open && !k && <p className="muted small">This homework isn't open.</p>}
          </div>
        )
      })}
      <p className="muted small"><Link to={`/c/${a.course_id}`}>Back to the course</Link></p>
    </>
  )
}
