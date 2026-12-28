import type { QuotaKey, RemoteState, RoleId, Run } from '../types'

// รูปทั้งหมดที่แผงและแถบวาด
// รูปรับสีจากธีมของแอปไม่ได้: ราง เส้น และ icon จึงใช้เทาที่เห็นได้ทั้งพื้นสว่างและมืด

const XMLNS = 'xmlns="http://www.w3.org/2000/svg"'
const TRACK = 'rgba(135,142,152,0.3)'
const GRAY = '#878787'
const GREEN = '#22c55e'
const RED = '#ef4444'

const strokeIcon = (d: string, color = GRAY) =>
  `<svg ${XMLNS} width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
export const ICON_BACK = strokeIcon('<path d="M15 9H3M8 4L3 9l5 5"/>')
export const ICON_OPEN = strokeIcon('<path d="M7 5l4 4-4 4"/>')
/** รูปเดียวกับปุ่ม "งานเบื้องหลัง" ของแอป */
export const ICON_APP = strokeIcon('<path d="M6.5 4.5L11 9l-4.5 4.5L2 9zM11.5 4.5L16 9l-4.5 4.5"/>')
export const ICON_CLEAR = strokeIcon('<path d="M3 5h12M7 5V3h4v2M4.6 5l.7 10h7.4l.7-10M7.6 8v4.4M10.4 8v4.4"/>', RED)
export const ICON_GEAR = strokeIcon(
  `<circle cx="9" cy="9" r="2.2"/><circle cx="9" cy="9" r="5.2"/><path d="${Array.from({ length: 8 }, (_, i) => {
    const [x, y] = [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]
    return `M${(9 + x * 5.2).toFixed(2)} ${(9 + y * 5.2).toFixed(2)}L${(9 + x * 7.4).toFixed(2)} ${(9 + y * 7.4).toFixed(2)}`
  }).join('')}" stroke-width="2.4"/>`,
)
const RELOAD = '<path d="M14.6 9A5.6 5.6 0 1 1 12.9 5"/><path d="M13.3 1.9v3.5H9.8"/>'
/** หมุนระหว่างโหลด */
export const reloadSvg = (isLoading: boolean) =>
  strokeIcon(
    isLoading
      ? `<style>.r{animation:r .8s linear infinite;transform-origin:9px 9px}@keyframes r{to{transform:rotate(360deg)}}</style><g class="r">${RELOAD}</g>`
      : RELOAD,
  )
export const chevronSvg = (isOpen: boolean) => strokeIcon(`<path d="${isOpen ? 'M5 11l4-4 4 4' : 'M5 7l4 4 4-4'}"/>`)

// ---------- สีตามโมเดล ----------

/** สีของรุ่นปัจจุบันและรุ่นเก่ากว่า (อ่อนกว่า) ในตระกูลเดียวกัน จะได้แยกออกเมื่ออยู่ในเส้นเดียวกัน */
const MODEL_COLORS: { family: RegExp; current: number; colors: [string, string] }[] = [
  { family: /opus/i, current: 5.6, colors: ['#f97316', '#fdba74'] },
  { family: /sonnet/i, current: 5.6, colors: ['#3b82f6', '#93c5fd'] },
  { family: /haiku/i, current: 5.5, colors: ['#a855f7', '#d8b4fe'] },
  { family: /fable/i, current: 5.2, colors: ['#14b8a6', '#5eead4'] },
]
export function modelColor(name: string): string {
  const m = MODEL_COLORS.find(x => x.family.test(name))
  if (!m) return '#94a3b8'
  return m.colors[Number(/\d+\.\d+/.exec(name)?.[0] ?? m.current) < m.current ? 1 : 0]
}

// ---------- แถบ ----------
// width="100%" ไม่มี viewBox: แอปยืดรูปเต็มช่องโดยปลายมนและปุ่มกลมไม่บิด

const fluid = (h: number, body: string) => `<svg ${XMLNS} width="100%" height="${h}">${body}</svg>`

/** หลอดเดียวตาม %: ปลายซ้ายจางกว่าปลายขวา */
export function barSvg(pct: number, color: string, h = 8): string {
  const p = Math.max(0, Math.min(100, pct))
  const fill = `<linearGradient id="g"><stop stop-color="${color}" stop-opacity=".65"/><stop offset="1" stop-color="${color}"/></linearGradient><rect width="${p.toFixed(1)}%" height="${h}" rx="${h / 2}" fill="url(#g)"/>`
  return fluid(h, `<rect width="100%" height="${h}" rx="${h / 2}" fill="${TRACK}"/>${p > 0 ? fill : ''}`)
}

/** แบ่งความกว้างตามสัดส่วน (เรียงมากไปน้อย); ส่วนเล็กได้อย่างน้อย min ให้ยังเห็น ส่วนใหญ่สุดรับที่เหลือ */
export function splitWidth(values: number[], width: number, min: number): number[] {
  const total = values.reduce((a, b) => a + b, 0)
  const rest = values.slice(1).map(v => Math.max(min, Math.round((v / total) * width)))
  return [width - rest.reduce((a, b) => a + b, 0), ...rest]
}

/** เส้นเดียวแบ่งสีตามส่วน; วาดกว้างไว้แล้วให้แอปย่อลงเท่าที่มี */
export function stackSvg(parts: { value: number; color: string }[], h = 8): string {
  const w = 1200
  let x = 0
  const rects = splitWidth(parts.map(p => p.value), w, 12).map((seg, i) => {
    const gap = i < parts.length - 1 ? 4 : 0
    const rect = `<rect x="${x}" width="${seg - gap}" height="${h}" fill="${parts[i]!.color}"/>`
    x += seg
    return rect
  })
  return fluid(
    h,
    `<clipPath id="r"><rect width="100%" height="${h}" rx="${h / 2}"/></clipPath><g clip-path="url(#r)"><svg width="100%" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${rects.join('')}</svg></g>`,
  )
}

/** แถบเลื่อน 3 จุดทั้งเส้น (สูง 24 เผื่อวงเน้นจุดที่ชี้); hover = จุดที่เมาส์ชี้, -1 = ไม่มี */
export function sliderSvg(picked: number, hover = -1): string {
  // จุดอยู่ที่ 12px / กลาง / ขอบขวาลบ 12px โดยไม่ต้องรู้ความกว้างจริง
  const at = (i: number, body: string) => `<svg x="${i * 50}%" overflow="visible"><g transform="translate(${12 - i * 12} 0)">${body}</g></svg>`
  const line = (width: string, fill: string) =>
    `<svg x="12" width="100%" height="24" overflow="visible"><g transform="translate(0 10)"><rect width="${width}" height="4" rx="2" fill="${fill}"/></g></svg>`
  // เส้นยาวเกินขอบขวา 24px: ตัดด้วยกรอบที่แคบกว่า
  const clip = `<clipPath id="c"><rect width="100%" height="24" transform="translate(-12 0)"/></clipPath>`
  const stops = [0, 1, 2].map(i => {
    const halo = i === hover ? `<circle cy="12" r="11" fill="${GRAY}" fill-opacity=".22"/>` : ''
    const dot =
      i === picked
        ? `<circle cy="12" r="6" fill="#fff" stroke="${GRAY}" stroke-width="4"/>`
        : `<circle cy="12" r="4" fill="${i < picked ? GRAY : '#b4b8be'}"/>`
    return at(i, halo + dot)
  })
  const passed = picked === 2 ? '100%' : picked === 1 ? '50%' : ''
  return fluid(24, `${clip}<g clip-path="url(#c)">${line('100%', TRACK)}${passed === '50%' ? `<svg width="50%" height="24">${line('200%', GRAY)}</svg>` : passed ? line(passed, GRAY) : ''}</g>${stops.join('')}`)
}

// ---------- ตัวควบคุม ----------

/** สวิตช์: เทา = ปิด, เขียว = เปิด */
export function switchSvg(on: boolean): string {
  return `<svg ${XMLNS} width="34" height="20" viewBox="0 0 34 20"><rect width="34" height="20" rx="10" fill="${on ? GREEN : 'rgba(135,142,152,0.55)'}"/><circle cx="${on ? 24 : 10}" cy="10" r="7.5" fill="#fff"/></svg>`
}

/** สีหลอดโควตาเริ่มต้น */
export const QUOTA_COLORS: Record<QuotaKey, string> = { five: '#7ED69A', week: '#E2574F', context: '#5C9EF2' }
/** สีสำเร็จรูปในช่องเลือกสี */
export const PRESET_COLORS = ['#7ED69A', '#2FA673', '#33B39B', '#62C8F2', '#5C9EF2', '#8B7CF6', '#C060C8', '#E2574F', '#F0A03C']
/** รหัสสีที่ใช้ได้ -> #RRGGBB; ไม่ใช่รหัสสี = undefined (ค่านี้ไปอยู่ใน svg จึงไม่รับอย่างอื่น) */
export function toHex(v: unknown): string | undefined {
  const m = typeof v === 'string' ? /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim()) : null
  if (!m) return undefined
  const d = m[1]!.length === 3 ? [...m[1]!].map(c => c + c).join('') : m[1]!
  return `#${d.toUpperCase()}`
}
export const swatchSvg = (color: string, isPicked = false) =>
  `<svg ${XMLNS} width="24" height="24" viewBox="0 0 24 24">${isPicked ? `<circle cx="12" cy="12" r="10.5" fill="none" stroke="${GRAY}" stroke-width="2"/>` : ''}<circle cx="12" cy="12" r="7.5" fill="${color}"/></svg>`

/** [สี, ความสด, ความสว่าง] แต่ละตัว 0-1 */
export type Hsv = [number, number, number]
export function hsvToHex([hue, sat, val]: Hsv): string {
  const f = (n: number) => {
    const k = (n + hue * 6) % 6
    return Math.round((val - val * sat * Math.max(0, Math.min(k, 4 - k, 1))) * 255)
      .toString(16)
      .padStart(2, '0')
  }
  return `#${f(5)}${f(3)}${f(1)}`.toUpperCase()
}
export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  const hue = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [hue / 6, max === 0 ? 0 : d / max, max]
}
/** เส้นปรับสีหนึ่งตัว: พื้นไล่สีที่จะได้ ปุ่มอยู่ที่ค่าปัจจุบัน */
export function channelSvg(i: 0 | 1 | 2, hsv: Hsv): string {
  const stops = i === 0 ? [0, 1, 2, 3, 4, 5, 6].map(n => n / 6) : [0, 1]
  const color = (v: number) => hsvToHex(hsv.map((x, k) => (k === i ? v : i === 0 ? 1 : x)) as Hsv)
  const grad = stops.map(v => `<stop offset="${v.toFixed(3)}" stop-color="${color(v)}"/>`).join('')
  const v = hsv[i]!
  return fluid(
    16,
    `<linearGradient id="g">${grad}</linearGradient><rect y="4" width="100%" height="8" rx="4" fill="url(#g)"/><svg x="${(v * 100).toFixed(1)}%" overflow="visible"><circle cx="${(8 - v * 16).toFixed(1)}" cy="8" r="6" fill="${i === 0 ? color(v) : hsvToHex(hsv)}" stroke="#fff" stroke-width="2.5"/><circle cx="${(8 - v * 16).toFixed(1)}" cy="8" r="7.5" fill="none" stroke="${GRAY}"/></svg>`,
  )
}

// ---------- ตัวละคร ----------

// คาบหาร 1 วินาทีลงตัว: แผงวาดใหม่ทุกวินาทีแล้วท่าเต้นไม่กระตุก
const DANCE_CSS = `<style>.dance .bd{animation:sway .5s steps(2) infinite;transform-box:fill-box;transform-origin:50% 100%}.dance .al{animation:arm .5s steps(1) infinite}.dance .ar{animation:arm .5s steps(1) infinite -.25s}.dance .l1{animation:leg .5s steps(1) infinite}.dance .l2{animation:leg .5s steps(1) infinite -.25s}@keyframes sway{0%,100%{transform:translate(-1px,0)}50%{transform:translate(1px,-1px)}}@keyframes arm{50%{transform:translateY(-5px)}}@keyframes leg{50%{transform:translateY(-1px)}}@media (prefers-reduced-motion:reduce){.dance g{animation:none!important}}</style>`

export type Stage = RoleId
export const STAGES: Stage[] = ['light', 'standard', 'careful']

// ตัวโตขึ้นตามระดับงาน: กว้าง/สูงตัว, ความยาวขา, ตำแหน่งขา, ขนาดแขน, ขนาดตาและระยะตาจากขอบตัว
const GROWTH: Record<Stage, { w: number; h: number; leg: number; legs: [number, number, number, number]; arm: [number, number]; eye: [number, number]; ex: number }> = {
  light: { w: 12, h: 9, leg: 2, legs: [0, 3, 7, 10], arm: [3, 3], eye: [3, 4], ex: 2 },
  standard: { w: 14, h: 11, leg: 3, legs: [1, 4, 8, 11], arm: [3, 4], eye: [2, 3], ex: 3 },
  careful: { w: 16, h: 12, leg: 4, legs: [1, 5, 9, 13], arm: [4, 4], eye: [2, 3], ex: 3 },
}

/** Claude ตัวเล็ก โตขึ้นตามระดับงาน (เด็กเล็ก → นักเรียน → ผู้ใหญ่ใส่แว่น)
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
  let over = '' // อยู่บนตา (แว่น, หมวก)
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
  if (stage === 'careful') {
    // แว่นกลม: กรอบตัดมุม, เลนส์ใสจาง ๆ
    under += rects('#fff', eyeX.map(x => [x - 1, ey - 1, 4, 4]), ' fill-opacity="0.35"')
    over += rects(
      '#1F1E1D',
      eyeX.flatMap(x => [[x - 1, ey - 2, 4, 1], [x - 1, ey + 3, 4, 1], [x - 2, ey - 1, 1, 4], [x + 3, ey - 1, 1, 4]]).concat([[eyeX[0] + 4, ey, eyeX[1] - eyeX[0] - 6, 1]]),
    )
  }
  const badge = done
    ? '<circle cx="25" cy="23" r="5.5" fill="#22a05a"/><path d="M22.3 23.1l1.9 1.9 3.4-3.8" fill="none" stroke="#fff" stroke-width="1.5"/>'
    : bad
      ? '<circle cx="25" cy="23" r="5.5" fill="#d0453f"/><path d="M23 21l4 4M27 21l-4 4" stroke="#fff" stroke-width="1.5"/>'
      : ''
  return `<svg ${XMLNS} width="40" height="38" viewBox="0 0 31 29">${live ? DANCE_CSS : ''}<g class="${live ? 'dance' : ''}"><g class="l1">${legRects(legs[0], legs[2])}</g><g class="l2">${legRects(legs[1], legs[3])}</g><g class="bd">${rects(body, [[x0, top, w, h]])}${under}${rects('#1F1E1D', eyes)}${over}<g class="al">${rects(body, [[x0 - aw, armY, aw, ah]])}</g><g class="ar">${rects(body, [[x0 + w, armY, aw, ah]])}</g></g></g>${badge}</svg>`
}

// ---------- แถบเหนือช่องพิมพ์ ----------

/** มิเตอร์ 3 แท่ง: ขยับเมื่อมีงานที่กำลังทำ, ดับเมื่อไม่มี */
export function meterSvg(isLive: boolean): string {
  const levels = [0, 1, 2].map(i => {
    const x = 3 + i * 6
    const lit = isLive
      ? `<svg x="${x}" y="2" width="4" height="14"><g class="l" style="animation-delay:-${(1.2 + i * 0.6).toFixed(1)}s"><rect width="4" height="14" fill="#35A876"/></g></svg>`
      : ''
    return `<rect x="${x}" y="2" width="4" height="14" fill="#5E5850"/>${lit}`
  })
  const gaps = [4, 7, 10, 13].map(y => `<rect x="3" y="${y}" width="16" height="1" fill="#2A2621"/>`).join('')
  const css = isLive
    ? '<style>.l{transform:translateY(7px);animation:l 3.4s ease-in-out infinite}@keyframes l{0%,100%{transform:translateY(9px)}18%{transform:translateY(5px)}36%{transform:translateY(8px)}55%{transform:translateY(3px)}72%{transform:translateY(8px)}88%{transform:translateY(6px)}}@media (prefers-reduced-motion:reduce){.l{animation:none}}</style>'
    : ''
  return `<svg ${XMLNS} width="22" height="18" viewBox="0 0 22 18">${css}<rect width="22" height="18" rx="3" fill="#2A2621"/>${levels.join('')}${gaps}</svg>`
}

const REMOTE_COLOR: Record<RemoteState['status'], string> = { off: GRAY, starting: '#f59e0b', on: GREEN, error: RED }
/** icon Remote control: ปิด = เทามีขีดทับ, กำลังเปิด = ส้ม, เปิด = เขียว, เปิดไม่ได้ = แดงมีขีดทับ */
export function remoteSvg(status: RemoteState['status']): string {
  const laptop = '<path d="M6 15V7.5A2 2 0 0 1 8 5.5h8a2 2 0 0 1 2 2V15"/><path d="M3.5 15h17v1.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'
  // ขีดทับเว้นช่องรอบเส้นด้วย mask จะได้ไม่ต้องรู้สีพื้น
  const body =
    status === 'off' || status === 'error'
      ? `<mask id="m"><rect width="24" height="24" fill="#fff" stroke="none"/><path d="M3 3l18 18" stroke="#000" stroke-width="5"/></mask><g mask="url(#m)">${laptop}</g><path d="M4 4l16 16"/>`
      : laptop
  return `<svg ${XMLNS} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${REMOTE_COLOR[status]}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`
}

export const PANE_KEY_W = 70
/** ปุ่มนูนสีส้ม: สูง 21 + ขอบล่าง 1 */
export const paneKeySvg = (label: string) =>
  `<svg ${XMLNS} width="${PANE_KEY_W}" height="22" viewBox="0 0 ${PANE_KEY_W} 22"><linearGradient id="k" x2="0" y2="1"><stop stop-color="#F58A4A"/><stop offset="1" stop-color="#EE6A1F"/></linearGradient><rect y="1" width="${PANE_KEY_W}" height="21" rx="5" fill="#C4520F"/><rect width="${PANE_KEY_W}" height="21" rx="5" fill="url(#k)"/><text x="${PANE_KEY_W / 2}" y="15" text-anchor="middle" font-family="-apple-system,'Segoe UI','Leelawadee UI',sans-serif" font-size="12" font-weight="700" fill="#2A1406">${label}</text></svg>`
