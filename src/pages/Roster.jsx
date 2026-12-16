import { useState } from 'react'
import Papa from 'papaparse'
import { supabase, q } from '../lib/supabase'
import { useLoad } from '../lib/hooks'
import { mapRosterRows, downloadCsv } from '../lib/format'

export default function Roster({ course }) {
  const [data, err, reload] = useLoad(async () => {
    const [people, teams, logins, instr] = await Promise.all([
      q(supabase.from('enrollments').select('*').eq('course_id', course.id).order('name')),
      q(supabase.from('teams').select('*').eq('course_id', course.id).order('name')),
      q(supabase.from('logins').select('*').order('last_seen', { ascending: false }).limit(500)),
      q(supabase.from('course_instructors').select('email').eq('course_id', course.id)),
    ])
    return { people, teams, logins, instructors: new Set(instr.map((i) => i.email)) }
  }, [course.id])
  const [preview, setPreview] = useState(null)
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  if (!data) return err ? <p className="error">{err}</p> : <p className="muted">Loading…</p>
  const seen = new Set(data.logins.map((l) => l.email))
  const enrolled = new Set(data.people.map((p) => p.email))
  const teamName = Object.fromEntries(data.teams.map((t) => [t.id, t.name]))
  const recentStrangers = data.logins.filter((l) => !enrolled.has(l.email) && !data.instructors.has(l.email) && Date.now() - new Date(l.last_seen) < 14 * 864e5)

  const onFile = (file) => {
    Papa.parse(file, {
      header: true, skipEmptyLines: true,
      complete: (res) => {
        const { people, error } = mapRosterRows(res.data)
        setMsg(error); setPreview(error ? null : { people, removeMissing: false })
      },
    })
  }

  const doImport = async () => {
    setBusy(true); setMsg(null)
    try {
      const names = [...new Set(preview.people.map((p) => p.team).filter(Boolean))]
      const existing = Object.fromEntries(data.teams.map((t) => [t.name, t.id]))
      const missing = names.filter((n) => !existing[n])
      if (missing.length) {
        const made = await q(supabase.from('teams').insert(missing.map((name) => ({ course_id: course.id, name }))).select())
        made.forEach((t) => { existing[t.name] = t.id })
      }
      const withTeam = preview.people.filter((p) => p.team).map((p) => ({ course_id: course.id, email: p.email, name: p.name, team_id: existing[p.team] }))
      const noTeam = preview.people.filter((p) => !p.team).map((p) => ({ course_id: course.id, email: p.email, name: p.name }))
      if (withTeam.length) await q(supabase.from('enrollments').upsert(withTeam, { onConflict: 'course_id,email' }))
      if (noTeam.length) await q(supabase.from('enrollments').upsert(noTeam, { onConflict: 'course_id,email', defaultToNull: false }))
      if (preview.removeMissing) {
        const keep = new Set(preview.people.map((p) => p.email))
        const drop = data.people.filter((p) => !keep.has(p.email)).map((p) => p.email)
        if (drop.length) await q(supabase.from('enrollments').delete().eq('course_id', course.id).in('email', drop))
      }
      setPreview(null); setMsg(`Imported ${preview.people.length} students.`); reload()
    } catch (x) { setMsg(x.message) } finally { setBusy(false) }
  }

  const setTeam = async (email, team_id) => {
    await q(supabase.from('enrollments').update({ team_id: team_id || null }).eq('course_id', course.id).eq('email', email)); reload()
  }
  const remove = async (email) => {
    if (!confirm(`Remove ${email} from this course?`)) return
    await q(supabase.from('enrollments').delete().eq('course_id', course.id).eq('email', email)); reload()
  }

  return (
    <>
      <div className="card">
        <h3>Import roster</h3>
        <p className="muted small">
          A CSV with columns <code>name, email, team</code> (any order; a Canvas export works if it has an email or
          SIS Login ID column). Re-importing updates names and teams; students already here keep their work.
        </p>
        <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files[0] && onFile(e.target.files[0])} />
        <button className="link" onClick={() => downloadCsv('roster-template.csv', [['name', 'email', 'team'], ['Jane Doe', 'jdoe@byui.edu', 'Team 1']])}>
          Download a template
        </button>
        {preview && (
          <div className="preview">
            <p><b>{preview.people.length}</b> students, <b>{new Set(preview.people.map((p) => p.team).filter(Boolean)).size}</b> teams found.</p>
            <table className="tbl small"><tbody>
              {preview.people.slice(0, 8).map((p) => <tr key={p.email}><td>{p.name}</td><td>{p.email}</td><td>{p.team || <i className="muted">no team</i>}</td></tr>)}
            </tbody></table>
            {preview.people.length > 8 && <p className="muted small">…and {preview.people.length - 8} more</p>}
            <label className="check"><input type="checkbox" checked={preview.removeMissing}
              onChange={(e) => setPreview({ ...preview, removeMissing: e.target.checked })} /> Remove students who aren't in this file</label>
            <button className="primary" disabled={busy} onClick={doImport}>Import</button>
            <button className="link" onClick={() => setPreview(null)}>Cancel</button>
          </div>
        )}
        {msg && <p className={msg.startsWith('Imported') ? 'ok' : 'error'}>{msg}</p>}
      </div>

      <Teams course={course} teams={data.teams} people={data.people} reload={reload} />

      <div className="card">
        <h3>Students ({data.people.length})</h3>
        <AddStudent course={course} teams={data.teams} reload={reload} />
        <table className="tbl">
          <thead><tr><th>Name</th><th>Email</th><th>Team</th><th>Signed in</th><th /></tr></thead>
          <tbody>
            {data.people.map((p) => (
              <tr key={p.email}>
                <td>{p.name}</td><td className="small">{p.email}</td>
                <td>
                  <select value={p.team_id || ''} onChange={(e) => setTeam(p.email, e.target.value)}>
                    <option value="">—</option>
                    {data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </td>
                <td>{seen.has(p.email) ? '✓' : <span className="muted">not yet</span>}</td>
                <td><button className="link danger" onClick={() => remove(p.email)}>remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button className="link" onClick={() => downloadCsv(`${course.name}-roster.csv`,
          [['name', 'email', 'team'], ...data.people.map((p) => [p.name, p.email, teamName[p.team_id] || ''])])}>Export roster CSV</button>
      </div>

      {recentStrangers.length > 0 && (
        <div className="card warn">
          <h3>Signed in but not on this roster</h3>
          <p className="muted small">
            Usually a student who signed in with a different email than the roster has (e.g. a personal Gmail).
            Match them to their roster entry, or add them as a new student.
          </p>
          <table className="tbl small"><tbody>
            {recentStrangers.slice(0, 40).map((l) => (
              <Stranger key={l.email} login={l} course={course} teams={data.teams}
                unclaimed={data.people.filter((p) => !seen.has(p.email))} reload={reload} />
            ))}
          </tbody></table>
        </div>
      )}
    </>
  )
}

function Teams({ course, teams, people, reload }) {
  const [name, setName] = useState('')
  const count = (id) => people.filter((p) => p.team_id === id).length
  return (
    <div className="card">
      <h3>Teams ({teams.length})</h3>
      <div className="chips">
        {teams.map((t) => (
          <span key={t.id} className="chip">
            <button className="link" title="Rename" onClick={async () => {
              const n = prompt('Team name', t.name)
              if (n && n !== t.name) { await q(supabase.from('teams').update({ name: n }).eq('id', t.id)); reload() }
            }}>{t.name}</button>
            <span className="muted"> · {count(t.id)}</span>
            {count(t.id) === 0 && <button className="link danger" onClick={async () => { await q(supabase.from('teams').delete().eq('id', t.id)); reload() }}>×</button>}
          </span>
        ))}
      </div>
      <form className="inline" onSubmit={async (e) => {
        e.preventDefault(); await q(supabase.from('teams').insert({ course_id: course.id, name })); setName(''); reload()
      }}>
        <input placeholder="New team name" value={name} onChange={(e) => setName(e.target.value)} required />
        <button>Add team</button>
      </form>
    </div>
  )
}

function AddStudent({ course, teams, reload }) {
  const [f, setF] = useState({ name: '', email: '', team_id: '' })
  const [err, setErr] = useState(null)
  return (
    <form className="inline" onSubmit={async (e) => {
      e.preventDefault(); setErr(null)
      try {
        await q(supabase.from('enrollments').insert({ course_id: course.id, name: f.name, email: f.email.trim().toLowerCase(), team_id: f.team_id || null }))
        setF({ name: '', email: '', team_id: '' }); reload()
      } catch (x) { setErr(x.message) }
    }}>
      <input placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
      <input type="email" placeholder="Email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
      <select value={f.team_id} onChange={(e) => setF({ ...f, team_id: e.target.value })}>
        <option value="">No team</option>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <button>Add student</button>
      {err && <span className="error small">{err}</span>}
    </form>
  )
}

function Stranger({ login, course, teams, unclaimed, reload }) {
  const [target, setTarget] = useState('')
  const [team, setTeam] = useState('')
  const [err, setErr] = useState(null)
  const run = async () => {
    setErr(null)
    try {
      if (target === 'new') {
        await q(supabase.from('enrollments').insert({ course_id: course.id, email: login.email, name: login.name || login.email, team_id: team || null }))
      } else {
        // Replace the roster email with the one they actually sign in with.
        await q(supabase.from('enrollments').update({ email: login.email }).eq('course_id', course.id).eq('email', target))
      }
      reload()
    } catch (x) { setErr(x.message) }
  }
  return (
    <tr>
      <td>{login.name || '—'}</td><td>{login.email}</td>
      <td>
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Match to…</option>
          {unclaimed.map((p) => <option key={p.email} value={p.email}>{p.name} ({p.email})</option>)}
          <option value="new">➕ Add as a new student</option>
        </select>
        {target === 'new' && (
          <select value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">No team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
      </td>
      <td><button disabled={!target} onClick={run}>Save</button>{err && <span className="error small"> {err}</span>}</td>
    </tr>
  )
}
