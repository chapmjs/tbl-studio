import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase, q, rpc } from '../lib/supabase'
import { useLoad } from '../lib/hooks'
import { useAuth } from '../lib/auth'

export default function Home() {
  const { profile, email } = useAuth()
  const [data, err] = useLoad(async () => {
    const courses = await q(supabase.from('courses').select('*').order('created_at', { ascending: false }))
    const mine = await q(supabase.from('course_instructors').select('course_id').eq('email', email))
    const teach = new Set(mine.map((m) => m.course_id))
    return courses.map((c) => ({ ...c, teach: teach.has(c.id) }))
  }, [email])

  return (
    <div>
      <h1>Your courses</h1>
      {err && <p className="error">{err}</p>}
      {data && data.length === 0 && (
        <div className="card">
          <p>You're not on any course roster yet.</p>
          <p className="muted small">Signed in as <b>{email}</b>. If your instructor added you under a different email, ask them to update the roster.</p>
        </div>
      )}
      <div className="grid">
        {data?.filter((c) => !c.archived_at).map((c) => (
          <Link key={c.id} to={`/c/${c.id}`} className="card tile">
            <div className="tile-title">{c.name}</div>
            <div className="muted small">{c.term}{c.teach && <span className="badge">Instructor</span>}</div>
          </Link>
        ))}
      </div>
      {data?.some((c) => c.archived_at) && (
        <details className="archived" style={{ marginTop: '1rem' }}>
          <summary className="muted">Archived courses ({data.filter((c) => c.archived_at).length})</summary>
          <div className="grid" style={{ marginTop: '.6rem' }}>
            {data.filter((c) => c.archived_at).map((c) => (
              <Link key={c.id} to={`/c/${c.id}`} className="card tile muted">
                <div className="tile-title">{c.name}</div><div className="small">{c.term} · archived</div>
              </Link>
            ))}
          </div>
        </details>
      )}
      {profile?.can_create_courses && <NewCourse />}
    </div>
  )
}

function NewCourse() {
  const nav = useNavigate()
  const [name, setName] = useState('')
  const [term, setTerm] = useState('')
  const [err, setErr] = useState(null)
  return (
    <form className="card row-form" onSubmit={async (e) => {
      e.preventDefault()
      try { const id = await rpc('create_course', { p_name: name, p_term: term }); nav(`/c/${id}`) }
      catch (x) { setErr(x.message) }
    }}>
      <h3>New course</h3>
      <input placeholder="Course name, e.g. SCM 461 Section 2" value={name} onChange={(e) => setName(e.target.value)} required />
      <input placeholder="Term, e.g. Winter 2027" value={term} onChange={(e) => setTerm(e.target.value)} />
      <button className="primary">Create</button>
      {err && <p className="error">{err}</p>}
    </form>
  )
}
