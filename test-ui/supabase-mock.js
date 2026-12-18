// In-memory stand-in for lib/supabase.js, used only for UI smoke tests (vite.mock.config.js).
const email = localStorage.getItem('mockEmail') || 'a@byui.edu'
const T = { t1: { id: 't1', name: 'Team 1' }, t2: { id: 't2', name: 'Team 2' }, t3: { id: 't3', name: 'Team 3' } }
const db = {
  get team_drafts() { return JSON.parse(localStorage.getItem('mockDrafts') || '[]') },
  courses: [{ id: 'c1', name: 'SCM 461', term: 'Winter 2027' }],
  course_instructors: [{ course_id: 'c1', email: 'prof@byui.edu', courses: { id: 'c1', name: 'SCM 461', term: 'Winter 2027' } }, { course_id: 'c2', email: 'prof@byui.edu', courses: { id: 'c2', name: 'SCM 361', term: 'Winter 2027' } }],
  teams: Object.values(T).map((t) => ({ ...t, course_id: 'c1' })),
  enrollments: [
    { course_id: 'c1', email: 'a@byui.edu', name: 'Ann Lee', team_id: 't1', teams: T.t1 },
    { course_id: 'c1', email: 'b@byui.edu', name: 'Ben Ortiz', team_id: 't1', teams: T.t1 },
    { course_id: 'c1', email: 'e@byui.edu', name: 'Eve Park', team_id: 't1', teams: T.t1 },
    { course_id: 'c1', email: 'c@byui.edu', name: 'Cat Ng', team_id: 't2', teams: T.t2 },
    { course_id: 'c1', email: 'd@byui.edu', name: 'Dan Fox', team_id: 't3', teams: T.t3 },
  ],
  logins: [{ email: 'a@byui.edu', name: 'Ann Lee', last_seen: new Date().toISOString() }, { email: 'zz@byui.edu', name: 'Zed Unknown', last_seen: new Date().toISOString() }],
  assessments: [
    { id: 'a1', course_id: 'c1', title: 'Chapter 3 RAT', kind: 'rat', status: localStorage.getItem('mockStatus') || 'trat', feedback: 'immediate', scores_released: false, peer_eval: true, peer_released: false, courses: { name: 'SCM 461' }, questions: [{ count: 3 }] },
    { id: 'a3', course_id: 'c1', title: 'Ch 5 homework', kind: 'hw', status: localStorage.getItem('mockHwStatus') || 'open', feedback: 'immediate', resubmit_credit: 0.7, scores_released: false, courses: { name: 'SCM 461' }, questions: [{ count: 1 }] },
    { id: 'a2', course_id: 'c1', title: 'Process flow AE', kind: 'ae', peer_eval: true, peer_open: !!localStorage.getItem('mockPeerOpen'), peer_released: true, status: 'open', feedback: 'simultaneous', scores_released: false, courses: { name: 'SCM 461' }, questions: [{ count: 1 }] },
  ],
  questions: [
    { id: 'q1', assessment_id: 'a1', position: 1, stem: 'Which resource determines the capacity of a serial process?', options: ['The first resource', 'The resource with the highest utilization of demand', 'The bottleneck — the resource with the lowest capacity', 'The most expensive resource', 'The last resource'], reveal: 'answer' },
    { id: 'q2', assessment_id: 'a1', position: 2, stem: "Little's Law relates which three quantities?", options: ['Cost, quality, time', 'Inventory, flow rate, flow time', 'Capacity, utilization, demand', 'Setup, batch, lead time'], reveal: 'scores' },
    { id: 'q3', assessment_id: 'a1', position: 3, stem: 'If utilization approaches 100%, waiting time…', options: ['falls', 'stays the same', 'grows without bound', 'becomes zero', 'halves'], reveal: 'hidden' },
    { id: 'q6', assessment_id: 'a3', position: 1, kind: 'model', options: [], reveal: 'hidden', stem: 'Riverbend Outdoors base model: find the best weekly plan.' },
    { id: 'q7', assessment_id: 'a2', position: 3, kind: 'model', options: [], reveal: localStorage.getItem('mockReveal7') || 'hidden', stem: 'Riverbend Outdoors: build the model and find the best weekly plan.' },
    { id: 'q4', assessment_id: 'a2', position: 1, stem: 'Where should the clinic add a nurse?', options: ['Check-in', 'Triage', 'Exam'], reveal: 'hidden' },
    { id: 'q5', assessment_id: 'a2', position: 2, kind: 'open', stem: 'Using the process map, what is the clinic\'s hourly capacity? Show your work.', options: [], reveal: localStorage.getItem('mockReveal5') || 'scores',
      image_url: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="520" height="120"><rect width="520" height="120" fill="#fff"/><g font-family="sans-serif" font-size="16"><rect x="10" y="35" width="120" height="50" fill="#dbeafe" stroke="#1f5f8b"/><text x="30" y="65">Check-in 6/hr</text><rect x="200" y="35" width="120" height="50" fill="#dbeafe" stroke="#1f5f8b"/><text x="225" y="65">Triage 4/hr</text><rect x="390" y="35" width="120" height="50" fill="#dbeafe" stroke="#1f5f8b"/><text x="415" y="65">Exam 5/hr</text></g><path d="M130 60h70M320 60h70" stroke="#333" stroke-width="2"/></svg>'),
      model_answer: '4 patients per hour — triage is the bottleneck' },
  ],
  model_keys: [{ question_id: 'q7', sense: 'max', status: 'optimal', value: 4500, model: { title: 'Riverbend key', sense: 'max', objName: 'Profit', vars: [{ id: 'K' }, { id: 'P' }], obj: { K: 400, P: 500 }, cons: [{ name: 'Molding', coefs: { K: 1 }, sign: '<=', rhs: 5 }, { name: 'Fittings', coefs: { P: 2 }, sign: '<=', rhs: 14 }, { name: 'Assembly', coefs: { K: 2, P: 3 }, sign: '<=', rhs: 25 }] } }, { question_id: 'q6', sense: 'max', status: 'optimal', value: 4500, model: { sense: 'max', vars: [{ id: 'K' }, { id: 'P' }], obj: { K: 400, P: 500 }, cons: [] } }],
  model_submissions: JSON.parse(localStorage.getItem('mockSubs') || '[]'),
  answer_keys: [{ question_id: 'q1', correct: 2 }, { question_id: 'q2', correct: 1 }, { question_id: 'q3', correct: 2 }, { question_id: 'q4', correct: 1 }],
  irat_submissions: [{ assessment_id: 'a1', email: 'a@byui.edu' }, { assessment_id: 'a1', email: 'b@byui.edu' }, { assessment_id: 'a1', email: 'e@byui.edu' }],
  irat_responses: [
    { assessment_id: 'a1', question_id: 'q1', email: 'a@byui.edu', allocation: [0, 2, 3, 0, 0] },
    { assessment_id: 'a1', question_id: 'q2', email: 'a@byui.edu', allocation: [0, 4, 0, 0] },
    { assessment_id: 'a1', question_id: 'q1', email: 'b@byui.edu', allocation: [0, 5, 0, 0, 0] },
  ],
  team_picks: [
    { question_id: 'q2', team_id: 't1', email: 'b@byui.edu', choice: 1, round: 1, picked_at: '2026-01-01T10:00:00Z' },
    { question_id: 'q2', team_id: 't1', email: 'a@byui.edu', choice: 1, round: 1, picked_at: '2026-01-01T10:00:05Z' },
  ],
  team_progress: [
    { question_id: 'q1', team_id: 't1', tried: [1, 2], solved: true },
    { question_id: 'q1', team_id: 't2', tried: [0, 1, 2], solved: true },
    { question_id: 'q1', team_id: 't3', tried: [2], solved: true },
    { question_id: 'q2', team_id: 't1', tried: [2, 1], solved: !!localStorage.getItem('mockAllDone') },
  ].concat(localStorage.getItem('mockAllDone') ? [{ question_id: 'q3', team_id: 't1', tried: [2], solved: true }] : []),
  team_attempts: [
    { id: 1, question_id: 'q1', team_id: 't1', choice: 1, correct: false },
    { id: 2, question_id: 'q1', team_id: 't1', choice: 2, correct: true },
    { id: 3, question_id: 'q2', team_id: 't1', choice: 2, correct: false },
  ],
  burns: [{ question_id: 'q1', team_id: 't1', email: 'b@byui.edu' }],
  appeals: [{ question_id: 'q1', team_id: 't1', body: 'Option B also describes the constraint because the chapter defines capacity relative to demand.', status: 'approved', instructor_note: 'Fair point — the chapter does define it relative to demand.', updated_by: 'b@byui.edu', questions: { assessment_id: 'a1' } }],
  notes: [{ question_id: 'q5', team_id: 't1', plain: 'Check-in 6, triage 4, exam 5.\nSlowest = triage → 4/hr', doc: '' }, { question_id: 'q5', team_id: 't2', plain: 'Bottleneck is triage. Add a nurse there?', doc: '' }],
  note_images: [{ id: 'i1', question_id: 'q5', team_id: 't1', path: 't1/q5/a.jpg' }, { id: 'i2', question_id: 'q5', team_id: 't2', path: 't2/q5/b.jpg' }],
  model_answers: [{ question_id: 'q7', body: '5 kayaks and 5 paddleboards, $4,500. Molding and Assembly bind; Fittings has 4 hours of slack.' }],
  team_models: [...JSON.parse(localStorage.getItem('mockTeamModels') || '[]'),
    { question_id: 'q7', team_id: 't2', model: { title: 'Team 2', sense: 'max', objName: 'Profit', vars: [{ id: 'K' }, { id: 'P' }], obj: { K: 400, P: 500 }, cons: [{ name: 'Molding', coefs: { K: 1 }, sign: '<=', rhs: 5 }, { name: 'Fittings', coefs: { P: 2 }, sign: '<=', rhs: 14 }, { name: 'Assembly', coefs: { K: 2, P: 3 }, sign: '<=', rhs: 25 }] }, result: { status: 'optimal', value: 4500, x: { K: 5, P: 5 }, binding: ['Molding', 'Assembly'] }, submitted_by: 'c@byui.edu' },
    { question_id: 'q7', team_id: 't3', model: { sense: 'max', vars: [], obj: {}, cons: [] }, result: { status: 'optimal', value: 5000, x: { K: 5, P: 6 }, binding: ['Molding', 'Fittings'] }, submitted_by: 'd@byui.edu' }],
  open_answers: [{ question_id: 'q5', team_id: 't2', body: '4 per hour. Triage is slowest (4/hr), so it limits the whole clinic.', submitted_by: 'c@byui.edu' }, { question_id: 'q5', team_id: 't3', body: '5/hr — average of the stations?', submitted_by: 'd@byui.edu' }],
  irat_makeups: [{ assessment_id: 'a1', email: 'd@byui.edu', until: '2026-12-20T23:59:00Z' }],
  peer_reviews: [{ assessment_id: 'a1', reviewer: 'b@byui.edu', reviewee: 'a@byui.edu', prepared: 2, contributed: 3, comment_peer: 'Read the chapter please', comment_instructor: 'Came late' }],
}
const grid = [
  ['q1', 1, 't1', 'Team 1', 2, 1, true, 2, 4, 5, 1, 'submitted'], ['q1', 1, 't2', 'Team 2', 3, 0, true, 2, 3, 5, 0, null], ['q1', 1, 't3', 'Team 3', 1, 2, true, 2, 5, 5, 0, null],
  ['q2', 2, 't1', 'Team 1', 1, 2, false, 1, 0, 4, 0, null], ['q2', 2, 't2', 'Team 2', 1, 1, true, 1, 4, 4, 0, null], ['q2', 2, 't3', 'Team 3', 2, 0, true, 1, 3, 4, 0, null],
  ['q3', 3, 't2', 'Team 2', 1, 2, true, 2, 5, 5, 0, null],
].map(([question_id, qpos, team_id, team_name, tries, first_choice, solved, correct, points, max_points, burns, appeal_status]) =>
  ({ question_id, qpos, team_id, team_name, tries, first_choice, solved, correct, points, max_points, burns, appeal_status }))

class Query {
  constructor(t) { this.t = t; this.f = []; this.one = false; this.op = 'select' }
  select() { return this } order() { return this } limit() { return this } range(a, b) { this.rng = [a, b]; return this }
  eq(c, v) { this.f.push((r) => r[c] === v); return this }
  in(c, vs) { this.f.push((r) => vs.includes(r[c])); return this }
  neq(c, v) { this.f.push((r) => r[c] !== v); return this }
  single() { this.one = true; return this } maybeSingle() { this.one = 'maybe'; return this }
  insert(rows) { this.op = 'w'; this.rows = rows; return this } update(patch) { this.op = 'u'; this.patch = patch; return this }
  upsert() { this.op = 'w'; return this } delete() { this.op = 'w'; return this }
  then(res, rej) {
    let data = (db[this.t] || []).filter((r) => this.f.every((fn) => fn(r)))
    if (this.op === 'u') { data.forEach((r) => Object.assign(r, this.patch)) }
    if (this.op === 'w') data = Array.isArray(this.rows) ? this.rows : []
    if (this.rng) data = data.slice(this.rng[0], this.rng[1] + 1)
    if (this.one) data = data[0] ?? null
    return Promise.resolve({ data, error: null }).then(res, rej)
  }
}
const chan = () => {
  const subs = []
  const c = { on: (type, f, cb) => {
      if (type === 'presence') subs.push(cb)
      if (type === 'postgres_changes' && f?.table === 'team_drafts') addEventListener('storage', (e) => { if (e.key === 'mockDrafts') cb() })
      return c },
    subscribe: (cb) => { setTimeout(() => { cb?.('SUBSCRIBED'); subs.forEach((f) => f()) }, 0); return c }, send: () => {}, track: async () => {},
    presenceState: () => JSON.parse(localStorage.getItem('mockPresent') || '{}') }
  return c
}
export const configured = true
export const supabase = {
  from: (t) => new Query(t),
  channel: chan, removeChannel: () => {},
  rpc: async () => ({ data: null, error: null }),
  storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({}),
    createSignedUrls: async (paths) => ({ data: paths.map((p) => ({ path: p, signedUrl: p.startsWith('t1') ? 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"><rect width="400" height="260" fill="#e0f2fe"/><text x="30" y="140" font-size="26" font-family="sans-serif">Team 1 whiteboard: 6 / 4 / 5</text></svg>') : 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"><rect width="400" height="260" fill="#fef3c7"/><text x="30" y="140" font-size="26" font-family="sans-serif">Team 2 sketch</text></svg>') })) }),
    getPublicUrl: () => ({ data: { publicUrl: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80"><rect width="300" height="80" fill="#fde68a"/><text x="20" y="48" font-size="22" font-family="sans-serif">uploaded figure</text></svg>') } }) }) },
  auth: {
    getSession: async () => ({ data: { session: localStorage.getItem('mockSignedOut') ? null : { user: { email, user_metadata: {} } } } }),
    signInWithOtp: async () => ({ error: null }), verifyOtp: async () => ({ error: { message: 'bad' } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => {},
  },
}
export async function rpc(name, args) {
  if (name === 'hello') return { email, can_create_courses: email === 'prof@byui.edu' }
  if (name === 'team_question_scores') return email === 'prof@byui.edu' ? grid : grid.filter((g) => g.team_id === 't1')
  if (name === 'assessment_scores') return db.enrollments.map((e) => ({ email: e.email, name: e.name, team_name: e.teams.name, irat: 7, irat_max: 14, irat_submitted: e.email < 'c', team_score: 9, team_max: 14 }))
  if (name === 'team_irat_spread') return [[0,0],[1,6],[2,4],[3,0]].map(([o, p]) => ({ question_id: 'q2', option_index: o, points: p, total: 10 }))
  if (name === 'my_peer_summary') return [
    { assessment_id: 'a1', title: 'Chapter 3 RAT', n: 3, prepared: 4.3, contributed: 3.7, comments: ['Great prep on Little\'s Law', 'Speak up more in discussion'] },
    { assessment_id: 'a2', title: 'Process flow AE', n: 1, prepared: null, contributed: null, comments: [] }]
  if (name === 'peer_eval_open') return true
  if (name === 'save_team_draft' || name === 'take_team_drive') {
    const all = db.team_drafts
    let d = all.find((r) => r.question_id === args.p_question && r.team_id === 't1')
    if (name === 'save_team_draft' && d && d.driver !== email) throw new Error(`${d.driver} is driving. Click Take over to drive.`)
    if (!d) { d = { question_id: args.p_question, team_id: 't1' }; all.push(d) }
    d.driver = email; d.updated_at = new Date().toISOString()
    if (name === 'save_team_draft') Object.assign(d, { model: args.p_model, alg: args.p_alg, mode: args.p_mode })
    localStorage.setItem('mockDrafts', JSON.stringify(all)); return null
  }
  if (name === 'submit_team_model') {
    const row = { question_id: args.p_question, team_id: 't1', model: args.p_model, result: args.p_result, submitted_by: email }
    const saved = JSON.parse(localStorage.getItem('mockTeamModels') || '[]'); saved.push(row); localStorage.setItem('mockTeamModels', JSON.stringify(saved))
    db.team_models.push(row); return null
  }
  if (name === 'submit_model') {
    const subs = db.model_submissions.filter((s) => s.question_id === args.p_question && s.email === email)
    const k = db.model_keys.find((x) => x.question_id === args.p_question)
    const correct = args.p_status === k.status && Math.abs((args.p_value ?? 0) - k.value) < 0.01
    const feedback = correct ? 'Correct.' : args.p_value > k.value ? 'Not yet. Your best value is higher than it should be: a limit may be missing or too loose.' : 'Not yet. Your best value is lower than it should be.'
    const row = { question_id: args.p_question, email, attempt: subs.length + 1, model: args.p_model, status: args.p_status, value: args.p_value, correct, feedback, submitted_at: new Date().toISOString() }
    db.model_submissions.push(row); localStorage.setItem('mockSubs', JSON.stringify(db.model_submissions))
    return { attempt: row.attempt, correct, feedback, credit: correct ? (row.attempt === 1 ? 1 : 0.7) : 0 }
  }
  if (name === 'model_scores') return db.enrollments.map((e) => { const m = db.model_submissions.filter((s) => s.email === e.email); const fc = m.find((s) => s.correct)?.attempt
    return { email: e.email, name: e.name, question_id: 'q6', attempts: m.length, first_correct: fc ?? null, credit: fc ? (fc === 1 ? 1 : 0.7) : 0, last_status: m.at(-1)?.status, last_value: m.at(-1)?.value } })
  if (name === 'peer_summary') return db.enrollments.map((e, i) => ({ email: e.email, name: e.name, team_name: e.teams.name, received: 2, prepared: [2.5, 4, 4.5, 5, 3.5][i], contributed: [3, 4, 5, 4.5, 4][i], given: i % 2, expected: 2 }))
  console.log('rpc', name, args); return null
}
export async function q(b) { const { data } = await b; return data }
export async function attachModels(questions) { return questions }
