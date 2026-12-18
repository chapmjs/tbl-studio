import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY

export const configured = Boolean(url && key)

export const supabase = configured
  ? createClient(url, key, { auth: { flowType: 'pkce', persistSession: true, detectSessionInUrl: true } })
  : null

// Call a Postgres function; throws a readable Error on failure.
export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}

// Run a query builder; throws on error, returns data.
export async function q(builder) {
  const { data, error } = await builder
  if (error) throw new Error(error.message)
  return data
}

/**
 * Add `model_answer` to open-response questions from the protected model_answers
 * table. Students only get the ones you've revealed; instructors get all of them.
 */
export async function attachModels(questions) {
  const isText = (x) => x.kind === 'open' || x.kind === 'model'
  const ids = questions.filter(isText).map((x) => x.id)
  if (!ids.length) return questions
  const { data } = await supabase.from('model_answers').select('question_id, body').in('question_id', ids)
  const m = Object.fromEntries((data || []).map((r) => [r.question_id, r.body]))
  return questions.map((x) => (isText(x) ? { ...x, model_answer: m[x.id] || null } : x))
}
