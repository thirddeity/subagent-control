import type { Run } from '../types'

/** ช่วงเวลาที่ถือว่างานที่เพิ่งเสร็จยัง "สด" (spawn ซ้ำในช่วงนี้ = ทำซ้ำ) */
const RECENT_MS = 15 * 60 * 1000
const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'for', 'in', 'on', 'with', 'from', 'by', 'at', 'is', 'it', 'this', 'that',
  'again', 're', 'ซ้ำ', 'อีกครั้ง', 'ใหม่',
])

/** ตัดคำ: ภาษาไทยไม่มีช่องว่างคั่นคำ จึงใช้ Intl.Segmenter ถ้า runtime มี */
function splitWords(text: string): string[] {
  const chunks = text.split(/[^\p{L}\p{M}\p{N}_.\/-]+/u).filter(Boolean)
  const Seg = (Intl as unknown as { Segmenter?: new (l: string, o: { granularity: 'word' }) => { segment(t: string): Iterable<{ segment: string; isWordLike?: boolean }> } }).Segmenter
  if (!Seg) return chunks
  const seg = new Seg('th', { granularity: 'word' })
  return chunks.flatMap(c =>
    /[\u0E00-\u0E7F]/.test(c) ? [...seg.segment(c)].filter(x => x.isWordLike !== false).map(x => x.segment) : [c],
  )
}

/** คำสำคัญของงาน: คำใน description + path/ชื่อไฟล์ที่ prompt อ้างถึง */
export function taskKey(description: string, prompt: string): string[] {
  const words = splitWords(description.toLowerCase())
    .map(w => w.replace(/^[.\/-]+|[.\/-]+$/g, ''))
    .filter(w => (w.length > 1 || /\d/.test(w)) && !STOP.has(w))
  const files = (prompt.slice(0, 4000).match(/[\w.\/-]*[\w-]+\.[a-z]{1,5}\b/gi) ?? [])
    .map(f => f.toLowerCase().replace(/^\.\//, ''))
    .filter(f => /[\/]/.test(f) || /\.(tsx?|jsx?|py|go|rs|java|kt|swift|rb|php|cs|vue|svelte|sql|md|json|ya?ml)$/.test(f))
  return [...new Set([...words, ...files.map(f => `file:${f}`)])]
}

function similarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0
  const sb = new Set(b)
  const inter = a.filter(x => sb.has(x)).length
  return inter / (a.length + b.length - inter)
}

const normDesc = (d: string) => d.toLowerCase().replace(/\s+/g, ' ').trim()

/** ไฟล์ context ที่ brief มักอ้างร่วมกัน (แผน, เอกสาร, config) — ไม่ใช่เป้าหมายของงาน */
const isContextFile = (k: string) =>
  /\.(md|mdx|txt|lock)$/.test(k) || /(^|\/)(package(-lock)?\.json|tsconfig[\w.-]*\.json|claude\.md|agents\.md|readme\.[a-z]+)$/.test(k)
/** กริยาทั่วไปที่ไม่บอกเป้าหมาย */
const GENERIC = new Set([
  'review', 'check', 'fix', 'run', 'test', 'tests', 'implement', 'update', 'add', 'find', 'search', 'read', 'verify',
  'รีวิว', 'ตรวจ', 'แก้', 'แก้ไข', 'รัน', 'เทสต์', 'ทดสอบ', 'ค้นหา', 'หา', 'อ่าน', 'เพิ่ม', 'เขียน',
])

type Kind = 'check' | 'plan' | 'find' | 'run' | 'edit'
const EDIT = /\b(fix|implement|write|add|update|edit|refactor|rename|create|remove|delete)\b|แก้|เขียน|เพิ่ม|สร้าง|ลบ/
const KINDS: [Kind, RegExp][] = [
  ['check', /\b(review|check|verify|audit)\b|รีวิว|ตรวจ/],
  ['plan', /\b(design|plan|architect|analy[sz]e|advise)\b|ออกแบบ|วางแผน|วิเคราะห์/],
  ['find', /\b(search|find|explore|locate|investigate|research|read|look\s?(up|for))\b|ค้นหา|ค้นคว้า|หาไฟล์|หาข้อมูล|สำรวจ|อ่าน/],
  ['run', /\b(run|test|tests|build|lint|typecheck)\b|รัน|เทสต์|ทดสอบ/],
  ['edit', EDIT],
]
/** กลุ่มของงานดูจากกริยาตัวแรกใน description ไม่ดูระดับ: รีวิวกับแก้ไฟล์เดียวกันเป็นคนละงานแม้ใช้ระดับเดียวกัน */
export function groupOf(type: string, description: string): Kind | 'other' {
  const t = description.toLowerCase()
  const hits = KINDS.map(([kind, re]) => ({ kind, at: t.search(re) })).filter(h => h.at >= 0)
  if (hits.length > 0) return hits.reduce((a, b) => (b.at < a.at ? b : a)).kind
  return type === 'Explore' ? 'find' : type === 'Plan' ? 'plan' : 'other'
}

/** งานสองงานคือ "ที่เดิม" ไหม: กลุ่มเดียวกัน และ description เดียวกัน หรือคำสำคัญ/ไฟล์เป้าหมายทับกันเกือบหมด */
export function sameTask(
  a: { type: string; description: string; key?: string[] },
  b: { type: string; description: string; key?: string[] },
  min: number,
  byFiles: boolean,
): boolean {
  if (groupOf(a.type, a.description) !== groupOf(b.type, b.description)) return false
  // "Review and fix X" ขึ้นต้นเหมือน "Review X" แต่ต้องแก้ไฟล์ด้วย = คนละงาน
  if (EDIT.test(a.description.toLowerCase()) !== EDIT.test(b.description.toLowerCase())) return false
  const ka = a.key ?? taskKey(a.description, '')
  const kb = b.key ?? taskKey(b.description, '')
  const fa = ka.filter(k => k.startsWith('file:') && !isContextFile(k))
  const fb = kb.filter(k => k.startsWith('file:') && !isContextFile(k))
  const fileSim = fa.length > 0 && fb.length > 0 ? similarity(fa, fb) : undefined
  // description เดียวกันแต่ชี้ไฟล์คนละชุด (เช่น "Fix failing tests" คนละ package) = คนละงาน
  if (fileSim !== undefined && fileSim < 0.3) return false
  if (normDesc(a.description) !== '' && normDesc(a.description) === normDesc(b.description)) return true
  // ไฟล์เป้าหมายชุดเดียวกัน + มีคำบอกเป้าหมายร่วมกัน = ที่เดิม แม้ description ต่างกัน
  if (byFiles && fileSim !== undefined && fileSim >= 0.8) {
    const wa = ka.filter(k => !k.startsWith('file:') && !GENERIC.has(k))
    const wb = new Set(kb.filter(k => !k.startsWith('file:') && !GENERIC.has(k)))
    if (wa.some(w => wb.has(w))) return true
  }
  return similarity(ka.filter(k => !k.startsWith('file:') || !isContextFile(k)), kb.filter(k => !k.startsWith('file:') || !isContextFile(k))) >= min
}

/** สถานะที่ยังถือว่าทำงานอยู่ (pending/running/waiting/idle) */
const isActive = (status: string) => status !== 'completed' && status !== 'failed' && status !== 'killed'

export type Duplicate = { kind: 'running' | 'recent'; id: string; description: string; type: string; name?: string; endedAt?: number }

/** หา sub-agent ที่ทำงานเดียวกันอยู่ (ยังรันอยู่จริง) หรือเพิ่งทำเสร็จ */
export function findDuplicate(
  want: { type: string; description: string; key: string[] },
  live: ReadonlyArray<{ id: string; description: string; type: string; status: string; name?: string; key?: string[] }>,
  runs: Run[],
  now: number,
  sinceMs: number,
): Duplicate | undefined {
  const keyOf = (id: string) => runs.find(r => r.agentId === id)?.key
  for (const a of live) {
    if (!isActive(a.status)) continue
    if (sameTask({ ...a, key: a.key ?? keyOf(a.id) }, want, 0.6, true)) {
      return { kind: 'running', id: a.id, description: a.description, type: a.type, name: a.name }
    }
  }
  // งานที่เพิ่งเสร็จ: เฉพาะงานอ่านอย่างเดียว (รีวิว/ค้นหา) ใน session นี้ — รันเทสต์หรือแก้โค้ดซ้ำหลังแก้เป็นเรื่องปกติ
  const g = groupOf(want.type, want.description)
  if (g !== 'check' && g !== 'plan' && g !== 'find') return undefined
  const activeIds = new Set(live.filter(a => isActive(a.status)).map(a => a.id))
  for (const r of [...runs].reverse()) {
    if (r.workflow || r.status !== 'done' || r.endedAt === undefined || now - r.endedAt > RECENT_MS || activeIds.has(r.agentId)) continue
    if (r.startedAt < sinceMs) continue
    if (sameTask(r, want, 0.8, false)) {
      return { kind: 'recent', id: r.agentId, description: r.description, type: r.type, endedAt: r.endedAt }
    }
  }
  return undefined
}

export function duplicateReason(d: Duplicate, now: number): string {
  const who = `"${d.description}" (${d.type}, id ${d.id}${d.name ? `, ชื่อ ${d.name}` : ''})`
  if (d.kind === 'running') {
    return [
      `งานนี้ซ้ำกับ sub-agent ที่กำลังทำอยู่: ${who}.`,
      'Do not start another agent on the same target. Wait for that agent\'s result' +
        (d.name ? `, or send it extra instructions with SendMessage to "${d.name}"` : '') +
        '. Do not do this work yourself in the main thread either.',
    ].join(' ')
  }
  const mins = Math.max(1, Math.round((now - (d.endedAt ?? now)) / 60000))
  return [
    `งานนี้เพิ่งทำเสร็จไปเมื่อ ${mins} นาทีที่แล้วโดย ${who}.`,
    'Use that agent\'s result instead of redoing it. Only if the code changed after it finished, spawn again with a description that names what changed, and limit the brief to those changes.',
  ].join(' ')
}
