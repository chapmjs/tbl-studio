// Helpers for the optimization modeler (github.com/chapmjs/opt-modeler), shown in a frame.
import { solveLP } from './lp'

export const MODELER_URL = import.meta.env.VITE_MODELER_URL || 'https://chapmjs.github.io/opt-modeler/'
export const MODELER_ORIGIN = new URL(MODELER_URL, location.href).origin

export const num = (v) => v == null ? '' : (Math.round(Number(v) * 1e4) / 1e4).toLocaleString(undefined, { maximumFractionDigits: 4 })

/** Solve a model file again with the same solver; returns {status, value, x, binding, slack}. */
export function summarize(m) {
  if (!m || !Array.isArray(m.vars) || !Array.isArray(m.cons) || !m.sense) throw new Error('That isn\'t a model file from the modeler')
  const r = solveLP({ sense: m.sense, vars: m.vars, obj: m.obj || {}, cons: m.cons })
  if (r.status !== 'optimal') return { status: r.status, value: null, x: {}, binding: [], slack: [] }
  const name = (c, i) => c.name || `Constraint ${i + 1}`
  return {
    status: 'optimal', value: r.value,
    x: Object.fromEntries(m.vars.map((v) => [v.id, r.x[v.id] ?? 0])),
    binding: m.cons.map((c, i) => r.cons[i]?.binding ? name(c, i) : null).filter(Boolean),
    slack: m.cons.map((c, i) => r.cons[i]?.binding ? null : { name: name(c, i), slack: r.cons[i]?.slack }).filter(Boolean),
  }
}

/** Open a model in the modeler in a new tab (works when TBL Studio and the modeler share a site, as on GitHub Pages). */
export function openInModeler(model, name) {
  try { localStorage.setItem('optModeler-open', JSON.stringify({ text: JSON.stringify(model), name })) } catch { /* ignore */ }
  window.open(MODELER_URL, '_blank')
}

export const STATUS_WORD = { optimal: 'Optimal', infeasible: 'Infeasible: no plan meets every constraint', unbounded: 'Unbounded: the objective can improve forever' }

/** Read a model file exported from the modeler and turn it into a model_keys row for a question. */
export async function keyRowFromFile(file, questionId) {
  let m
  try { m = JSON.parse(await file.text()) } catch { throw new Error('That file isn\'t a model file from the modeler') }
  const r = summarize(m)
  if (!['optimal', 'infeasible', 'unbounded'].includes(r.status)) throw new Error(`The key model didn't solve (${r.status})`)
  return { question_id: questionId, sense: m.sense, status: r.status, value: r.value, model: m }
}

/** Same result as the key: same status, and the same objective value to within 0.01%. */
export function matchesKey(result, key) {
  if (!result || !key) return false
  if (result.status !== key.status) return false
  return key.status !== 'optimal' || Math.abs(Number(result.value) - Number(key.value)) <= 1e-4 * Math.max(1, Math.abs(Number(key.value)))
}
