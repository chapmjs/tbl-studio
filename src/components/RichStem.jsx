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

export default function RichStem({ stem, className = 'stem', imgClass = 'q-img', after = null }) {
  return (
    <div className={className}>
      {stemParts(stem).map((p, i) => p.img
        ? <img key={i} className={imgClass} src={p.img} alt="" />
        : <div key={i} className="stem-text">{p.text}</div>)}
      {after}
    </div>
  )
}
