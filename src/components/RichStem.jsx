// Question text with pictures in place: any line "Image: <link>" inside the
// question becomes a picture at that spot.
const IMG = /^\s*image\s*:\s*(\S+)\s*$/i

export function stemParts(stem = '') {
  const parts = []
  let buf = []
  const push = () => { const t = buf.join('\n').replace(/^\n+|\n+$/g, ''); if (t.trim()) parts.push({ text: t }); buf = [] }
  for (const line of stem.split('\n')) {
    const m = line.match(IMG)
    if (m) { push(); parts.push({ img: m[1] }) }
    else buf.push(line)
  }
  push()
  return parts
}

/** The question text without picture lines (for short previews). */
export const plainStem = (stem = '') => stemParts(stem).filter((p) => p.text).map((p) => p.text).join(' ').trim()

// Tables: consecutive lines that start with "|" (|Item|Cost|), or that contain tabs (cells pasted
// from Excel or Google Sheets). A pipe table's header row is the one above a |---|---| line;
// a pasted (tab) table always uses its first row as the header.
const isRow = (l) => /^\s*\|/.test(l) || l.includes('\t')
const isSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l)
const cells = (l) => l.includes('\t') && !/^\s*\|/.test(l)
  ? l.split('\t').map((c) => c.trim())
  : l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
const NUM = /^[-+$(]?[\d,]*\.?\d+%?\)?$/

export function textBlocks(text = '') {
  const out = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (!isRow(lines[i]) || isSep(lines[i])) {
      const last = out[out.length - 1]
      if (last && last.text != null) last.text += '\n' + lines[i]; else out.push({ text: lines[i] })
      continue
    }
    const rows = []; let header = /\t/.test(lines[i]) && !/^\s*\|/.test(lines[i])
    while (i < lines.length && (isRow(lines[i]) || isSep(lines[i]))) {
      if (isSep(lines[i])) { if (rows.length === 1) header = true } else rows.push(cells(lines[i]))
      i++
    }
    i--
    const last = out[out.length - 1]
    if (last && last.text != null) last.text = last.text.replace(/\n+$/, '')
    out.push({ table: rows, header })
  }
  return out.filter((b) => b.table || b.text.trim())
}

/** Text with any tables in it drawn as tables. */
export function TextWithTables({ text, className = 'stem-text' }) {
  return textBlocks(text).map((b, i) => b.table ? (
    <table key={i} className="stem-table">
      {b.header && <thead><tr>{b.table[0].map((c, j) => <th key={j}>{c}</th>)}</tr></thead>}
      <tbody>{(b.header ? b.table.slice(1) : b.table).map((r, k) => (
        <tr key={k}>{r.map((c, j) => <td key={j} className={NUM.test(c) ? 'num' : ''}>{c}</td>)}</tr>
      ))}</tbody>
    </table>
  ) : <div key={i} className={className}>{b.text.replace(/^\n+|\n+$/g, '')}</div>)
}

export default function RichStem({ stem, className = 'stem', imgClass = 'q-img', after = null }) {
  return (
    <div className={className}>
      {stemParts(stem).map((p, i) => p.img
        ? <img key={i} className={imgClass} src={p.img} alt="" />
        : <TextWithTables key={i} text={p.text} />)}
      {after}
    </div>
  )
}
