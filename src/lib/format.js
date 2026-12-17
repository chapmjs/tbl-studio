export const letter = (i) => String.fromCharCode(65 + i)

/**
 * Parse questions pasted as plain text. Format:
 *
 *   1. Which of the following ... ?
 *   A. first option
 *   *B. correct option            (a leading * marks the answer)
 *   C. third option
 *   Answer: B                     (optional alternative to the *)
 *
 * Questions are separated by a numbered line ("1." / "1)" / "Q1.") or a blank line
 * followed by a new stem. Options are lines starting with a letter and "." or ")".
 */
export function parseQuestions(text) {
  const lines = text.replace(/\r/g, '').split('\n')
  const out = []
  let cur = null
  const errors = []
  const optRe = /^\s*(\*?)\s*\(?([A-Ha-h])[.)]\s+(.*)$/
  const ansRe = /^\s*(answer|key|correct)\s*[:=]\s*([A-Ha-h])\s*$/i
  const numRe = /^\s*(?:Q(?:uestion)?\s*)?(\d+)\s*[.)]\s*(.*)$/i
  const flush = () => { if (cur) out.push(cur); cur = null }

  for (const raw of lines) {
    const line = raw.trimEnd()
    if (!line.trim()) { if (cur && cur.options.length) flush(); continue }
    let m
    if ((m = line.match(ansRe)) && cur) { cur.correct = m[2].toUpperCase().charCodeAt(0) - 65; continue }
    if ((m = line.match(optRe)) && cur) {
      const idx = m[2].toUpperCase().charCodeAt(0) - 65
      if (idx === cur.options.length) {
        cur.options.push(m[3].trim())
        if (m[1] === '*') cur.correct = idx
        continue
      }
    }
    if ((m = line.match(numRe)) && (!cur || cur.options.length)) {
      flush(); cur = { stem: m[2].trim(), options: [], correct: null }; continue
    }
    if (!cur) { cur = { stem: line.trim(), options: [], correct: null }; continue }
    if (cur.options.length === 0) cur.stem += '\n' + line.trim()
    else cur.options[cur.options.length - 1] += ' ' + line.trim()
  }
  flush()
  out.forEach((qq, i) => {
    if (qq.options.length < 2) errors.push(`Question ${i + 1} has fewer than 2 options`)
    if (qq.options.length > 8) errors.push(`Question ${i + 1} has more than 8 options`)
    if (qq.correct == null) errors.push(`Question ${i + 1} has no answer marked (use * or "Answer: X")`)
    else if (qq.correct >= qq.options.length) errors.push(`Question ${i + 1}: answer ${letter(qq.correct)} is not one of its options`)
  })
  return { questions: out, errors }
}

export function questionsToText(questions, keys) {
  return questions.map((qq, i) => {
    const k = keys[qq.id]
    return `${i + 1}. ${qq.stem}\n` + qq.options.map((o, j) => `${k === j ? '*' : ''}${letter(j)}. ${o}`).join('\n')
  }).join('\n\n')
}

/** Find roster columns in a parsed CSV (Canvas exports or a simple name,email,team file). */
export function mapRosterRows(rows) {
  if (!rows.length) return { people: [], error: 'The file is empty' }
  const headers = Object.keys(rows[0])
  const find = (...pats) => headers.find((h) => pats.some((p) => p.test(h.trim())))
  const nameCol = find(/^name$/i, /^student$/i, /student name/i, /full name/i, /^sortable name$/i)
  const first = find(/^first/i), last = find(/^last/i)
  const emailCol = find(/e-?mail/i, /sis login/i, /login id/i, /username/i)
  const teamCol = find(/^team/i, /^group/i)
  if (!emailCol) return { people: [], error: 'Could not find an email column (looked for "email", "SIS Login ID", "username")' }
  const people = []
  for (const r of rows) {
    const email = String(r[emailCol] || '').trim().toLowerCase()
    if (!email || !email.includes('@')) continue
    let name = nameCol ? String(r[nameCol] || '').trim() : ''
    if (!name && (first || last)) name = `${r[first] || ''} ${r[last] || ''}`.trim()
    if (/,/.test(name)) { const [l, f] = name.split(',').map((s) => s.trim()); name = `${f} ${l}` }
    people.push({ email, name: name || email, team: teamCol ? String(r[teamCol] || '').trim() : '' })
  }
  return { people, error: people.length ? null : 'No rows with an email address were found' }
}

export function downloadCsv(filename, rows) {
  const esc = (v) => {
    const s = v == null ? '' : String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const text = rows.map((r) => r.map(esc).join(',')).join('\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export const toB64 = (u8) => {
  let s = ''
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000))
  return btoa(s)
}
export const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

/**
 * Look for answer-key giveaways: is the correct option usually the longest one,
 * and are correct answers spread evenly across letters?
 */
export function keyCheck(questions) {
  const withKey = questions.filter((qq) => qq.correct != null && qq.correct < qq.options.length)
  const isLongest = (qq) => {
    const lens = qq.options.map((o) => o.trim().length)
    const max = Math.max(...lens)
    return lens[qq.correct] === max && lens.filter((l) => l === max).length === 1
  }
  const longest = withKey.filter(isLongest)
  const letters = {}
  withKey.forEach((qq) => { letters[letter(qq.correct)] = (letters[letter(qq.correct)] || 0) + 1 })
  // Chance that the right answer is the single longest option, if lengths were unrelated to correctness.
  const chance = withKey.length ? withKey.reduce((s, qq) => s + 1 / qq.options.length, 0) / withKey.length : 0
  return { n: withKey.length, longest: longest.length, longestSet: new Set(longest), chance, letters }
}
