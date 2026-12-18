// Question text with pictures in place: any line "Image: <link>" inside the
// question becomes a picture at that spot.
const IMG = /^\s*image\s*:\s*(\S+)\s*$/i

export function stemParts(stem = '') {
  const parts = []
  let buf = []
  for (const line of stem.split('\n')) {
    const m = line.match(IMG)
    if (m) { if (buf.length) parts.push({ text: buf.join('\n') }); buf = []; parts.push({ img: m[1] }) }
    else buf.push(line)
  }
  if (buf.length) parts.push({ text: buf.join('\n') })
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
