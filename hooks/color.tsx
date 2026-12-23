import type { ClientModule } from 'claude-code'

import { channelSvg, hexToHsv, hsvToHex, type Hsv } from './svg'

// ปรับสีหลอดเอง: เลื่อน 3 เส้น (สี / ความสด / ความสว่าง) ปล่อยเมาส์แล้วบันทึก
// Svg เรียกด้วยชื่อ: แอป desktop รับใน Client แต่ surface.elements ไม่มีให้

type Props = { color: string }
type State = { hsv: Hsv; drag: number; from: string }
export const LABEL_COLS = 11
const CHANNELS = ['สี', 'ความสด', 'ความสว่าง']

const ColorSliders: ClientModule<Props, State> = ({ color }, surface) => {
  const { Box, Text } = surface.elements
  const st = surface.state
  // สีเปลี่ยนจากข้างนอก (สีสำเร็จรูป, รหัสสี) = เริ่มจากสีใหม่; สีที่เพิ่งปรับเองเก็บ hue ไว้แม้เป็นสีเทา
  const cur: State = st && (st.drag >= 0 || st.from === color || hsvToHex(st.hsv) === color) ? st : { hsv: hexToHsv(color), drag: -1, from: color }
  const track = Math.max(1, surface.columns - LABEL_COLS)

  const moved = (row: number, x: number): Hsv => {
    const hsv: Hsv = [...cur.hsv]
    hsv[row] = Math.max(0, Math.min(1, (x - LABEL_COLS) / track))
    return hsv
  }
  surface.onPointer(e => {
    const x = e.fine?.x ?? e.x + 0.5
    if (e.type === 'down' && e.button === 'left') {
      const row = Math.max(0, Math.min(2, e.y))
      surface.setState({ hsv: moved(row, x), drag: row, from: color })
    } else if (e.type === 'move' && cur.drag >= 0) {
      surface.setState({ ...cur, hsv: moved(cur.drag, x) })
    } else if (e.type === 'up' && cur.drag >= 0) {
      const hsv = moved(cur.drag, x)
      surface.setState({ hsv, drag: -1, from: color })
      surface.post({ color: hsvToHex(hsv) })
    }
  })

  return (
    <Box flexDirection="column" width="100%">
      {CHANNELS.map((label, i) => (
        <Box key={label} flexDirection="row" alignItems="center" height={1}>
          <Box width={LABEL_COLS} flexShrink={0}>
            <Text size="caption" dimColor>
              {label}
            </Text>
          </Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            {h('Svg', { source: channelSvg(i as 0 | 1 | 2, cur.hsv), alt: `${label} ${Math.round(cur.hsv[i]! * 100)}%`, height: 16 })}
          </Box>
        </Box>
      ))}
    </Box>
  )
}
export default ColorSliders
