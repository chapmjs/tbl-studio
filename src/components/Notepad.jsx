import { useEffect, useRef, useState } from 'react'
import * as Y from 'yjs'
import { supabase } from '../lib/supabase'
import { toB64, fromB64 } from '../lib/format'
import TeamPhotos from './TeamPhotos'

/**
 * Shared team notepad. Edits are merged with Yjs (so two people typing at once
 * never overwrite each other), sent live over a Supabase broadcast channel, and
 * saved to the `notes` table a moment after typing stops.
 */
export default function Notepad({ teamId, questionId, readOnly = false, placeholder, label = 'Team notepad', onReady, rows = 6, photos = true }) {
  const ta = useRef(null)
  const [status, setStatus] = useState('connecting')
  const ctx = useRef(null)

  useEffect(() => {
    const doc = new Y.Doc()
    const text = doc.getText('t')
    const chan = supabase.channel(`note-${teamId}-${questionId}`, { config: { broadcast: { self: false } } })
    let saveTimer
    let alive = true

    const render = () => { if (ta.current) ta.current.value = text.toString() }

    // Apply a remote update while preserving the local cursor.
    const applyRemote = (u8) => {
      const el = ta.current
      let rs, re
      if (el && document.activeElement === el) {
        rs = Y.createRelativePositionFromTypeIndex(text, el.selectionStart)
        re = Y.createRelativePositionFromTypeIndex(text, el.selectionEnd)
      }
      Y.applyUpdate(doc, u8, 'remote')
      if (el) {
        el.value = text.toString()
        if (rs) {
          const s = Y.createAbsolutePositionFromRelativePosition(rs, doc)
          const e = Y.createAbsolutePositionFromRelativePosition(re, doc)
          if (s && e) el.setSelectionRange(s.index, e.index)
        }
      }
    }

    const save = async () => {
      const { error } = await supabase.from('notes').upsert({
        question_id: questionId, team_id: teamId,
        doc: toB64(Y.encodeStateAsUpdate(doc)), plain: text.toString(), updated_at: new Date().toISOString(),
      })
      if (alive) setStatus(error ? 'not saved — ' + error.message : 'saved')
    }

    doc.on('update', (u, origin) => {
      if (origin === 'remote' || origin === 'load') return
      chan.send({ type: 'broadcast', event: 'u', payload: { u: toB64(u) } })
      setStatus('saving…')
      clearTimeout(saveTimer); saveTimer = setTimeout(save, 1200)
    })

    chan.on('broadcast', { event: 'u' }, ({ payload }) => applyRemote(fromB64(payload.u)))
    chan.on('broadcast', { event: 'sync?' }, ({ payload }) => {
      const diff = Y.encodeStateAsUpdate(doc, fromB64(payload.sv))
      chan.send({ type: 'broadcast', event: 'u', payload: { u: toB64(diff) } })
    })

    ;(async () => {
      const { data } = await supabase.from('notes').select('doc').eq('question_id', questionId).eq('team_id', teamId).maybeSingle()
      if (data?.doc) Y.applyUpdate(doc, fromB64(data.doc), 'load')
      render()
      chan.subscribe((s) => {
        if (s === 'SUBSCRIBED') {
          setStatus('live')
          // Ask teammates for anything typed since the last save.
          chan.send({ type: 'broadcast', event: 'sync?', payload: { sv: toB64(Y.encodeStateVector(doc)) } })
        }
      })
    })()

    ctx.current = { doc, text }
    onReady?.({ getText: () => text.toString(), save })
    return () => {
      alive = false
      clearTimeout(saveTimer)
      if (ctx.current?.dirty) save()
      supabase.removeChannel(chan)
      doc.destroy()
    }
  }, [teamId, questionId])

  // Turn a textarea edit into a minimal Yjs insert/delete.
  const onInput = (e) => {
    const { doc, text } = ctx.current
    const oldV = text.toString(), newV = e.target.value
    let s = 0
    while (s < oldV.length && s < newV.length && oldV[s] === newV[s]) s++
    let eo = oldV.length, en = newV.length
    while (eo > s && en > s && oldV[eo - 1] === newV[en - 1]) { eo--; en-- }
    doc.transact(() => {
      if (eo > s) text.delete(s, eo - s)
      if (en > s) text.insert(s, newV.slice(s, en))
    }, 'local')
    ctx.current.dirty = true
  }

  return (
    <div className="notepad">
      <div className="notepad-head"><span>{label}</span><span className="muted small">{status}</span></div>
      <textarea ref={ta} onInput={onInput} readOnly={readOnly} rows={rows}
        placeholder={placeholder || 'Shared with your team in real time — work out the problem, show your reasoning…'} />
      {photos && <TeamPhotos teamId={teamId} questionId={questionId} readOnly={readOnly} />}
    </div>
  )
}
