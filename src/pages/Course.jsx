import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase, q } from '../lib/supabase'
import { useLive, useLoad } from '../lib/hooks'
import { useAuth } from '../lib/auth'
import Roster from './Roster'
import { rpc } from '../lib/supabase'
import { downloadCsv } from '../lib/format'
import { exportCourse } from '../lib/exportCourse'

export const STATUS_LABEL = {
  draft: 'Draft', irat: 'iRAT open', trat: 'tRAT open', open: 'Open', closed: 'Closed',
}

export default function Course() {
  const { courseId } = useParams()
  const { email } = useAuth()
  const [data, err] = useLoad(async () => {
    if (!email) return undefined
    const course = (await q(supabase.from('courses').select('*').eq('id', courseId)))[0]
    const teach = (await q(supabase.from('course_instructors').select('email').eq('course_id', courseId).eq('email', email))).length > 0
    return { course, teach }
  }, [courseId, email])
  if (err) return <p className="error">{err}</p>
  if (!data) return <p className="muted">Loading…</p>
  if (!data.course) return <p>Course not found, or you're not on its roster.</p>
  return (
    <div>
      <div className="crumbs"><Link to="/">Courses</Link></div>
      <h1>{data.course.name} <span className="muted small">{data.course.term}</span>
        {data.course.archived_at && <span className="status s-closed" style={{ marginLeft: '.6rem' }}>Archived</span>}</h1>
      {data.teach ? <InstructorCourse course={data.course} /> : <StudentCourse course={data.course} />}
    </div>
  )
}

function StudentCourse({ course }) {
  const { email } = useAuth()
  const [data, , reload] = useLoad(async () => {
    const me = (await q(supabase.from('enrollments').select('team_id, teams(name)').eq('course_id', course.id).eq('email', email)))[0]
    const list = await q(supabase.from('assessments').select('*').eq('course_id', course.id).order('position').order('created_at'))
    const [mk, subs, myPeer] = await Promise.all([
      q(supabase.from('irat_makeups').select('assessment_id, until').eq('email', email)).catch(() => []),
      q(supabase.from('irat_submissions').select('assessment_id').eq('email', email)),
      q(supabase.from('peer_reviews').select('assessment_id').eq('reviewer', email)).catch(() => []),
    ])
    const peerDone = new Set(myPeer.map((x) => x.assessment_id))
    const decided = me?.team_id
      ? await q(supabase.from('appeals').select('status, questions(assessment_id)').eq('team_id', me.team_id).neq('status', 'draft')).catch(() => [])
      : []
    const appealState = {}
    for (const ap of decided) {
      const aid = ap.questions?.assessment_id; if (!aid) continue
      const cur = appealState[aid]
      // approved beats denied beats submitted, for the badge
      const rank = { submitted: 1, denied: 2, approved: 3 }
      if (!cur || rank[ap.status] > rank[cur]) appealState[aid] = ap.status
    }
    const done = new Set(subs.map((x) => x.assessment_id))
    const makeups = new Set(mk.filter((m) => !done.has(m.assessment_id) && (!m.until || new Date(m.until) > new Date())).map((m) => m.assessment_id))
    return { team: me?.teams?.name, list, makeups, appealState, peerDone }
  }, [course.id])
  useLive('student-course', [{ table: 'assessments', filter: `course_id=eq.${course.id}` }], reload)
  if (!data) return null
  return (
    <>
      <p className="muted">Your team: <b>{data.team || 'not assigned yet'}</b></p>
      <MyPeerFeedback course={course} />
      <div className="list">
        {data.list.length === 0 && <p className="muted">Nothing is open yet.</p>}
        {data.list.map((a) => (
          <Link key={a.id} to={`/a/${a.id}`} className={`card list-item ${a.status !== 'closed' || data.makeups.has(a.id) ? 'live' : ''}`}>
            <span>{a.title}{data.makeups.has(a.id) && <span className="badge makeup">Makeup iRAT open</span>}
              {a.peer_eval && a.peer_open && !data.peerDone.has(a.id) && <span className="badge peer-open">Peer evaluation open</span>}
              {data.appealState[a.id] && <span className={`badge appeal-${data.appealState[a.id]}`}>
                {data.appealState[a.id] === 'approved' ? 'Appeal approved ✓' : data.appealState[a.id] === 'denied' ? 'Appeal decided' : 'Appeal under review'}</span>}</span>
            <span className="muted small">{a.kind === 'rat' ? 'Readiness assurance' : a.kind === 'hw' ? 'Homework' : 'Application exercise'}</span>
            <span className={`status s-${a.status}`}>{STATUS_LABEL[a.status]}</span>
          </Link>
        ))}
      </div>
    </>
  )
}

function InstructorCourse({ course }) {
  const [tab, setTab] = useState('activities')
  const [exporting, setExporting] = useState(null)
  const doExport = async () => {
    try { await exportCourse(course, (m) => setExporting(`Exporting ${m}…`)); setExporting(null) }
    catch (x) { setExporting(`Export failed: ${x.message}`) }
  }
  return (
    <>
      <div className="inline export-bar">
        <span className="spacer" />
        {exporting && <span className="muted small">{exporting}</span>}
        <button onClick={doExport} disabled={exporting?.startsWith('Exporting')}>⬇ Export course data</button>
      </div>
      <nav className="tabs">
        {[['activities', 'Activities'], ['roster', 'Roster & teams'], ['peer', 'Peer evaluations'], ['instructors', 'Instructors & settings']].map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>
      {tab === 'activities' && <Activities course={course} />}
      {tab === 'roster' && <Roster course={course} />}
      {tab === 'peer' && <PeerOverview course={course} />}
      {tab === 'instructors' && <><RenameCourse course={course} /><Instructors course={course} /><ArchiveCourse course={course} />{course.archived_at && <DeleteCourse course={course} />}</>}
    </>
  )
}

function Activities({ course }) {
  const nav = useNavigate()
  const [list, err, reload] = useLoad(
    () => q(supabase.from('assessments').select('*, questions(count)').eq('course_id', course.id).order('position').order('created_at')),
    [course.id])
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState('rat')
  const [feedback, setFeedback] = useState('immediate')
  const [msg, setMsg] = useState(null)

  const create = async (e) => {
    e.preventDefault()
    try {
      const row = await q(supabase.from('assessments').insert({
        course_id: course.id, title, kind, feedback: kind === 'rat' ? 'immediate' : feedback,
        position: (list?.length || 0) + 1,
      }).select().single())
      nav(`/i/${row.id}`)
    } catch (x) { setMsg(x.message) }
  }

  return (
    <>
      {err && <p className="error">{err}</p>}
      <div className="list">
        {list?.filter((a) => !a.archived_at).map((a) => (
          <Link key={a.id} to={`/i/${a.id}`} className="card list-item">
            <span>{a.title}</span>
            <span className="muted small">
              {a.kind === 'rat' ? 'RAT (iRAT + tRAT)' : a.kind === 'hw' ? 'Homework in the modeler' : `Application exercise · ${a.feedback === 'simultaneous' ? 'simultaneous report' : 'scratch-off'}`}
              {' · '}{a.questions?.[0]?.count ?? 0} {a.kind === 'hw' ? 'problems' : 'questions'}
            </span>
            <span className={`status s-${a.status}`}>{STATUS_LABEL[a.status]}</span>
          </Link>
        ))}
      </div>
      {list?.some((a) => a.archived_at) && (
        <details className="card archived">
          <summary>Archived activities ({list.filter((a) => a.archived_at).length})</summary>
          <div className="list">
            {list.filter((a) => a.archived_at).map((a) => (
              <Link key={a.id} to={`/i/${a.id}`} className="list-item">
                <span>{a.title}</span><span className="muted small">archived {new Date(a.archived_at).toLocaleDateString()}</span>
                <span className="status s-closed">Archived</span>
              </Link>
            ))}
          </div>
          <p className="muted small">Open one to restore it or delete it permanently.</p>
        </details>
      )}
      <form className="card row-form" onSubmit={create}>
        <h3>New activity</h3>
        <input placeholder="Title, e.g. Chapter 3 RAT" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="rat">Readiness assurance test (iRAT → tRAT)</option>
          <option value="ae">Application exercise (team)</option>
          <option value="hw">Homework in the optimization modeler (individual)</option>
        </select>
        {kind === 'ae' && (
          <select value={feedback} onChange={(e) => setFeedback(e.target.value)}>
            <option value="immediate">Scratch-off: retry until correct, lose a point per miss</option>
            <option value="simultaneous">Simultaneous report: one locked answer, you reveal</option>
          </select>
        )}
        <button className="primary">Create</button>
        {msg && <p className="error">{msg}</p>}
      </form>
    </>
  )
}

function RenameCourse({ course }) {
  const [f, setF] = useState({ name: course.name, term: course.term || '' })
  const [msg, setMsg] = useState(null)
  return (
    <form className="card inline" onSubmit={async (e) => {
      e.preventDefault()
      try { await q(supabase.from('courses').update({ name: f.name.trim(), term: f.term.trim() || null }).eq('id', course.id)); location.reload() }
      catch (x) { setMsg(x.message) }
    }}>
      <h3 style={{ width: '100%' }}>Course name</h3>
      <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required style={{ flex: 1 }} />
      <input value={f.term} placeholder="Term" onChange={(e) => setF({ ...f, term: e.target.value })} />
      <button disabled={f.name === course.name && f.term === (course.term || '')}>Save</button>
      {msg && <span className="error">{msg}</span>}
    </form>
  )
}

function ArchiveCourse({ course }) {
  const [err, setErr] = useState(null)
  const set = async (archived_at, msg) => {
    if (msg && !confirm(msg)) return
    try { await q(supabase.from('courses').update({ archived_at }).eq('id', course.id)); location.reload() }
    catch (x) { setErr(x.message) }
  }
  return (
    <div className="card">
      <h3>{course.archived_at ? 'This course is archived' : 'Archive this course'}</h3>
      <p className="muted small">{course.archived_at
        ? 'Students can\'t see it. Everything is kept. Restore it to reopen it, or delete it permanently below.'
        : 'Hides the course and all its activities from students at the end of a term. Everything is kept and you can restore it any time.'}</p>
      {course.archived_at
        ? <button onClick={() => set(null)}>Restore course</button>
        : <button onClick={() => set(new Date().toISOString(), `Archive "${course.name}"? Students will no longer see it.`)}>Archive course</button>}
      {err && <p className="error">{err}</p>}
    </div>
  )
}

function DeleteCourse({ course }) {
  const nav = useNavigate()
  const [err, setErr] = useState(null)
  const remove = async () => {
    const typed = prompt(`Delete the course "${course.name}"?\n\nThis permanently removes its roster, teams, activities, ` +
      'answers, scores, appeals, notepads and peer ratings. Export the course data first if you might need it.\n\n' +
      `Type the course name exactly to confirm:`)
    if (typed == null) return
    if (typed.trim() !== course.name.trim()) { setErr('The name didn\'t match, so nothing was deleted.'); return }
    try {
      const rows = await q(supabase.from('courses').delete().eq('id', course.id).select('id'))
      if (!rows.length) throw new Error('Not deleted — only an instructor of this course can delete it.')
      nav('/')
    } catch (x) { setErr(x.message) }
  }
  return (
    <div className="card danger-zone">
      <h3>Delete this course</h3>
      <p className="muted small">Permanently removes the course and everything in it. Use “Export course data” first if you want a copy.</p>
      <button className="danger" onClick={remove}>Delete course…</button>
      {err && <p className="error">{err}</p>}
    </div>
  )
}

function Instructors({ course }) {
  const { email: me } = useAuth()
  const nav = useNavigate()
  const [list, err, reload] = useLoad(() => q(supabase.from('course_instructors').select('*').eq('course_id', course.id).order('email')), [course.id])
  const [email, setEmail] = useState('')
  const [msg, setMsg] = useState(null)
  const remove = async (who) => {
    setMsg(null)
    if (list.length <= 1) { setMsg('A course needs at least one instructor. Add someone else before removing this one.'); return }
    const self = who === me
    if (!confirm(self
      ? 'Remove yourself as an instructor? You will lose access to this course unless another instructor adds you back.'
      : `Remove ${who} as an instructor? They will no longer be able to see or run this course.`)) return
    try {
      const rows = await q(supabase.from('course_instructors').delete().eq('course_id', course.id).eq('email', who).select('email'))
      if (!rows.length) throw new Error('Not removed.')
      if (self) nav('/'); else reload()
    } catch (x) { setMsg(x.message) }
  }
  return (
    <div className="card">
      <h3>Instructors</h3>
      <p className="muted small">Co-instructors and TAs listed here can run activities, see all student work and review appeals.</p>
      <table className="tbl small"><tbody>
        {list?.map((i) => (
          <tr key={i.email}>
            <td>{i.email}{i.email === me && <span className="muted"> (you)</span>}</td>
            <td style={{ textAlign: 'right' }}>
              <button className="link danger" disabled={list.length <= 1} onClick={() => remove(i.email)}>remove</button>
            </td>
          </tr>
        ))}
      </tbody></table>
      <form className="inline" onSubmit={async (e) => {
        e.preventDefault(); setMsg(null)
        try { await q(supabase.from('course_instructors').insert({ course_id: course.id, email: email.trim().toLowerCase() })); setEmail(''); reload() }
        catch (x) { setMsg(/duplicate/.test(x.message) ? 'That person is already an instructor.' : x.message) }
      }}>
        <input type="email" placeholder="colleague@byui.edu" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <button>Add instructor</button>
      </form>
      {(msg || err) && <p className="error">{msg || err}</p>}
    </div>
  )
}

/** Course-wide peer ratings across every activity. */
function PeerOverview({ course }) {
  const [rows, err] = useLoad(() => rpc('peer_summary', { p_course: course.id, p_assessment: null }), [course.id])
  if (err) return <p className="error">{err}</p>
  if (!rows) return <p className="muted">Loading…</p>
  const low = (v) => v != null && Number(v) < 3
  return (
    <div className="card">
      <div className="inline">
        <h3>Peer ratings across all activities</h3><span className="spacer" />
        <button className="link" onClick={() => downloadCsv(`${course.name} peer summary.csv`,
          [['Name', 'Email', 'Team', 'Avg prepared', 'Avg contributed', 'Ratings received', 'Evaluations submitted', 'Evaluations expected'],
            ...rows.map((r) => [r.name, r.email, r.team_name || '', r.prepared, r.contributed, r.received, r.given, r.expected])])}>Download CSV</button>
      </div>
      <table className="tbl small">
        <thead><tr><th>Student</th><th>Team</th><th>Prepared</th><th>Contributed</th><th>Ratings received</th><th>Completed</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.email} className={low(r.prepared) || low(r.contributed) ? 'flag' : ''}>
            <td>{r.name}</td><td>{r.team_name}</td><td>{r.prepared ?? '—'}</td><td>{r.contributed ?? '—'}</td>
            <td>{r.received}</td><td>{r.given} / {r.expected}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="muted small">Averages are 1–5 across every activity with peer evaluation turned on. Open an activity to see its comments.</p>
    </div>
  )
}

/** A student's own peer ratings across the course (anonymous; details once 2+ teammates have rated them). */
function MyPeerFeedback({ course }) {
  const [rows] = useLoad(() => rpc('my_peer_summary', { p_course: course.id }).catch(() => null), [course.id])
  const [open, setOpen] = useState(false)
  if (!rows || rows.length === 0) return null
  const shown = rows.filter((r) => r.prepared != null)
  const avg = (k) => {
    const tot = shown.reduce((s, r) => s + Number(r[k]) * r.n, 0), n = shown.reduce((s, r) => s + r.n, 0)
    return n ? (tot / n).toFixed(1) : '—'
  }
  return (
    <div className="card peer-mine">
      <div className="inline">
        <h3 style={{ margin: 0 }}>Your peer feedback</h3>
        <span className="spacer" />
        <span>Came prepared <b>{avg('prepared')}</b>/5</span>
        <span>Contributed <b>{avg('contributed')}</b>/5</span>
        <button className="link small" onClick={() => setOpen(!open)}>{open ? 'Hide details' : 'Details & comments'}</button>
      </div>
      {open && (
        <div className="peer-mine-list">
          {rows.map((r) => (
            <div key={r.assessment_id} className="peer-mine-row">
              <div className="inline">
                <b>{r.title}</b><span className="spacer" />
                {r.prepared != null
                  ? <span className="small">Prepared {r.prepared} · Contributed {r.contributed} <span className="muted">({r.n} ratings)</span></span>
                  : <span className="muted small">Shown once at least 2 teammates have rated you</span>}
              </div>
              {r.comments.length > 0 && <ul className="small">{r.comments.map((c, i) => <li key={i}>“{c}”</li>)}</ul>}
            </div>
          ))}
          <p className="muted small">Ratings are 1–5 from your teammates. You never see who said what. Averages include only activities with 2+ ratings.</p>
        </div>
      )}
    </div>
  )
}
