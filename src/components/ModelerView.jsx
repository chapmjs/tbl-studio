// The modeler in a frame, showing a given model (a key or a team's model) with no Submit button.
import { useEffect, useRef } from 'react'
import { MODELER_URL, MODELER_ORIGIN } from '../lib/modeler'

export default function ModelerView({ model, ctx, height = 900 }) {
  const frame = useRef(null)
  useEffect(() => {
    const send = () => frame.current?.contentWindow?.postMessage({ type: 'opt-modeler:load', model }, MODELER_ORIGIN)
    const onMsg = (e) => {
      if (e.origin === MODELER_ORIGIN && e.source === frame.current?.contentWindow && e.data?.type === 'opt-modeler:ready') send()
    }
    addEventListener('message', onMsg)
    send()   // if the frame is already loaded (the model changed)
    return () => removeEventListener('message', onMsg)
  }, [model])
  return (
    <iframe ref={frame} title="Optimization modeler" className="modeler-view"
      src={`${MODELER_URL}?embed=1&submit=0&ctx=${encodeURIComponent(ctx)}`}
      style={{ width: '100%', height, border: '1px solid #3a4557', borderRadius: 10, background: '#fff' }} />
  )
}
