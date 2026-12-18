import JSZip from 'jszip'
import { supabase, q, rpc, attachModels } from './supabase'
import { letter } from './format'

const PAGE = 1000 // Supabase returns at most 1000 rows per request

async function all(makeQuery) {
  const out = []
  for (let from = 0; ; from += PAGE) {
    const rows = await q(makeQuery().range(from, from + PAGE - 1))
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

const csv = (rows) => rows.map((r) => r.map((v) => {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}).join(',')).join('\n')

/** Build a zip of CSV files with everything recorded for one course. */
export async function exportCourse(course, onProgress = () => {}) {
  onProgress('roster')
  const [roster, teams, acts] = await Promise.all([
    all(() => supabase.from('enrollments').select('*').eq('course_id', course.id).order('email')),
    all(() => supabase.from('teams').select('*').eq('course_id', course.id).order('name')),
    all(() => supabase.from('assessments').select('*').eq('course_id', course.id).order('position').order('created_at')),
  ])
  const teamName = Object.fromEntries(teams.map((t) => [t.id, t.name]))
  const person = Object.fromEntries(roster.map((r) => [r.email, r]))
  const nm = (e) => person[e]?.name || ''
  const tm = (e) => teamName[person[e]?.team_id] || ''

  const files = {
    questions: [['Activity', 'Q', 'Stem', 'Options', 'Answer', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']],
    irat: [['Activity', 'Q', 'Name', 'Email', 'Team', 'Points on correct', 'Max', 'Answer', 'Allocation (A,B,C…)']],
    attempts: [['Activity', 'Q', 'Team', 'Try', 'Choice', 'Correct', 'Confirmed by', 'Time']],
    teamq: [['Activity', 'Q', 'Team', 'Tries', 'First choice', 'Solved', 'Points', 'Max', 'Burn flags', 'Appeal']],
    scores: [['Activity', 'Kind', 'Name', 'Email', 'Team', 'iRAT', 'iRAT max', 'iRAT submitted', 'Team score', 'Team max']],
    appeals: [['Activity', 'Q', 'Team', 'Status', 'Appeal', 'Instructor note', 'Submitted by', 'Updated']],
    peer: [['Activity', 'Reviewer', 'Reviewer email', 'Reviewee', 'Reviewee email', 'Team', 'Prepared', 'Contributed', 'Comment to teammate', 'Private comment', 'Submitted']],
    notes: [['Activity', 'Q', 'Team', 'Notepad text', 'Updated']],
    open: [['Activity', 'Q', 'Team', 'Answer', 'Submitted by', 'Submitted']],
  }

  for (const [i, a] of acts.entries()) {
    onProgress(`${a.title} (${i + 1}/${acts.length})`)
    const qs = await attachModels(await all(() => supabase.from('questions').select('*').eq('assessment_id', a.id).order('position')))
    if (!qs.length) continue
    const ids = qs.map((x) => x.id)
    const pos = Object.fromEntries(qs.map((x) => [x.id, x.position]))
    const [keys, irat, attempts, appeals, notes, peer, grid, scores, openAns] = await Promise.all([
      all(() => supabase.from('answer_keys').select('*').in('question_id', ids)),
      a.kind === 'rat' ? all(() => supabase.from('irat_responses').select('*').eq('assessment_id', a.id).order('email')) : [],
      all(() => supabase.from('team_attempts').select('*').in('question_id', ids).order('id')),
      all(() => supabase.from('appeals').select('*').in('question_id', ids)),
      all(() => supabase.from('notes').select('question_id, team_id, plain, updated_at').in('question_id', ids)),
      all(() => supabase.from('peer_reviews').select('*').eq('assessment_id', a.id)).catch(() => []),
      rpc('team_question_scores', { p_assessment: a.id }),
      rpc('assessment_scores', { p_assessment: a.id }),
      qs.some((x) => x.kind === 'open') ? all(() => supabase.from('open_answers').select('*').in('question_id', ids)).catch(() => []) : [],
    ])
    const key = Object.fromEntries(keys.map((k) => [k.question_id, k.correct]))

    qs.forEach((x) => files.questions.push([a.title, x.position, x.stem, x.kind === 'open' ? 'open' : x.options.length,
      x.kind === 'open' ? (x.model_answer || '') : key[x.id] != null ? letter(key[x.id]) : '', ...x.options]))
    irat.forEach((r) => {
      const qq = qs.find((x) => x.id === r.question_id)
      files.irat.push([a.title, pos[r.question_id], nm(r.email), r.email, tm(r.email),
        r.allocation[key[r.question_id]] ?? 0, qq.options.length, letter(key[r.question_id]), r.allocation.join(' ')])
    })
    const tries = {}
    attempts.forEach((t) => {
      const k = t.question_id + t.team_id; tries[k] = (tries[k] || 0) + 1
      files.attempts.push([a.title, pos[t.question_id], teamName[t.team_id], tries[k], letter(t.choice),
        t.correct == null ? 'hidden' : t.correct ? 'yes' : 'no', t.confirmed_by, t.created_at])
    })
    grid.filter((g) => g.tries > 0 || g.solved).forEach((g) => files.teamq.push([a.title, g.qpos, g.team_name, g.tries,
      g.first_choice != null ? letter(g.first_choice) : '', g.solved ? 'yes' : 'no', g.points, g.max_points, g.burns, g.appeal_status || '']))
    scores.forEach((s) => files.scores.push([a.title, a.kind, s.name, s.email, s.team_name || '',
      s.irat ?? '', s.irat_max ?? '', a.kind === 'rat' ? (s.irat_submitted ? 'yes' : 'no') : '', s.team_score ?? 0, s.team_max]))
    appeals.forEach((p) => files.appeals.push([a.title, pos[p.question_id], teamName[p.team_id], p.status, p.body,
      p.instructor_note || '', p.updated_by, p.updated_at]))
    peer.forEach((p) => files.peer.push([a.title, nm(p.reviewer), p.reviewer, nm(p.reviewee), p.reviewee, teamName[p.team_id],
      p.prepared, p.contributed, p.comment_peer, p.comment_instructor, p.submitted_at]))
    openAns.forEach((o) => files.open.push([a.title, pos[o.question_id], teamName[o.team_id], o.body, o.submitted_by, o.submitted_at]))
    notes.filter((n) => n.plain.trim()).forEach((n) => files.notes.push([a.title, pos[n.question_id], teamName[n.team_id], n.plain, n.updated_at]))
  }

  onProgress('zipping')
  const zip = new JSZip()
  const stamp = new Date().toISOString().slice(0, 10)
  zip.file('roster.csv', csv([['Name', 'Email', 'Team'], ...roster.map((r) => [r.name, r.email, teamName[r.team_id] || ''])]))
  zip.file('activities.csv', csv([['Activity', 'Kind', 'Status', 'Team feedback mode', 'Peer evaluation', 'Created'],
    ...acts.map((a) => [a.title, a.kind, a.status, a.feedback, a.peer_eval ? 'yes' : 'no', a.created_at])]))
  zip.file('questions.csv', csv(files.questions))
  zip.file('student_scores.csv', csv(files.scores))
  zip.file('irat_responses.csv', csv(files.irat))
  zip.file('team_question_results.csv', csv(files.teamq))
  zip.file('team_attempts.csv', csv(files.attempts))
  zip.file('appeals.csv', csv(files.appeals))
  zip.file('peer_reviews.csv', csv(files.peer))
  zip.file('team_notes.csv', csv(files.notes))
  zip.file('open_answers.csv', csv(files.open))
  zip.file('README.txt', README(course, stamp))
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${course.name.replace(/[^\w\s-]/g, '')} export ${stamp}.zip`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

const README = (course, stamp) => `TBL Studio export — ${course.name} ${course.term || ''} — ${stamp}

These files contain student education records. Store them securely and delete them on the same schedule as the course.

roster.csv               Students and teams.
activities.csv           Every RAT and application exercise.
questions.csv            Question text, options and answer key.
student_scores.csv       One row per student per activity: iRAT and team scores (appeals applied).
irat_responses.csv       One row per student per iRAT question: points placed on the correct answer and the full spread.
team_question_results.csv One row per team per question: tries, first choice, points, burning-question flags, appeal status.
team_attempts.csv        Every team answer confirmation, in order, with who confirmed it.
appeals.csv              Appeal text and your decisions.
peer_reviews.csv         Every peer rating and comment, with reviewer names.
team_notes.csv           Final text of each team notepad.
open_answers.csv         Teams' submitted answers to open-response questions.
`
