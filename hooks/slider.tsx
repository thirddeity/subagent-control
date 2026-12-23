import type { ClientModule } from 'claude-code'

import { sliderSvg } from './svg'

// แถบเลื่อนโหมดแบ่งงาน: ชิ้นเดียวทั้งเส้น
// เดิมเป็นปุ่ม 3 ปุ่มต่อกัน แอปจึงถมพื้นเทาทีละท่อนตอนชี้เมาส์
// Svg เรียกด้วยชื่อ: แอป desktop รับใน Client แต่ surface.elements ไม่มีให้

type Props = { value: number; labels: string[] }
/** hover/drag = จุดที่เมาส์อยู่ (-1 = ไม่มี); sent = จุดที่เลือกแล้วแต่แผงยังวาดไม่ทัน (from = ค่าก่อนเลือก) */
type State = { hover: number; drag: number; sent: number; from: number }
const IDLE: State = { hover: -1, drag: -1, sent: -1, from: -1 }
const ALIGN = ['flex-start', 'center', 'flex-end'] as const

const Slider: ClientModule<Props, State> = ({ value, labels }, surface) => {
  const { Box, Text } = surface.elements
  const st = surface.state ?? IDLE
  const last = labels.length - 1
  const current = st.sent >= 0 && st.from === value ? st.sent : value
  const shown = st.drag >= 0 ? st.drag : current

  const pick = (i: number, hover: number) => {
    surface.setState({ hover, drag: -1, sent: i, from: value })
    if (i !== current) surface.post({ mode: i })
  }
  surface.onPointer(e => {
    const x = e.fine?.x ?? e.x + 0.5
    const at = Math.max(0, Math.min(last, Math.round((x / Math.max(1, surface.columns)) * last)))
    if (e.type === 'leave') return st.hover >= 0 ? surface.setState({ ...st, hover: -1 }) : undefined
    if (e.type === 'enter') return
    if (e.type === 'down' && e.button === 'left') return surface.setState({ ...st, hover: at, drag: at })
    if (e.type === 'up') return st.drag >= 0 ? pick(at, at) : undefined
    if (e.type === 'move' && (at !== st.hover || (st.drag >= 0 && at !== st.drag)))
      surface.setState({ ...st, hover: at, drag: st.drag >= 0 ? at : -1 })
  })
  surface.onKey(e => {
    const step = e.key === 'right' || e.key === 'up' ? 1 : e.key === 'left' || e.key === 'down' ? -1 : 0
    const to = Math.max(0, Math.min(last, current + step))
    if (to !== current) pick(to, -1)
  })

  return (
    <Box flexDirection="column" width="100%">
      {h('Svg', { source: sliderSvg(shown, st.hover), alt: `โหมดแบ่ง task: ${labels[shown]}`, height: 24 })}
      <Box flexDirection="row">
        {labels.map((label, i) => (
          <Box key={label} width={i === 1 ? '34%' : '33%'} flexDirection="row" justifyContent={ALIGN[i]}>
            <Text size="footnote" bold={i === shown} dimColor={i !== shown && i !== st.hover}>
              {label}
            </Text>
          </Box>
        ))}
      </Box>
    </Box>
  )
}
export default Slider
