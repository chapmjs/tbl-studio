import { useEffect, useState } from 'react'
import { rpc } from '../lib/supabase'
import { letter } from '../lib/format'
import RichStem from './RichStem'

/** Individual RAT: spread N points across N options (N = number of options). */
export default function IratForm({ assessment, questions, email, onSubmitted }) {
  const storeKey = `irat:${assessment.id}:${email}`
  const [alloc, setAlloc] = useState(() => {
    try { return JSON.parse(localStorage.getItem(storeKey)) || {} } catch { return {} }
  })
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { try { localStorage.setItem(storeKey, JSON.stringify(alloc)) } catch { /* private mode */ } }, [alloc, storeKey])

  const get = (qq) => alloc[qq.id] || qq.options.map(() => 0)
  const total = (qq) => get(qq).reduce((a, b) => a + b, 0)
  const set = (qq, i, v) => {
    const arr = [...get(qq)]
    arr[i] = Math.max(0, Math.min(qq.options.length, v))
    setAlloc({ ...alloc, [qq.id]: arr })
  }
  const done = questions.filter((qq) => total(qq) === qq.options.length).length
  const ready = done === questions.length

  const submit = async () => {
    if (!confirm('Submit your iRAT? You can\'t change answers afterward.')) return
    setBusy(true); setErr(null)
    try {
      await rpc('submit_irat', { p_assessment: assessment.id, p_answers: Object.fromEntries(questions.map((qq) => [qq.id, get(qq)])) })
      localStorage.removeItem(storeKey)
      onSubmitted()
    } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }

  return (
    <div>
      <div className="card info">
        For each question, spread <b>all</b> of its points across the options — put them all on one answer if you're
        sure, or split them if you're not. A question with 5 options has 5 points; one with 4 options has 4. Pick a number for each option, or click an option to put all its points there.
        Your answers are saved on this device as you go.
      </div>
      {questions.map((qq) => {
        const n = qq.options.length, t = total(qq), arr = get(qq)
        return (
          <div key={qq.id} className={`card question ${t === n ? 'complete' : t > n ? 'over' : ''}`}>
            <div className="qhead">
              <span className="qnum">{qq.position}</span>
              <span className={`pts ${t === n ? 'ok' : t > n ? 'over' : t > 0 ? 'partial' : ''}`}>
                {t} / {n} points{t > n ? ` — remove ${t - n}` : t > 0 && t < n ? ` — ${n - t} left` : ''}
              </span>
            </div>
            <RichStem stem={qq.stem} after={qq.image_url && <img className="q-img" src={qq.image_url} alt="" />} />
            {qq.options.map((o, i) => (
              <div key={i} className={`alloc-row ${arr[i] > 0 ? 'has' : ''}`}>
                <select className="alloc-select" value={arr[i]} aria-label={`Points for ${letter(i)}`}
                  onChange={(e) => set(qq, i, Number(e.target.value))}>
                  {Array.from({ length: n + 1 }, (_, v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </select>
                <button type="button" className="opt-text" onClick={() => {
                  const z = qq.options.map(() => 0); z[i] = n; setAlloc({ ...alloc, [qq.id]: z })
                }} title="Put all points here"><b>{letter(i)}.</b> {o}</button>
              </div>
            ))}
          </div>
        )
      })}
      <div className="sticky-foot">
        <span>{done} of {questions.length} questions complete</span>
        <button className="primary" disabled={!ready || busy} onClick={submit}>Submit iRAT</button>
        {err && <span className="error">{err}</span>}
      </div>
    </div>
  )
}
