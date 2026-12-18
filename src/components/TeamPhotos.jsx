import { useState } from 'react'
import { supabase, q } from '../lib/supabase'
import { useLive, useLoad } from '../lib/hooks'
import { uploadTeamPhoto, deleteTeamPhoto, photoUrls } from '../lib/photos'

/** Photos a team attached to a question (shown under the notepad). */
export default function TeamPhotos({ teamId, questionId, readOnly = false }) {
  const [data, err, reload] = useLoad(async () => {
    const rows = await q(supabase.from('note_images').select('*').eq('question_id', questionId).eq('team_id', teamId).order('created_at'))
    const urls = await photoUrls(rows.map((r) => r.path))
    return { rows, urls }
  }, [teamId, questionId])
  useLive(`photos-${teamId}-${questionId}`, [{ table: 'note_images', filter: `team_id=eq.${teamId}` }], reload)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const [big, setBig] = useState(null)

  const add = async (files) => {
    setBusy(true); setMsg(null)
    try { for (const f of files) await uploadTeamPhoto(teamId, questionId, f); reload() }
    catch (x) { setMsg(`Couldn't add the photo: ${x.message}`) } finally { setBusy(false) }
  }
  const remove = async (row) => {
    if (!confirm('Remove this photo for the whole team?')) return
    try { await deleteTeamPhoto(row); reload() } catch (x) { setMsg(x.message) }
  }
  const rows = data?.rows || []
  if (readOnly && rows.length === 0) return null
  return (
    <div className="team-photos">
      {rows.length > 0 && (
        <div className="photo-strip">
          {rows.map((r) => (
            <div key={r.id} className="photo">
              {data.urls[r.path] ? <img src={data.urls[r.path]} alt="Team photo" onClick={() => setBig(data.urls[r.path])} /> : <div className="photo-missing">…</div>}
              {!readOnly && <button className="link small danger" onClick={() => remove(r)}>remove</button>}
            </div>
          ))}
        </div>
      )}
      {!readOnly && (
        <label className="button small-btn">
          {busy ? 'Uploading…' : '📷 Add photo'}
          <input type="file" accept="image/*" multiple hidden disabled={busy}
            onChange={(e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) add(f) }} />
        </label>
      )}
      {(msg || err) && <p className="error small">{msg || err}</p>}
      {big && <div className="lightbox" onClick={() => setBig(null)}><img src={big} alt="" /></div>}
    </div>
  )
}
