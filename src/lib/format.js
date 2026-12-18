export const letter = (i) => String.fromCharCode(65 + i)

/**
 * Parse questions pasted as plain text. Format:
 *
 *   1. Which of the following ... ?
 *   Image: https://...            (optional picture, any line of the question)
 *   A. first option
 *   *B. correct option            (a leading * marks the answer)
 *   C. third option
 *   Answer: B                     (optional alternative to the *)
 *
 *   2. Open question with no options (application exercises only)
 *   Answer: model answer text     (optional; shown when you reveal)
 *
 * Questions start with a numbered line ("1." / "1)" / "Q1."). Options are lines
 * starting with a letter and "." or ")". A question with no options is open-response.
 */
export function parseQuestions(text, { allowOpen = true } = {}) {
  const lines = text.replace(/\r/g, '').split('\n')
  const out = []
  const errors = []
  let cur = null
  const optRe = /^\s*(\*?)\s*\(?([A-Ha-h])[.)]\s+(.*)$/
  const ansLetterRe = /^\s*(answer|key|correct)\s*[:=]\s*([A-Ha-h])\s*$/i
  const ansTextRe = /^\s*(?:model\s+)?answer\s*[:=]\s*(.+)$/i
  const imgRe = /^\s*image\s*:\s*(\S+)\s*$/i
  const modelerRe = /^\s*\[?\s*modeler\s*\]?\s*$/i
  const numRe = /^\s*(?:Q(?:uestion)?\s*)?(\d+)\s*[.)]\s*(.*)$/i
  const tidy = (t) => t.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '')
  const flush = () => {
    if (cur) { cur.stem = tidy(cur.stem); if (cur.model != null) cur.model = tidy(cur.model); out.push(cur) }
    cur = null
  }

  lines.forEach((raw, ln) => {
    const line = raw.trimEnd()
    if (cur && line.trim() && !numRe.test(line)) cur.endLine = ln
    if (!line.trim()) {
      // A blank line inside the question text (or model answer) starts a new paragraph.
      if (cur && !cur.options.length) { if (cur.model != null) cur.model += '\n'; else cur.stem += '\n' }
      return
    }
    let m
    // A table row (starts with "|" or has tab-separated cells) stays in the question text or model answer,
    // even if it starts like a number or a letter option.
    if (cur && (/^\s*\|/.test(line) || line.includes('\t'))) {
      cur.endLine = ln
      if (cur.model != null) { cur.model += '\n' + line.trim(); return }
      if (!cur.options.length) { cur.stem += '\n' + line.trim(); cur.lastStemLine = ln; return }
    }
    if ((m = line.match(imgRe)) && cur) {
      cur.endLine = ln
      if (cur.model != null) {                                 // inside the model answer: hidden until you reveal
        cur.model += `\nImage: ${m[1]}`; cur.images.push({ url: m[1], line: ln }); return
      }
      if (!cur.options.length) {                               // inside the question text: keep it in place
        cur.stem += `\nImage: ${m[1]}`; cur.images.push({ url: m[1], line: ln }); cur.lastStemLine = ln; return
      }
      cur.image = m[1]; cur.imageLine = ln; return          // after the options: shown under the question
    }
    if (cur && !cur.options.length && cur.model == null && modelerRe.test(line)) { cur.modeler = true; cur.endLine = ln; return }
    if (cur && cur.options.length && (m = line.match(ansLetterRe))) { cur.correct = m[2].toUpperCase().charCodeAt(0) - 65; return }
    if (cur && !cur.options.length && (m = line.match(ansTextRe))) { cur.model = (cur.model ? cur.model + '\n' : '') + m[1].trim(); return }
    if ((m = line.match(optRe)) && cur && cur.model == null) {
      const idx = m[2].toUpperCase().charCodeAt(0) - 65
      if (idx === cur.options.length) {
        cur.options.push(m[3].trim())
        if (m[1] === '*') cur.correct = idx
        return
      }
    }
    if ((m = line.match(numRe))) { flush(); cur = { stem: m[2].trim(), options: [], correct: null, line: ln, lastStemLine: ln, endLine: ln, images: [] }; return }
    if (!cur) { cur = { stem: line.trim(), options: [], correct: null, line: ln, lastStemLine: ln, endLine: ln, images: [] }; return }
    if (cur.model != null) cur.model += '\n' + line.trim()
    else if (cur.options.length === 0) { cur.stem += '\n' + line.trim(); cur.lastStemLine = ln }
    else cur.options[cur.options.length - 1] += ' ' + line.trim()
  })
  flush()
  out.forEach((qq, i) => {
    qq.kind = qq.options.length === 0 ? (qq.modeler ? 'model' : 'open') : 'mc'
    if (qq.modeler && qq.options.length) errors.push(`Question ${i + 1}: a modeler question can't have lettered options`)
    if (qq.kind !== 'mc') {
      if (!allowOpen) errors.push(`Question ${i + 1} has no options — RATs need lettered options (open and modeler questions are for application exercises)`)
      return
    }
    if (qq.options.length < 2) errors.push(`Question ${i + 1} has only one option`)
    if (qq.options.length > 8) errors.push(`Question ${i + 1} has more than 8 options`)
    if (qq.correct == null) errors.push(`Question ${i + 1} has no answer marked (use * or "Answer: X")`)
    else if (qq.correct >= qq.options.length) errors.push(`Question ${i + 1}: answer ${letter(qq.correct)} is not one of its options`)
  })
  return { questions: out, errors }
}

export function questionsToText(questions, keys) {
  return questions.map((qq, i) => {
    const k = keys[qq.id]
    const img = qq.image_url ? `\nImage: ${qq.image_url}` : ''
    if (qq.kind === 'model') return `${i + 1}. ${qq.stem}${img}\nModeler` + (qq.model_answer ? `\nAnswer: ${qq.model_answer}` : '')
    if ((qq.kind || 'mc') === 'open') return `${i + 1}. ${qq.stem}${img}` + (qq.model_answer ? `\nAnswer: ${qq.model_answer}` : '')
    return `${i + 1}. ${qq.stem}${img}\n` + qq.options.map((o, j) => `${k === j ? '*' : ''}${letter(j)}. ${o}`).join('\n')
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
  const withKey = questions.filter((qq) => qq.options.length > 1 && qq.correct != null && qq.correct < qq.options.length)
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
