import { Fragment, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase, q, rpc, attachModels } from '../lib/supabase'
import { useLive, useLoad } from '../lib/hooks'
import { letter, parseQuestions, questionsToText, downloadCsv, keyCheck } from '../lib/format'
import { STATUS_LABEL } from './Course'
import RichStem, { plainStem, TextWithTables } from '../components/RichStem'
import { InstructorHomework } from './Homework'
import { ModelResult } from '../components/TeamModel'
import { openInModeler, keyRowFromFile, num } from '../lib/modeler'

export default function InstructorAssessment() {
  const { id } = useParams()
  const [d, err, reload] = useLoad(async () => {
    const a = await q(supabase.from('assessments').select('*, courses(name)').eq('id', id).single())
    if (a.kind === 'hw') return { a, questions: [] }
    const questions = await attachModels(await q(supabase.from('questions').select('*').eq('assessment_id', id).order('position')))
    const ids = questions.map((x) => x.id)
    const [keys, teams, roster, subs, irat, appeals, grid, makeups, openAnswers, teamModels, modelKeys] = await Promise.all([
      ids.length ? q(supabase.from('answer_keys').select('*').in('question_id', ids)) : [],
      q(supabase.from('teams').select('*').eq('course_id', a.course_id).order('name')),
      q(supabase.from('enrollments').select('email, name, team_id').eq('course_id', a.course_id)),
      q(supabase.from('irat_submissions').select('email').eq('assessment_id', id)),
      q(supabase.from('irat_responses').select('question_id, allocation').eq('assessment_id', id)),
      ids.length ? q(supabase.from('appeals').select('*').in('question_id', ids)) : [],
      rpc('team_question_scores', { p_assessment: id }),
      a.kind === 'rat' ? q(supabase.from('irat_makeups').select('*').eq('assessment_id', id)).catch(() => []) : [],
      questions.some((x) => x.kind === 'open') ? q(supabase.from('open_answers').select('*').in('question_id', ids)).catch(() => []) : [],
      questions.some((x) => x.kind === 'model') ? q(supabase.from('team_models').select('*').in('question_id', ids)).catch(() => []) : [],
      questions.some((x) => x.kind === 'model') ? q(supabase.from('model_keys').select('*').in('question_id', ids)).catch(() => []) : [],
    ])
    return { a, questions, keys: Object.fromEntries(keys.map((k) => [k.question_id, k.correct])), teams, roster, subs, irat, appeals, grid, makeups, openAnswers, teamModels, modelKeys }
  }, [id])
  useLive('instructor', [
    { table: 'assessments', filter: `id=eq.${id}` }, { table: 'team_progress' }, { table: 'team_attempts' },
    { table: 'appeals' }, { table: 'burns' }, { table: 'irat_submissions', filter: `assessment_id=eq.${id}` },
    { table: 'irat_makeups', filter: `assessment_id=eq.${id}` }, { table: 'open_answers' }, { table: 'team_models' },
  ], reload)

  if (err) return <p className="error">{err}</p>
  if (!d) return <p className="muted">Loading…</p>
  const { a } = d
  const live = a.status !== 'draft'
  if (a.kind === 'hw') return (
    <div>
      <div className="crumbs"><Link to={`/c/${a.course_id}`}>{a.courses?.name}</Link></div>
      <Title a={a} reload={reload} />
      <InstructorHomework a={a} reload={reload} />
    </div>
  )

  return (
    <div>
      <div className="crumbs"><Link to={`/c/${a.course_id}`}>{a.courses?.name}</Link></div>
      <Title a={a} reload={reload} />
      <Controls d={d} reload={reload} />
      {d.questions.some((x) => x.kind === 'model') && <ModelKeys d={d} reload={reload} />}
      {(!live || d.questions.length === 0) && <QuestionEditor d={d} reload={reload} />}
      {live && <>
        {a.kind === 'rat' && <IratProgress d={d} reload={reload} />}
        <ReviewGrid d={d} reload={reload} />
        {a.kind === 'rat' && <AppealQueue d={d} reload={reload} />}
        <Scores d={d} />
        {a.peer_eval && <PeerPanel d={d} />}
        <details className="card"><summary>Questions &amp; answer key</summary><QuestionEditor d={d} reload={reload} /></details>
      </>}
    </div>
  )
}

function Title({ a, reload }) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(a.title)
  const [err, setErr] = useState(null)
  if (!editing) return (
    <h1>{a.title} <button className="link small" onClick={() => { setTitle(a.title); setEditing(true) }}>rename</button></h1>
  )
  return (
    <form className="inline title-edit" onSubmit={async (e) => {
      e.preventDefault()
      try { await q(supabase.from('assessments').update({ title: title.trim() }).eq('id', a.id)); setEditing(false); reload() }
      catch (x) { setErr(x.message) }
    }}>
      <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required />
      <button className="primary">Save</button>
      <button type="button" className="link" onClick={() => setEditing(false)}>Cancel</button>
      {err && <span className="error">{err}</span>}
    </form>
  )
}

/** Copy an activity (settings, questions, answer key) into this or another course, as a draft. */
function CopyActivity({ d, onClose }) {
  const { a, questions, keys } = d
  const nav = useNavigate()
  const [courses] = useLoad(async () => {
    const mine = await q(supabase.from('course_instructors').select('course_id, courses(id, name, term, archived_at)'))
    const seen = new Set()
    return mine.map((m) => m.courses).filter((c) => c && !c.archived_at && !seen.has(c.id) && seen.add(c.id))
  }, [])
  const [target, setTarget] = useState(a.course_id)
  const [title, setTitle] = useState(`${a.title} (copy)`)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true); setErr(null)
    try {
      const pos = (await q(supabase.from('assessments').select('id').eq('course_id', target))).length + 1
      const copy = await q(supabase.from('assessments').insert({
        course_id: target, title: title.trim(), kind: a.kind, feedback: a.feedback, peer_eval: a.peer_eval,
        status: 'draft', position: pos,
      }).select().single())
      if (questions.length) {
        const rows = await q(supabase.from('questions').insert(questions.map((x) => ({
          assessment_id: copy.id, position: x.position, stem: x.stem, options: x.options,
          kind: x.kind || 'mc', image_url: x.image_url || null,
        }))).select())
        const byPos = Object.fromEntries(questions.map((x) => [x.position, x.id]))
        const ks = rows.filter((r) => keys[byPos[r.position]] != null)
          .map((r) => ({ question_id: r.id, correct: keys[byPos[r.position]] }))
        if (ks.length) await q(supabase.from('answer_keys').insert(ks))
        const ms = rows.filter((r) => questions.find((x) => x.id === byPos[r.position])?.model_answer)
          .map((r) => ({ question_id: r.id, body: questions.find((x) => x.id === byPos[r.position]).model_answer }))
        if (ms.length) await q(supabase.from('model_answers').insert(ms))
      }
      onClose(); nav(`/i/${copy.id}`)
    } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  return (
    <div className="card copy-box">
      <h3>Copy this activity</h3>
      <p className="muted small">Copies the settings, questions and answer key — not student work. The copy starts as a draft.</p>
      <div className="inline">
        <input value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: 1 }} />
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          {(courses || []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.term ? ` — ${c.term}` : ''}{c.id === a.course_id ? ' (this course)' : ''}</option>)}
        </select>
        <button className="primary" disabled={busy || !title.trim()} onClick={run}>{busy ? 'Copying…' : 'Make copy'}</button>
        <button className="link" onClick={onClose}>Cancel</button>
      </div>
      {err && <p className="error">{err}</p>}
    </div>
  )
}

function Controls({ d, reload }) {
  const { a } = d
  const nav = useNavigate()
  const [err, setErr] = useState(null)
  const [copying, setCopying] = useState(false)
  const remove = async () => {
    const work = d.subs.length + d.grid.filter((g) => g.tries > 0).length
    const typed = prompt(`Delete "${a.title}"${work ? ' and all student answers, scores, appeals and peer ratings for it' : ''}? ` +
      'This cannot be undone.\n\nType DELETE to confirm.')
    if (typed !== 'DELETE') return
    try {
      const rows = await q(supabase.from('assessments').delete().eq('id', a.id).select('id'))
      if (!rows.length) throw new Error('Not deleted — only an instructor of this course can delete it.')
      nav(`/c/${a.course_id}`)
    }
    catch (x) { setErr(x.message) }
  }
  const hideAll = () => q(supabase.from('questions').update({ reveal: 'hidden' }).eq('assessment_id', a.id).neq('reveal', 'hidden'))
  const set = async (patch, warn) => {
    if (warn && !confirm(warn)) return
    try {
      // Opening an activity starts every question hidden, so leftovers from testing never leak answers.
      if (patch.status && ['irat', 'trat', 'open'].includes(patch.status) && ['draft', 'closed'].includes(a.status)) await hideAll()
      await q(supabase.from('assessments').update(patch).eq('id', a.id)); reload()
    } catch (x) { setErr(x.message) }
  }
  const revealed = d.questions.filter((x) => x.reveal !== 'hidden').length
  const steps = a.kind === 'rat'
    ? [['draft', 'Draft'], ['irat', 'Open iRAT'], ['trat', 'Start tRAT'], ['closed', 'Close']]
    : [['draft', 'Draft'], ['open', 'Open'], ['closed', 'Close']]
  const missingKeys = d.questions.filter((x) => (x.kind || 'mc') === 'mc' && d.keys[x.id] == null).length
  return (
    <div className="card controls">
      <div className="inline">
        <span className="muted small">{a.kind === 'rat' ? 'RAT' : 'Application exercise'} · {a.feedback === 'simultaneous' ? 'simultaneous report' : 'scratch-off'}</span>
        <span className={`status s-${a.status}`}>{STATUS_LABEL[a.status]}</span>
        <span className="spacer" />
        <a className="button" href={`#/project/${a.id}`} target="_blank" rel="noreferrer">Open projector view ↗</a>
        <button onClick={() => setCopying(!copying)}>Copy…</button>
        {a.archived_at
          ? <><button onClick={() => set({ archived_at: null })}>Restore</button>
              <button className="danger" onClick={remove}>Delete permanently</button></>
          : <button onClick={() => set({ archived_at: new Date().toISOString() },
              'Archive this activity? Students will no longer see it. All answers and scores are kept, and you can restore it later.')}>Archive</button>}
      </div>
      {copying && <CopyActivity d={d} onClose={() => setCopying(false)} />}
      {a.archived_at && <p className="warn-text small">Archived — hidden from students. Restore it to make it visible again.</p>}
      <div className="stepper-bar">
        {steps.map(([s, label]) => (
          <button key={s} className={a.status === s ? 'on' : ''} disabled={a.status === s || (s !== 'draft' && (d.questions.length === 0 || missingKeys > 0))}
            onClick={() => set({ status: s },
              s === 'trat' ? 'Start the tRAT? The iRAT closes for everyone, including students who haven\'t submitted.' :
              s === 'closed' ? 'Close this activity? Students will see their scores and the answer key.' :
              s === 'draft' ? 'Move back to draft? Students will no longer see this activity.' : null)}>
            {label}
          </button>
        ))}
        <label className="check"><input type="checkbox" checked={a.scores_released} onChange={(e) => set({ scores_released: e.target.checked })} /> Show students their scores</label>
        <label className="check" title="Use this on one activity per class"><input type="checkbox" checked={a.peer_eval} onChange={(e) => set({ peer_eval: e.target.checked })} /> Include today's peer evaluation</label>
        {a.peer_eval && <label className="check"><input type="checkbox" checked={a.peer_released} onChange={(e) => set({ peer_released: e.target.checked })} /> Release peer feedback to students</label>}
      </div>
      {a.peer_eval && a.status !== 'draft' && (
        <div className="inline peer-ctl">
          {a.peer_open
            ? <><span className="status s-open">Peer evaluation open</span>
                <button onClick={() => set({ peer_open: false }, 'Close peer evaluation? Students who haven\'t submitted won\'t be able to until you reopen it.')}>Close peer evaluation</button></>
            : <><span className="muted small">Peer evaluation is ready. Open it when the class discussion is done.</span>
                <button className="primary" onClick={() => set({ peer_open: true })}>Open peer evaluation</button></>}
        </div>
      )}
      {missingKeys > 0 && <p className="warn-text small">{missingKeys} question(s) have no answer key.</p>}
      {revealed > 0 && a.status !== 'closed' && (
        <p className="warn-text small">
          {revealed} question(s) are past the "Question" step on the projector — students may see team answers or the correct answer for them.{' '}
          <button className="link" onClick={async () => { try { await hideAll(); reload() } catch (x) { setErr(x.message) } }}>Hide all answers</button>
        </p>
      )}
      {err && <p className="error">{err}</p>}
    </div>
  )
}

/** Keys for the modeler questions: upload the key model you built and exported from the modeler. */
function ModelKeys({ d, reload }) {
  const [msg, setMsg] = useState(null)
  const files = useRef({})
  const upload = async (x, f) => {
    setMsg(null)
    try { await q(supabase.from('model_keys').upsert(await keyRowFromFile(f, x.id))); reload() } catch (e) { setMsg(e.message) }
  }
  return (
    <div className="card">
      <h3>Keys for modeler questions</h3>
      <p className="muted small">Build the key in the modeler, click Export, and upload the file here. On the projector, <b>Reveal answer</b> shows
        the key's result, marks the teams that match it, and lets you show the key in the modeler for the debrief.
        Students can see the key after you reveal that question.</p>
      <table className="tbl small"><tbody>
        {d.questions.filter((x) => x.kind === 'model').map((x) => {
          const k = (d.modelKeys || []).find((r) => r.question_id === x.id)
          return (
            <tr key={x.id}>
              <td><b>{x.position}.</b> {plainStem(x.stem).slice(0, 70)}</td>
              <td>{k ? <>Key: <b>{k.status === 'optimal' ? `${k.sense === 'max' ? 'maximum' : 'minimum'} ${num(k.value)}` : k.status}</b></> : <span className="warn-text">no key</span>}</td>
              <td className="inline">
                <button onClick={() => files.current[x.id].click()}>{k ? 'Replace key…' : 'Upload key (.json)…'}</button>
                <input ref={(el) => { files.current[x.id] = el }} type="file" accept=".json,application/json" hidden
                  onChange={(e) => { if (e.target.files[0]) upload(x, e.target.files[0]); e.target.value = '' }} />
                {k && <button onClick={() => openInModeler(k.model, `Key for question ${x.position}`)}>Open key ↗</button>}
                {k && <button className="link danger" onClick={async () => {
                  if (!confirm('Remove this key?')) return
                  try { await q(supabase.from('model_keys').delete().eq('question_id', x.id)); reload() } catch (e) { setMsg(e.message) }
                }}>remove</button>}
              </td>
            </tr>
          )
        })}
      </tbody></table>
      {msg && <p className="error">{msg}</p>}
    </div>
  )
}

function QuestionEditor({ d, reload }) {
  const { a, questions, keys } = d
  const [text, setText] = useState(() => questionsToText(questions, keys))
  const [msg, setMsg] = useState(null)
  const [uploading, setUploading] = useState(null)
  const cursorLine = useRef(null)   // last line the cursor was on in the text box
  const trackCursor = (e) => { cursorLine.current = e.target.value.slice(0, e.target.selectionStart).split('\n').length - 1 }
  const parsed = useMemo(() => parseQuestions(text, { allowOpen: a.kind === 'ae' }), [text, a.kind])
  const check = useMemo(() => keyCheck(parsed.questions), [parsed])
  const hasWork = d.grid.some((g) => g.tries > 0 || g.solved) || d.subs.length > 0
  const sameShape = parsed.questions.length === questions.length &&
    parsed.questions.every((p, i) => p.options.length === questions[i].options.length && p.kind === (questions[i].kind || 'mc'))
  const row = (p) => ({ stem: p.stem, options: p.options, kind: p.kind, image_url: p.image || null })
  const syncModels = async (pairs) => {          // [[question id, parsed question]]
    const up = pairs.filter(([, p]) => p.kind !== 'mc' && p.model).map(([id, p]) => ({ question_id: id, body: p.model }))
    const drop = pairs.filter(([, p]) => !(p.kind !== 'mc' && p.model)).map(([id]) => id)
    if (up.length) await q(supabase.from('model_answers').upsert(up))
    if (drop.length) await q(supabase.from('model_answers').delete().in('question_id', drop))
  }

  // Upload a picture and put an "Image:" line into question i — at the cursor if it is inside that
  // question (text or model answer), otherwise at the end of the question text (above the options).
  const addImage = async (i, file) => {
    if (!file) return
    if (file.size > 5 * 1024 * 1024) { setMsg('Pictures must be under 5 MB.'); return }
    setUploading(i); setMsg(null)
    try {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
      const path = `${a.course_id}/${crypto.randomUUID()}.${ext}`
      const { error } = await supabase.storage.from('question-images').upload(path, file, { contentType: file.type, upsert: false })
      if (error) throw new Error(error.message)
      const url = supabase.storage.from('question-images').getPublicUrl(path).data.publicUrl
      const lines = text.split('\n')
      const p = parsed.questions[i]
      const c = cursorLine.current
      const at = c != null && c >= p.line && c <= p.endLine ? c : p.lastStemLine
      lines.splice(at + 1, 0, `Image: ${url}`)
      setText(lines.join('\n'))
    } catch (x) { setMsg(`Upload failed: ${x.message}`) } finally { setUploading(null) }
  }
  const removeLine = (ln) => { const lines = text.split('\n'); lines.splice(ln, 1); setText(lines.join('\n')) }

  const save = async () => {
    setMsg(null)
    if (parsed.errors.length) { setMsg(parsed.errors.join('; ')); return }
    try {
      if (hasWork) {
        if (!sameShape) { setMsg('Students have already answered. You can fix wording, pictures or the key, but not add/remove questions or options.'); return }
        const keyChanges = parsed.questions.filter((p, i) => p.kind === 'mc' && p.correct !== keys[questions[i].id]).length
        if (keyChanges && !confirm(`You're changing the answer key on ${keyChanges} question(s). Scores will recalculate; team feedback already shown can't be undone. Continue?`)) return
        for (let i = 0; i < questions.length; i++) {
          const p = parsed.questions[i]
          await q(supabase.from('questions').update(row(p)).eq('id', questions[i].id))
          if (p.kind === 'mc') await q(supabase.from('answer_keys').upsert({ question_id: questions[i].id, correct: p.correct }))
        }
        await syncModels(questions.map((x, i) => [x.id, parsed.questions[i]]))
      } else {
        if (questions.length) await q(supabase.from('questions').delete().eq('assessment_id', a.id))
        const rows = await q(supabase.from('questions').insert(parsed.questions.map((p, i) => ({
          assessment_id: a.id, position: i + 1, ...row(p),
        }))).select())
        const ks = rows.filter((r) => parsed.questions[r.position - 1].kind === 'mc')
          .map((r) => ({ question_id: r.id, correct: parsed.questions[r.position - 1].correct }))
        if (ks.length) await q(supabase.from('answer_keys').insert(ks))
        await syncModels(rows.map((r) => [r.id, parsed.questions[r.position - 1]]))
      }
      setMsg('Saved.'); reload()
    } catch (x) { setMsg(x.message) }
  }

  return (
    <div className="card">
      <h3>Questions</h3>
      <p className="muted small">
        Paste questions as text: a numbered stem, then lettered options. Mark the correct option with <code>*</code> or
        add a line <code>Answer: C</code>. Leave a blank line inside the question text to start a new paragraph. Questions can have 2–8 options; each is worth as many points as it has options.
        {a.kind === 'ae' && <> A question with <b>no options</b> is open-response: teams write and submit an answer
          (not scored). Add <code>Answer: …</code> under it for a model answer to show when you reveal.
          Add a line <code>Modeler</code> under a question with no options to have teams build and submit a model in the
          optimization modeler instead; on the projector you compare every team's plan side by side.</>}
        {' '}To add a picture, click in the question's text where it should go, then <b>📷 Add image</b> under that question
        in the preview. Each picture is a line <code>Image: link</code>, so you can move it by moving that line.
      </p>
      <div className="editor">
        <textarea rows={18} value={text} onChange={(e) => { setText(e.target.value); trackCursor(e) }}
          onSelect={trackCursor} onClick={trackCursor} onKeyUp={trackCursor} placeholder={a.kind === 'ae' ? SAMPLE + SAMPLE_OPEN : SAMPLE} spellCheck />
        <div className="preview-q">
          {parsed.questions.length === 0 && <p className="muted">Preview appears here.</p>}
          {parsed.questions.map((p, i) => (
            <div key={i} className="pq">
              <div className="pq-head"><b>{i + 1}.</b>
                {p.kind === 'open' && <span className="tag-open">open response</span>}
                {p.kind === 'model' && <span className="tag-open">team model in the modeler</span>}
                {check.longestSet.has(p) && <span className="tag-long" title="The correct answer is the longest option">longest</span>}
              </div>
              <PreviewText text={p.stem} images={p.images} offset={0} onRemove={removeLine} />
              {p.image && <div className="pq-img"><img src={p.image} alt="" /><button className="link small danger" onClick={() => removeLine(p.imageLine)}>remove image</button></div>}
              {p.kind === 'mc'
                ? <ol type="A">{p.options.map((o, j) => <li key={j} className={p.correct === j ? 'right' : ''}>{o}</li>)}</ol>
                : p.model && <div className="small model"><b>Model answer</b> (hidden until you reveal):
                    <PreviewText text={p.model} images={p.images} offset={(p.stem.match(/^\s*image\s*:/gim) || []).length} onRemove={removeLine} /></div>}
              <label className="link small img-btn">
                {uploading === i ? 'Uploading…' : '📷 Add image'}
                <input type="file" accept="image/jpeg,image/png,image/gif,image/webp" hidden disabled={uploading != null}
                  onChange={(e) => { addImage(i, e.target.files[0]); e.target.value = '' }} />
              </label>
            </div>
          ))}
        </div>
      </div>
      {check.n >= 3 && <KeyCheck check={check} />}
      {parsed.errors.length > 0 && <ul className="error small">{parsed.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      <div className="inline">
        <button className="primary" onClick={save} disabled={!parsed.questions.length}>Save {parsed.questions.length} questions</button>
        {msg && <span className={msg === 'Saved.' ? 'ok' : 'error'}>{msg}</span>}
      </div>
    </div>
  )
}

/** Question text (or model answer) in the preview, with each picture in place and a remove link. */
function PreviewText({ text, images, offset, onRemove }) {
  const parts = []
  let n = offset
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*image\s*:\s*(\S+)\s*$/i)
    if (m) { const img = images[n++]; parts.push({ img: m[1], line: img?.line }) }
    else if (parts.length && parts[parts.length - 1].text != null) parts[parts.length - 1].text += '\n' + line
    else parts.push({ text: line })
  }
  return (
    <div className="pq-stem">
      {parts.map((x, k) => x.img
        ? <div key={k} className="pq-img"><img src={x.img} alt="" />
            {x.line != null && <button className="link small danger" onClick={() => onRemove(x.line)}>remove image</button>}</div>
        : <TextWithTables key={k} text={x.text} className="" />)}
    </div>
  )
}

function KeyCheck({ check }) {
  const share = check.longest / check.n
  const high = share >= Math.max(0.4, check.chance * 2)
  const letters = Object.entries(check.letters).sort()
  const maxLetter = Math.max(...letters.map(([, c]) => c))
  return (
    <div className={`key-check ${high ? 'warn' : ''}`}>
      <b>Answer-key check:</b>{' '}
      the correct answer is the longest option in <b>{check.longest} of {check.n}</b> questions
      ({Math.round(share * 100)}%; by chance you'd expect about {Math.round(check.chance * 100)}%).
      {high
        ? ' Test-wise students may notice — consider lengthening some wrong options or trimming the right ones (tagged "longest" in the preview).'
        : ' Looks fine.'}
      <div className="small" style={{ marginTop: '.3rem' }}>
        Correct letters: {letters.map(([l, c]) => <span key={l} className={c === maxLetter && c > check.n / 2 ? 'warn-text' : ''}>{l} {c} · </span>)}
      </div>
    </div>
  )
}

const SAMPLE_OPEN = `

3. Using the data in the table, what is the line's throughput? Show your work.
Answer: 12 units per hour (station 2 is the bottleneck)`

const SAMPLE = `1. Which factor most directly limits throughput in a serial process?
A. The average activity time
*B. The bottleneck resource
C. Total WIP
D. Customer demand
E. Batch size

2. Little's Law relates which three quantities?
A. Cost, quality and time
B. Capacity, utilization and demand
C. Inventory, flow rate and flow time
D. Lead time, setup and batch size
Answer: C`

function IratProgress({ d, reload }) {
  const enrolled = d.roster.length
  const done = new Set(d.subs.map((s) => s.email))
  const missing = d.roster.filter((r) => !done.has(r.email))
  const mk = Object.fromEntries((d.makeups || []).map((m) => [m.email, m]))
  const [until, setUntil] = useState('')
  const [err, setErr] = useState(null)
  const nameOf = Object.fromEntries(d.roster.map((r) => [r.email, r.name]))
  const fmt = (t) => new Date(t).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  const grant = async (email) => {
    setErr(null)
    try {
      await q(supabase.from('irat_makeups').upsert({ assessment_id: d.a.id, email, until: until ? new Date(until).toISOString() : null }))
      reload()
    } catch (x) { setErr(x.message) }
  }
  const revoke = async (email) => {
    try { await q(supabase.from('irat_makeups').delete().eq('assessment_id', d.a.id).eq('email', email)); reload() }
    catch (x) { setErr(x.message) }
  }
  const afterIrat = d.a.status !== 'irat' && d.a.status !== 'draft'
  return (
    <div className="card">
      <h3>iRAT: {done.size} of {enrolled} submitted</h3>
      <div className="bar"><div style={{ width: `${enrolled ? (100 * done.size) / enrolled : 0}%` }} /></div>
      {d.a.status === 'irat' && missing.length > 0 && missing.length <= 20 && (
        <p className="muted small">Still working: {missing.map((m) => m.name).join(', ')}</p>
      )}
      {afterIrat && (missing.length > 0 || (d.makeups || []).length > 0) && (
        <div className="makeups">
          <div className="inline">
            <b className="small">Makeup iRATs</b>
            <span className="muted small">Due (optional):</span>
            <input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
            <span className="muted small">{until ? '' : 'no due date — open until they submit or you revoke it'}</span>
          </div>
          <table className="tbl small"><tbody>
            {missing.map((m) => {
              const g = mk[m.email]
              const expired = g?.until && new Date(g.until) < new Date()
              return (
                <tr key={m.email}>
                  <td>{m.name}</td>
                  <td>{!g ? <span className="muted">missed the iRAT</span>
                    : expired ? <span className="warn-text">makeup expired {fmt(g.until)}</span>
                    : <span className="ok">makeup open{g.until ? ` until ${fmt(g.until)}` : ''}</span>}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="link" onClick={() => grant(m.email)}>{g ? 'Update due date' : 'Allow makeup'}</button>
                    {g && <button className="link danger" onClick={() => revoke(m.email)}>revoke</button>}
                  </td>
                </tr>
              )
            })}
            {(d.makeups || []).filter((g) => done.has(g.email)).map((g) => (
              <tr key={g.email}><td>{nameOf[g.email] || g.email}</td><td className="ok">makeup submitted ✓</td><td /></tr>
            ))}
          </tbody></table>
          <p className="muted small">A student with an open makeup sees the iRAT the next time they open this activity. Until they submit,
            they can't see the answer key or join team answers. Their team score is unaffected.</p>
          {err && <p className="error">{err}</p>}
        </div>
      )}
    </div>
  )
}

/** Questions × teams grid, sorted so the most-missed questions come first. */
function ReviewGrid({ d, reload }) {
  const { a, questions, teams, grid, keys, irat } = d
  const [sortMissed, setSortMissed] = useState(true)
  const [open, setOpen] = useState(null)
  const cell = (qid, tid) => grid.find((g) => g.question_id === qid && g.team_id === tid)
  const stats = questions.map((x) => {
    const cells = teams.map((t) => cell(x.id, t.id)).filter(Boolean)
    const answered = cells.filter((c) => c.solved)
    const missed = answered.filter((c) => (a.feedback === 'simultaneous' ? c.first_choice !== c.correct : c.tries > 1)).length
    const rs = irat.filter((r) => r.question_id === x.id)
    const iratPct = rs.length ? rs.reduce((s, r) => s + (r.allocation[keys[x.id]] || 0), 0) / (rs.length * x.options.length) : null
    const teamPct = answered.length ? answered.reduce((s, c) => s + c.points, 0) / answered.reduce((s, c) => s + c.max_points, 0) : null
    return { x, missed, answered: answered.length, iratPct, teamPct }
  })
  const rows = sortMissed ? [...stats].sort((p, r) => r.missed - p.missed || (p.teamPct ?? 1) - (r.teamPct ?? 1)) : stats
  const finished = teams.filter((t) => questions.every((x) => cell(x.id, t.id)?.solved)).length
  const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`)

  return (
    <div className="card">
      <div className="inline">
        <h3>{a.kind === 'rat' ? 'tRAT' : 'Team'} results — {finished} of {teams.length} teams finished</h3>
        <span className="spacer" />
        <label className="check small"><input type="checkbox" checked={sortMissed} onChange={(e) => setSortMissed(e.target.checked)} /> Most-missed first</label>
      </div>
      <div className="scroll-x">
        <table className="tbl grid-tbl">
          <thead><tr><th>Q</th><th>Key</th>{a.kind === 'rat' && <th title="Average share of iRAT points on the right answer">iRAT</th>}<th title="Team points earned / possible">Team</th><th>Missed by</th>
            {teams.map((t) => <th key={t.id} className="small">{t.name}</th>)}</tr></thead>
          <tbody>
            {rows.map(({ x, missed, answered, iratPct, teamPct }) => (
              <tr key={x.id} className={open === x.id ? 'sel' : ''} onClick={() => setOpen(open === x.id ? null : x.id)}>
                <td><b>{x.position}</b></td>
                <td>{x.kind !== 'mc' && x.kind ? <span className="muted small">{x.kind}</span> : keys[x.id] != null ? letter(keys[x.id]) : '?'}</td>
                {a.kind === 'rat' && <td>{pct(iratPct)}</td>}
                <td>{pct(teamPct)}</td>
                <td>{missed ? <b className="warn-text">{missed}/{answered}</b> : <span className="muted">0/{answered}</span>}</td>
                {teams.map((t) => {
                  const c = cell(x.id, t.id)
                  if (!c || (!c.solved && !c.tries)) return <td key={t.id} className="c-empty">·</td>
                  if (x.kind === 'open' || x.kind === 'model') return <td key={t.id} className="c-full" title="Answer submitted">✓</td>
                  const label = a.feedback === 'simultaneous' ? letter(c.first_choice) : `${c.points}`
                  const cls = !c.solved ? 'c-work' : c.points === c.max_points ? 'c-full' : c.points > 0 ? 'c-part' : 'c-zero'
                  return <td key={t.id} className={cls} title={`${c.tries} tries${c.burns ? ` · ${c.burns} burn` : ''}${c.appeal_status ? ` · appeal ${c.appeal_status}` : ''}`}>
                    {label}{c.burns > 0 && '🔥'}{c.appeal_status === 'approved' && '✓'}
                  </td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">Click a question to see how teams and individuals answered. Cells show team points ({a.feedback === 'simultaneous' ? 'locked letter' : 'options − misses'}); 🔥 = burning question.</p>
      {open && <QuestionDetail d={d} question={questions.find((x) => x.id === open)} reload={reload} />}
    </div>
  )
}

function QuestionDetail({ d, question, reload }) {
  const { teams, grid, keys, irat, a } = d
  if (question.kind === 'open' || question.kind === 'model') {
    const reset = async (tid) => {
      if (!confirm(`Erase this team's submitted ${question.kind === 'model' ? 'model' : 'answer'} so they can redo it?`)) return
      await rpc('reset_team_question', { p_question: question.id, p_team: tid }); reload()
    }
    return (
      <div className="detail">
        <div className="inline-stem"><b>{question.position}.</b> <RichStem stem={question.stem} imgClass="q-img small-img" /></div>
        {question.model_answer && <div className="small ok"><b>Model answer:</b> <RichStem stem={question.model_answer} imgClass="q-img small-img" /></div>}
        {teams.map((t) => {
          if (question.kind === 'model') {
            const m = d.teamModels.find((x) => x.question_id === question.id && x.team_id === t.id)
            return (
              <div key={t.id} className="open-row small">
                <b>{t.name}:</b> {m ? <>
                  <ModelResult result={m.result} compact />
                  <button className="link" onClick={() => openInModeler(m.model, `${t.name} model`)}>open in modeler ↗</button>{' '}
                  <button className="link danger" onClick={() => reset(t.id)}>reset</button></> : <span className="muted">no model yet</span>}
              </div>
            )
          }
          const ans = d.openAnswers.find((x) => x.question_id === question.id && x.team_id === t.id)
          return (
            <div key={t.id} className="open-row small">
              <b>{t.name}:</b> {ans ? <span style={{ whiteSpace: 'pre-wrap' }}>{ans.body}</span> : <span className="muted">no answer yet</span>}
              {ans && <button className="link danger" onClick={() => reset(t.id)}>reset</button>}
            </div>
          )
        })}
      </div>
    )
  }
  const k = keys[question.id]
  const cells = grid.filter((g) => g.question_id === question.id)
  const first = question.options.map((_, i) => cells.filter((c) => c.first_choice === i).length)
  const rs = irat.filter((r) => r.question_id === question.id)
  const pts = question.options.map((_, i) => rs.reduce((s, r) => s + (r.allocation[i] || 0), 0))
  const totalPts = pts.reduce((s, v) => s + v, 0) || 1
  const reset = async (tid) => {
    if (!confirm('Erase this team\'s answers for this question so they can redo it?')) return
    await rpc('reset_team_question', { p_question: question.id, p_team: tid }); reload()
  }
  return (
    <div className="detail">
      <div className="inline-stem"><b>{question.position}.</b> <RichStem stem={question.stem} imgClass="q-img small-img" /></div>
      <table className="tbl small">
        <thead><tr><th /><th>Option</th>{a.kind === 'rat' && <th>iRAT points</th>}<th>Teams' first choice</th></tr></thead>
        <tbody>
          {question.options.map((o, i) => (
            <tr key={i} className={i === k ? 'right' : ''}>
              <td><b>{letter(i)}</b></td><td>{o}</td>
              {a.kind === 'rat' && <td><Bar v={pts[i] / totalPts} /> {Math.round((100 * pts[i]) / totalPts)}%</td>}
              <td><Bar v={cells.length ? first[i] / cells.length : 0} /> {first[i]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="chips">
        {teams.map((t) => {
          const c = cells.find((x) => x.team_id === t.id)
          return c?.tries ? <span key={t.id} className="chip small">{t.name}: {c.tries} tr{c.tries === 1 ? 'y' : 'ies'}
            <button className="link danger" onClick={() => reset(t.id)}>reset</button></span> : null
        })}
      </div>
    </div>
  )
}

const Bar = ({ v }) => <span className="minibar"><span style={{ width: `${Math.round(v * 100)}%` }} /></span>

function AppealQueue({ d, reload }) {
  const { appeals, teams, questions, keys } = d
  const teamName = Object.fromEntries(teams.map((t) => [t.id, t.name]))
  const qById = Object.fromEntries(questions.map((x) => [x.id, x]))
  const list = appeals.filter((x) => x.status !== 'draft')
    .sort((p, r) => (p.status === 'submitted' ? -1 : 1) - (r.status === 'submitted' ? -1 : 1) || qById[p.question_id].position - qById[r.question_id].position)
  const [notes, setNotes] = useState({})
  if (!list.length) return <div className="card"><h3>Appeals</h3><p className="muted">No appeals submitted yet.</p></div>
  const act = async (x, status) => {
    await rpc('review_appeal', { p_question: x.question_id, p_team: x.team_id, p_status: status, p_note: notes[x.question_id + x.team_id] ?? x.instructor_note ?? null })
    reload()
  }
  return (
    <div className="card">
      <h3>Appeals ({list.filter((x) => x.status === 'submitted').length} waiting)</h3>
      {list.map((x) => {
        const qq = qById[x.question_id]
        const g = d.grid.find((c) => c.question_id === x.question_id && c.team_id === x.team_id)
        return (
          <div key={x.question_id + x.team_id} className={`appeal-review s-${x.status}`}>
            <div className="small muted">Q{qq.position} · {teamName[x.team_id]} · key {letter(keys[qq.id])} · team tried {(g?.tries ?? 0)}x · submitted by {x.updated_by}</div>
            <div className="small"><i>{plainStem(qq.stem)}</i></div>
            <p>{x.body}</p>
            <div className="inline">
              <input placeholder="Note to team (optional)" defaultValue={x.instructor_note || ''}
                onChange={(e) => setNotes({ ...notes, [x.question_id + x.team_id]: e.target.value })} />
              <button className={x.status === 'approved' ? 'on' : ''} onClick={() => act(x, 'approved')}>Approve</button>
              <button className={x.status === 'denied' ? 'on' : ''} onClick={() => act(x, 'denied')}>Deny</button>
              {x.status !== 'submitted' && <button className="link" onClick={() => act(x, 'submitted')}>undo</button>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Scores({ d }) {
  const { a } = d
  const [rows] = useLoad(() => rpc('assessment_scores', { p_assessment: a.id }), [a.id, d.grid, d.subs.length, d.appeals])
  if (!rows) return null
  const isRat = a.kind === 'rat'
  const exportCsv = () => downloadCsv(`${a.title} scores.csv`, [
    ['Name', 'Email', 'Team', ...(isRat ? ['iRAT', 'iRAT max', 'tRAT', 'tRAT max', 'Total', 'Total max'] : ['Team score', 'Max'])],
    ...rows.map((r) => [r.name, r.email, r.team_name || '',
      ...(isRat ? [r.irat, r.irat_max, r.team_score ?? 0, r.team_max, (r.irat || 0) + (r.team_score || 0), (r.irat_max || 0) + (r.team_max || 0)] : [r.team_score ?? 0, r.team_max])]),
  ])
  return (
    <details className="card">
      <summary>Student scores <button className="link" onClick={(e) => { e.preventDefault(); exportCsv() }}>Download CSV</button></summary>
      <table className="tbl small">
        <thead><tr><th>Name</th><th>Team</th>{isRat && <th>iRAT</th>}<th>{isRat ? 'tRAT' : 'Team'}</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.email}><td>{r.name}</td><td>{r.team_name}</td>
            {isRat && <td>{r.irat_submitted ? `${r.irat}/${r.irat_max}` : <span className="muted">not submitted</span>}</td>}
            <td>{r.team_score ?? 0}/{r.team_max}</td></tr>
        ))}</tbody>
      </table>
    </details>
  )
}

/** Peer ratings for this activity: completion, averages per student, and every comment (instructor view). */
function PeerPanel({ d }) {
  const { a } = d
  const [data, err] = useLoad(async () => {
    const [summary, reviews] = await Promise.all([
      rpc('peer_summary', { p_course: a.course_id, p_assessment: a.id }),
      q(supabase.from('peer_reviews').select('*').eq('assessment_id', a.id)),
    ])
    return { summary, reviews }
  }, [a.id, d.grid])
  const [open, setOpen] = useState(null)
  if (err) return <p className="error">{err}</p>
  if (!data) return null
  const name = Object.fromEntries(d.roster.map((r) => [r.email, r.name]))
  const submitted = new Set(data.reviews.map((r) => r.reviewer))
  const low = (v) => v != null && Number(v) < 3
  const exportCsv = () => downloadCsv(`${a.title} peer evaluation.csv`, [
    ['Reviewer', 'Reviewer email', 'Reviewee', 'Reviewee email', 'Prepared', 'Contributed', 'Comment to teammate', 'Private comment'],
    ...data.reviews.map((r) => [name[r.reviewer], r.reviewer, name[r.reviewee], r.reviewee, r.prepared, r.contributed, r.comment_peer, r.comment_instructor]),
  ])
  return (
    <details className="card" open>
      <summary>Peer evaluation — {submitted.size} of {d.roster.length} submitted{' '}
        <button className="link" onClick={(e) => { e.preventDefault(); exportCsv() }}>Download CSV</button></summary>
      <table className="tbl small">
        <thead><tr><th>Student</th><th>Team</th><th>Prepared</th><th>Contributed</th><th>Ratings</th><th>Submitted own?</th><th /></tr></thead>
        <tbody>{data.summary.map((s) => {
          const mine = data.reviews.filter((r) => r.reviewee === s.email)
          return (
            <Fragment key={s.email}>
              <tr className={low(s.prepared) || low(s.contributed) ? 'flag' : ''}>
                <td>{s.name}</td><td>{s.team_name}</td>
                <td>{s.prepared ?? '—'}</td><td>{s.contributed ?? '—'}</td><td>{s.received}</td>
                <td>{submitted.has(s.email) ? '✓' : <span className="muted">no</span>}</td>
                <td>{mine.some((r) => r.comment_peer || r.comment_instructor) &&
                  <button className="link small" onClick={() => setOpen(open === s.email ? null : s.email)}>comments</button>}</td>
              </tr>
              {open === s.email && (
                <tr><td colSpan={7}>
                  {mine.filter((r) => r.comment_peer || r.comment_instructor).map((r) => (
                    <div key={r.reviewer} className="small peer-comment">
                      <b>{name[r.reviewer]}</b> ({r.prepared}/{r.contributed})
                      {r.comment_peer && <> · to teammate: “{r.comment_peer}”</>}
                      {r.comment_instructor && <> · <i>private:</i> “{r.comment_instructor}”</>}
                    </div>
                  ))}
                </td></tr>
              )}
            </Fragment>
          )
        })}</tbody>
      </table>
      <p className="muted small">Rows highlighted where a student averages under 3. Students see only their own averages and
        anonymous "to teammate" comments (on their course page, once 2+ teammates have rated them), while "Release peer feedback" is ticked.</p>
    </details>
  )
}
