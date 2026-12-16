import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'

/** Load data with an async function; returns [data, error, reload]. */
export function useLoad(fn, deps) {
  const [state, setState] = useState({ data: undefined, error: null })
  const fnRef = useRef(fn)
  fnRef.current = fn
  const seq = useRef(0)
  const reload = useCallback(async () => {
    const my = ++seq.current
    try {
      const data = await fnRef.current()
      if (my === seq.current) setState({ data, error: null })
    } catch (e) {
      if (my === seq.current) setState((s) => ({ data: s.data, error: e.message }))
    }
  }, [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload() }, deps)
  return [state.data, state.error, reload]
}

/**
 * Re-run `onChange` whenever any watched table changes.
 * watches: [{ table, filter }]  e.g. { table: 'team_picks', filter: 'team_id=eq.<uuid>' }
 * Changes are batched (150 ms) so a burst of edits triggers one reload.
 */
export function useLive(name, watches, onChange, enabled = true) {
  const cb = useRef(onChange)
  cb.current = onChange
  const key = JSON.stringify(watches)
  useEffect(() => {
    if (!enabled || !watches.length) return
    let timer
    const fire = () => { clearTimeout(timer); timer = setTimeout(() => cb.current(), 150) }
    let ch = supabase.channel(`${name}:${Math.random().toString(36).slice(2)}`)
    for (const w of watches) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: w.table, ...(w.filter ? { filter: w.filter } : {}) }, fire)
    }
    ch.subscribe((status) => { if (status === 'SUBSCRIBED') fire() })
    // Safety net: refresh every 20 s in case a websocket message is missed.
    const poll = setInterval(() => cb.current(), 20000)
    return () => { clearTimeout(timer); clearInterval(poll); supabase.removeChannel(ch) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, key, enabled])
}

/** Who from my team is on this page right now (Supabase presence). Returns [emails, channel]. */
export function useTeamChannel(teamId, assessmentId, me) {
  const [present, setPresent] = useState([])
  const [channel, setChannel] = useState(null)
  useEffect(() => {
    if (!teamId || !assessmentId) return
    const ch = supabase.channel(`team-${teamId}-${assessmentId}`, {
      config: { presence: { key: me }, broadcast: { self: false } },
    })
    ch.on('presence', { event: 'sync' }, () => setPresent(Object.keys(ch.presenceState())))
    ch.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') { await ch.track({ at: Date.now() }); setChannel(ch) }
    })
    return () => { setChannel(null); supabase.removeChannel(ch) }
  }, [teamId, assessmentId, me])
  return [present, channel]
}
