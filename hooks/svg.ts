import type { EffortChoice, RemoteState, Run } from '../types'

// รูปทั้งหมดที่แผงและแถบวาด

export const DARK = {
  muted: '#9fb0c8',
  accent: '#6366f1',
  green: '#4ade80',
  blue: '#3b82f6',
  orange: '#f97316',
  claude: '#f0845a',
  purple: '#a855f7',
  amber: '#f59e0b',
}

// รางของแถบ/วงแหวน: เทาโปร่ง เห็นได้ทั้งธีมสว่างและมืด
const TRACK = 'rgba(148,163,184,0.3)'

const XMLNS = 'xmlns="http://www.w3.org/2000/svg"'

function asterisk(cx: number, cy: number, r: number, color: string, w: number): string {
  let d = ''
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6
    const len = i % 2 ? r * 0.78 : r
    d += `M${cx + Math.cos(a) * r * 0.18} ${cy + Math.sin(a) * r * 0.18}L${(cx + Math.cos(a) * len).toFixed(2)} ${(cy + Math.sin(a) * len).toFixed(2)}`
  }
  return `<path d="${d}" stroke="${color}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`
}

// icon ที่วาดเป็นรูปรับสีจากธีมไม่ได้ จึงใช้เทากลางที่เห็นได้ทั้งพื้นสว่างและมืด
const GRAY = '#878787'
const strokeIcon = (d: string) =>
  `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="${GRAY}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
export const ICON_BACK = strokeIcon('<path d="M15 9H3M8 4L3 9l5 5"/>')
export const ICON_GEAR = strokeIcon(
  `<circle cx="9" cy="9" r="2.2"/><circle cx="9" cy="9" r="5.2"/><path d="${Array.from({ length: 8 }, (_, i) => {
    const [x, y] = [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]
    return `M${(9 + x * 5.2).toFixed(2)} ${(9 + y * 5.2).toFixed(2)}L${(9 + x * 7.4).toFixed(2)} ${(9 + y * 7.4).toFixed(2)}`
  }).join('')}" stroke-width="2.4"/>`,
)

export const ICON_USAGE = `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18"><rect x="2" y="8" width="3.5" height="8" rx="1" fill="#818cf8"/><rect x="7.25" y="3" width="3.5" height="13" rx="1" fill="#60a5fa"/><rect x="12.5" y="6" width="3.5" height="10" rx="1" fill="#818cf8"/></svg>`

export const ICON_CUBE = `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="#a5b4fc" stroke-width="1.6" stroke-linejoin="round"><path d="M9 1.8l6.4 3.6v7.2L9 16.2 2.6 12.6V5.4z"/><path d="M2.6 5.4L9 9l6.4-3.6M9 9v7.2"/></svg>`

const MODEL_LOOKS: { match: RegExp; icon: string; grad: [string, string] }[] = [
  {
    match: /opus/i,
    icon: `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18">${asterisk(9, 9, 8, DARK.orange, 1.8)}</svg>`,
    grad: ['#f97316', '#fb923c'],
  },
  {
    match: /haiku/i,
    icon: `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18"><path d="M9 1C9.8 6 12 8.2 17 9 12 9.8 9.8 12 9 17 8.2 12 6 9.8 1 9 6 8.2 8.2 6 9 1z" fill="${DARK.purple}"/></svg>`,
    grad: ['#a855f7', '#c084fc'],
  },
  {
    match: /sonnet/i,
    icon: `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18"><path d="M9 1.5L16.5 9 9 16.5 1.5 9z" fill="${DARK.blue}"/></svg>`,
    grad: ['#3b82f6', '#60a5fa'],
  },
  {
    match: /fable/i,
    icon: `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18"><path d="M8.3 4.8C6.5 3.5 4.2 3.1 1.5 3.3v10.8c2.7-.2 5 .2 6.8 1.5zM9.7 4.8c1.8-1.3 4.1-1.7 6.8-1.5v10.8c-2.7-.2-5 .2-6.8 1.5z" fill="#14b8a6"/></svg>`,
    grad: ['#14b8a6', '#5eead4'],
  },
  {
    match: /main/,
    icon: strokeIcon('<path d="M3 3v5a3 3 0 0 0 3 3h8M10.5 7.5L14 11l-3.5 3.5"/>'),
    grad: ['#64748b', '#94a3b8'],
  },
]

/** แท่งสัญญาณ 1–5 ขีดตามความลึก; auto = ตัว A ในวงกลม */
export function effortIcon(effort: EffortChoice): string {
  const n = ['low', 'medium', 'high', 'xhigh', 'max'].indexOf(effort) + 1
  if (n === 0) return strokeIcon('<circle cx="9" cy="9" r="7.2"/><path d="M6.3 12.5L9 5.5l2.7 7M7.2 10.3h3.6"/>')
  const bars = [0, 1, 2, 3, 4].map(
    i => `<rect x="${(1 + i * 3.4).toFixed(1)}" y="${(13 - i * 2.7).toFixed(1)}" width="2.4" height="${(3 + i * 2.7).toFixed(1)}" rx=".8" fill="${i < n ? DARK.accent : TRACK}"/>`,
  )
  return `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18">${bars.join('')}</svg>`
}

export function modelLook(name: string): { icon: string; grad: [string, string] } {
  return (
    MODEL_LOOKS.find(m => m.match.test(name)) ?? {
      icon: `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="6" fill="${DARK.muted}"/></svg>`,
      grad: ['#64748b', '#94a3b8'],
    }
  )
}

export const BAR_H = 22
const BAR_Y = 7

export function barSvg(pct: number, w: number, [c1, c2]: [string, string]): string {
  const p = Math.max(0, Math.min(100, pct))
  const fill = p > 0 ? Math.max(8, (p / 100) * w) : 0
  return `<svg ${XMLNS} width="${w}" height="${BAR_H}" viewBox="0 0 ${w} ${BAR_H}" preserveAspectRatio="none"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect y="${BAR_Y}" width="${w}" height="8" rx="4" fill="${TRACK}"/>${fill ? `<rect y="${BAR_Y}" width="${fill.toFixed(1)}" height="8" rx="4" fill="url(#g)"/>` : ''}</svg>`
}

/** แบ่งความกว้างตามสัดส่วน (เรียงมากไปน้อย); ส่วนเล็กได้อย่างน้อย min ให้ยังเห็น ส่วนใหญ่สุดรับที่เหลือ */
export function splitWidth(values: number[], width: number, min: number): number[] {
  const total = values.reduce((a, b) => a + b, 0)
  const rest = values.slice(1).map(v => Math.max(min, Math.round((v / total) * width)))
  return [width - rest.reduce((a, b) => a + b, 0), ...rest]
}

export const STACK_H = 8
/** เส้นเดียวแบ่งสีตามส่วน; วาดกว้างไว้แล้วให้แอปย่อลงเท่าที่มี */
export function stackSvg(parts: { value: number; color: string }[]): string {
  const w = 1200
  let x = 0
  const rects = splitWidth(parts.map(p => p.value), w, 12).map((seg, i) => {
    const gap = i < parts.length - 1 ? 3 : 0
    const rect = `<rect x="${x}" width="${seg - gap}" height="${STACK_H}" fill="${parts[i]!.color}"/>`
    x += seg
    return rect
  })
  return `<svg ${XMLNS} width="${w}" height="${STACK_H}" viewBox="0 0 ${w} ${STACK_H}" preserveAspectRatio="none"><clipPath id="r"><rect width="${w}" height="${STACK_H}" rx="4"/></clipPath><g clip-path="url(#r)">${rects.join('')}</g></svg>`
}

/** สวิตช์: เทา = ปิด, ส้ม = กำลังเปิด, เขียว = เปิด */
export function switchSvg(status: RemoteState['status']): string {
  const on = status === 'on' || status === 'starting'
  const fill = status === 'on' ? '#22c55e' : status === 'starting' ? DARK.amber : 'rgba(148,163,184,0.5)'
  return `<svg ${XMLNS} width="40" height="24" viewBox="0 0 40 24"><rect width="40" height="24" rx="12" fill="${fill}"/><circle cx="${on ? 28 : 12}" cy="12" r="9" fill="#ffffff"/></svg>`
}

/** icon Remote control: ปิด = เทามีขีดทับ, กำลังเปิด = ส้ม, เปิด = เขียว */
export function remoteSvg(status: RemoteState['status']): string {
  const off = status === 'off' || status === 'error'
  const color = status === 'on' ? '#22c55e' : status === 'starting' ? DARK.amber : status === 'error' ? '#ef4444' : GRAY
  const laptop = '<path d="M6 15V7.5A2 2 0 0 1 8 5.5h8a2 2 0 0 1 2 2V15"/><path d="M3.5 15h17v1.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'
  // ขีดทับเว้นช่องรอบเส้นด้วย mask จะได้ไม่ต้องรู้สีพื้น
  const body = off
    ? `<mask id="m"><rect width="24" height="24" fill="#fff"/><path d="M3 3l18 18" stroke="#000" stroke-width="5"/></mask><g mask="url(#m)">${laptop}</g><path d="M4 4l16 16"/>`
    : laptop
  return `<svg ${XMLNS} width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
}

export function checkSvg(on: boolean): string {
  const body = on
    ? '<rect width="20" height="20" rx="5" fill="#22c55e"/><path d="M5.5 10.3l3 3 6-6.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'
    : `<rect x="1" y="1" width="18" height="18" rx="4.5" fill="none" stroke="${GRAY}" stroke-width="1.5"/>`
  return `<svg ${XMLNS} width="20" height="20" viewBox="0 0 20 20">${body}</svg>`
}

/** พื้นอ่อนของตัวเลือกที่ใช้อยู่ */
export const PICKED = 'rgba(99,102,241,0.22)'

// คาบหาร 1 วินาทีลงตัว: แผงวาดใหม่ทุกวินาทีแล้วท่าเต้นไม่กระตุก
const DANCE_CSS = `<style>.dance .bd{animation:sway .5s steps(2) infinite;transform-box:fill-box;transform-origin:50% 100%}.dance .al{animation:arm .5s steps(1) infinite}.dance .ar{animation:arm .5s steps(1) infinite -.25s}.dance .l1{animation:leg .5s steps(1) infinite}.dance .l2{animation:leg .5s steps(1) infinite -.25s}@keyframes sway{0%,100%{transform:translate(-1px,0)}50%{transform:translate(1px,-1px)}}@keyframes arm{50%{transform:translateY(-5px)}}@keyframes leg{50%{transform:translateY(-1px)}}@media (prefers-reduced-motion:reduce){.dance g{animation:none!important}}</style>`

export type Stage = 'light' | 'standard' | 'careful' | 'complex' | 'hardest'
export const STAGES: Stage[] = ['light', 'standard', 'careful', 'complex', 'hardest']

// ตัวโตขึ้นตามระดับงาน: กว้าง/สูงตัว, ความยาวขา, ตำแหน่งขา, ขนาดแขน, ขนาดตาและระยะตาจากขอบตัว
const GROWTH: Record<Stage, { w: number; h: number; leg: number; legs: [number, number, number, number]; arm: [number, number]; eye: [number, number]; ex: number }> = {
  light: { w: 12, h: 9, leg: 2, legs: [0, 3, 7, 10], arm: [3, 3], eye: [3, 4], ex: 2 },
  standard: { w: 14, h: 11, leg: 3, legs: [1, 4, 8, 11], arm: [3, 4], eye: [2, 3], ex: 3 },
  careful: { w: 16, h: 12, leg: 4, legs: [1, 5, 9, 13], arm: [4, 4], eye: [2, 3], ex: 3 },
  complex: { w: 16, h: 14, leg: 5, legs: [1, 5, 9, 13], arm: [4, 4], eye: [2, 3], ex: 3 },
  hardest: { w: 16, h: 14, leg: 5, legs: [1, 5, 9, 13], arm: [4, 4], eye: [2, 3], ex: 3 },
}

/** Claude ตัวเล็ก โตขึ้นตามระดับงาน (เด็กเล็ก → นักเรียน → วัยรุ่นใส่แว่น → ผู้ใหญ่ถือหนังสือ → ศาสตราจารย์)
 *  เต้น = กำลังทำ, ยกแขนยิ้ม = เสร็จ, เทากากบาท = ไม่สำเร็จ, เทานิ่ง = ไม่ทราบผล */
export function claudeSvg(status: Run['status'], stage: Stage = 'standard'): string {
  const done = status === 'done'
  const live = status === 'running'
  const bad = !done && !live && status !== 'unknown'
  const lit = done || live
  const tint = (color: string, grey: string) => (lit ? color : grey)
  const body = tint('#D97757', '#9a9a96')
  const rects = (fill: string, list: number[][], extra = '') =>
    list.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${extra}/>`).join('')
  const { w, h, leg, legs, arm, eye, ex } = GROWTH[stage]
  // ทุกระดับยืนบนพื้นเดียวกัน (เท้าที่ y=24) ตัวเล็กจึงดูเตี้ย ไม่ใช่ลอย
  const x0 = 15 - w / 2
  const top = 25 - leg - h
  const [ew, eh] = eye
  const ey = top + (stage === 'light' ? 2 : 3)
  const eyeX: [number, number] = [x0 + ex, x0 + w - ex - ew]
  const eyes = done
    ? eyeX.flatMap(x => [[x - 1, ey + 1, 1, 1], [x, ey, ew, 1], [x + ew, ey + 1, 1, 1]])
    : bad
      ? eyeX.flatMap((x, i) => {
          const c = x + (ew === 2 ? i - 1 : 0)
          return [[c, ey, 1, 1], [c + 2, ey, 1, 1], [c + 1, ey + 1, 1, 1], [c, ey + 2, 1, 1], [c + 2, ey + 2, 1, 1]]
        })
      : eyeX.map(x => [x, ey, ew, eh])
  const [aw, ah] = arm
  const armY = done ? top + (stage === 'light' ? -1 : 1) : top + Math.round(h * 0.43)
  const legRects = (a: number, b: number) => rects(body, [a, b].map(o => [x0 + o, 24 - leg, 2, leg]))

  let under = '' // อยู่ใต้ตา
  let over = '' // อยู่บนตา (แว่น, หมวก, เครา)
  let leftHand = ''
  if (stage === 'light') {
    // จุกผมหยิก แก้มแดง และประกายในตาโต
    under += rects(body, [[14, top - 1, 2, 1], [15, top - 2, 1, 1], [16, top - 3, 1, 1]])
    under += rects(tint('#f4a3a0', '#b8b8b4'), [[x0 + 1, top + 6, 2, 1], [x0 + w - 3, top + 6, 2, 1]])
    if (!done && !bad) over += rects('#fff', eyeX.map(x => [x, ey, 1, 1]))
  }
  if (stage === 'standard') {
    // หมวกแก๊ปนักเรียน ปีกหมวกยื่นไปทางขวา
    over += rects(tint('#3567c9', '#6e6e6a'), [[x0 + 4, top - 3, w - 8, 1], [x0 + 3, top - 2, w - 6, 1], [x0 + 2, top - 1, w - 4, 1]])
    over += rects(tint('#24489a', '#5a5a57'), [[x0 + w - 2, top - 1, 4, 1]])
  }
  if (stage === 'careful' || stage === 'hardest') {
    // แว่นกลม: กรอบตัดมุม, เลนส์ใสจาง ๆ
    under += rects('#fff', eyeX.map(x => [x - 1, ey - 1, 4, 4]), ' fill-opacity="0.35"')
    over += rects(
      '#1F1E1D',
      eyeX.flatMap(x => [[x - 1, ey - 2, 4, 1], [x - 1, ey + 3, 4, 1], [x - 2, ey - 1, 1, 4], [x + 3, ey - 1, 1, 4]]).concat([[eyeX[0] + 4, ey, eyeX[1] - eyeX[0] - 6, 1]]),
    )
  }
  if (stage === 'complex') {
    // หนังสือในมือซ้าย ขยับไปกับแขน
    leftHand = rects(tint('#2f6fd1', '#6e6e6a'), [[x0 - 6, armY + 1, 5, 6]]) + rects(tint('#f5efe0', '#d6d6d2'), [[x0 - 2, armY + 2, 1, 4]])
  }
  if (stage === 'hardest') {
    // หมวกครุย พู่สีทอง และเคราขาว
    over += rects(tint('#4b4b58', '#5e5e5b'), [[x0 + 1, top - 3, w - 2, 1], [x0 - 1, top - 2, w + 2, 1], [x0 + 3, top - 1, w - 6, 1]])
    over += rects(tint('#f2c14e', '#c8c8c4'), [[15, top - 3, 1, 1], [16, top - 3, x0 + w - 16, 1], [x0 + w, top - 2, 1, 5], [x0 + w - 1, top + 3, 3, 1]])
    over += rects(tint('#f3eee6', '#d6d6d2'), [[x0 + 4, top + 8, 8, 1], [x0 + 5, top + 9, 6, 2], [x0 + 6, top + 11, 4, 1], [x0 + 7, top + 12, 2, 1]])
  }

  const badge = done
    ? '<circle cx="25" cy="23" r="5.5" fill="#22a05a"/><path d="M22.3 23.1l1.9 1.9 3.4-3.8" fill="none" stroke="#fff" stroke-width="1.5"/>'
    : bad
      ? '<circle cx="25" cy="23" r="5.5" fill="#d0453f"/><path d="M23 21l4 4M27 21l-4 4" stroke="#fff" stroke-width="1.5"/>'
      : ''
  return `<svg ${XMLNS} width="40" height="38" viewBox="0 0 31 29">${live ? DANCE_CSS : ''}<g class="${live ? 'dance' : ''}"><g class="l1">${legRects(legs[0], legs[2])}</g><g class="l2">${legRects(legs[1], legs[3])}</g><g class="bd">${rects(body, [[x0, top, w, h]])}${under}${rects('#1F1E1D', eyes)}${over}<g class="al">${rects(body, [[x0 - aw, armY, aw, ah]])}${leftHand}</g><g class="ar">${rects(body, [[x0 + w, armY, aw, ah]])}</g></g></g>${badge}</svg>`
}

export const RING = { week: '#e5344b', five: '#38bdf8', context: '#4ade80' } as const
/** สีวงแหวนที่เลือกได้ในหน้าตั้งค่า (รวมสีเริ่มต้นทั้งสาม) */
export const RING_PRESETS = ['#e5344b', '#f97316', '#f59e0b', '#4ade80', '#14b8a6', '#38bdf8', '#6366f1', '#ec4899']

/** สีตัวเลขบนปลายวง: ขาวบนสีเข้ม เข้มบนสีอ่อน (ความสว่างแบบ YIQ) */
export function inkFor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  return (r! * 299 + g! * 587 + b! * 114) / 1000 >= 150 ? '#0f172a' : '#ffffff'
}

/** วงกลมสีเล็ก ๆ ของปุ่มเลือกสี; picked = มีวงรอบ */
export function swatchSvg(color: string, picked: boolean): string {
  const ring = picked ? `<circle cx="11" cy="11" r="10" fill="none" stroke="${GRAY}" stroke-width="2"/>` : ''
  return `<svg ${XMLNS} width="22" height="22" viewBox="0 0 22 22">${ring}<circle cx="11" cy="11" r="${picked ? 6.5 : 8}" fill="${color}"/></svg>`
}
export const RINGS_PX = 240

/** วงแหวนซ้อนจากนอกเข้าใน; เลข % อยู่บนปลายวงและเลื่อนตามค่า (ไม่มีค่า = เหลือแค่ราง) */
export function ringsSvg(rings: { pct?: number; color: string; ink: string }[]): string {
  const c = RINGS_PX / 2
  const sw = 28
  const body = rings.map(({ pct, color, ink }, i) => {
    const r = 103 - i * 32
    const track = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${color}" stroke-opacity="0.2" stroke-width="${sw}"/>`
    if (pct === undefined) return track
    const p = Math.max(0, Math.min(100, pct))
    const len = 2 * Math.PI * r
    const a = (p / 100) * 2 * Math.PI - Math.PI / 2
    const x = (c + r * Math.cos(a)).toFixed(1)
    const y = (c + r * Math.sin(a)).toFixed(1)
    const arc = p > 0 ? `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${((p / 100) * len).toFixed(1)} ${len.toFixed(1)}" transform="rotate(-90 ${c} ${c})"/>` : ''
    return `${track}${arc}<circle cx="${x}" cy="${y}" r="${sw / 2}" fill="${color}"/><text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central" font-family="-apple-system,Segoe UI,sans-serif" font-size="${pct >= 99.5 ? 10 : 11}" font-weight="700" fill="${ink}">${Math.round(pct)}%</text>`
  })
  return `<svg ${XMLNS} width="${RINGS_PX}" height="${RINGS_PX}" viewBox="0 0 ${RINGS_PX} ${RINGS_PX}">${body.join('')}</svg>`
}
