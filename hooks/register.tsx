import { atom, read, update } from 'claude-code'
import type { Color, Elements, EngineInterface, Register, RenderElement, TurnUsage } from 'claude-code'

import type {
  Config,
  DelegationMode,
  EffortChoice,
  HistoryRange,
  LimitSnap,
  ModelChoice,
  ModelDay,
  Picker,
  RemoteState,
  RingKey,
  RoleId,
  RoleRule,
  Run,
  Tab,
  Tokens,
  UsageSnap,
} from '../types'
import { duplicateReason, findDuplicate, taskKey } from './dedupe'
import {
  BAR_H,
  DARK,
  ICON_BACK,
  ICON_CUBE,
  ICON_GEAR,
  ICON_USAGE,
  PICKED,
  RING,
  RING_PRESETS,
  RINGS_PX,
  STACK_H,
  barSvg,
  checkSvg,
  claudeSvg,
  effortIcon,
  inkFor,
  modelLook,
  ringsSvg,
  splitWidth,
  stackSvg,
  STAGES,
  swatchSvg,
  switchSvg,
  remoteSvg,
} from './svg'
import type { Stage } from './svg'

const PANE = 'subagent-control'
// release.sh เขียนเลขนี้ให้ตรงกับ .claude-plugin/plugin.json ทุกครั้งที่ปล่อย
const VERSION = '0.2.1'
const TITLE = 'sub-agents'
const AGENT_PREFIX = 'subagent-control:'
const MAX_RUNS = 500
const MAX_MODEL_DAYS = 400
const STALE_MS = 2 * 60 * 60 * 1000

// ---------- roles ----------

type RoleDef = {
  id: RoleId
  name: string
  hint: string
  forModel: string
  when: string
  prompt: string
  defaults: RoleRule
}

/** กติการ่วมของทุกระดับ: ระดับบอกความยาก ส่วนงานเป็นประเภทไหน brief เป็นคนบอก */
const WORKER_PROMPT = [
  'You own one well-scoped task. It can be any kind of work: code, documents, research, design, planning, review, data or running commands; do it to the standard of that craft.',
  'Do exactly what the brief asks and do not widen its scope. If the brief asks only for an answer (a review, search, research or plan), do not edit files.',
  'If the brief names a skill, or a skill available to you clearly fits the task, load it with the Skill tool before you start and follow it within the limits of the brief.',
  'For facts outside the project, read primary sources instead of relying on memory, cite them, and say what you could not verify. Never invent a fact, API name or URL.',
  'If a decision the brief does not settle would change the result, report it as an open question instead of guessing.',
  'Check your work before reporting, then report briefly: the result, files changed if any, how you checked it, and open questions.',
].join(' ')

// เรียงจากยากไปเบา; แบ่งตามความยาก ไม่ใช่ประเภทงาน จึงรับงานเอกสาร/ออกแบบ/ค้นคว้าได้ทุกระดับ
const ROLES: RoleDef[] = [
  {
    id: 'hardest',
    name: 'ยากที่สุด',
    hint: 'ปัญหาที่ระดับอื่นแก้ไม่ได้',
    forModel:
      'Hardest tier, any kind of work: problems that resisted a lower tier, very subtle logic, or the most demanding design or analysis. A reserve: use only when the task clearly needs it.',
    when: 'a problem a lower tier already failed at, or one that is clearly exceptional. A reserve, not a default',
    prompt: 'This task is exceptionally hard. Find and confirm the real cause or core difficulty before you commit to an approach.',
    defaults: { enabled: true, model: 'claude-opus-5-5', effort: 'max' },
  },
  {
    id: 'complex',
    name: 'ซับซ้อน',
    hint: 'ยังไม่รู้คำตอบ ต้องสืบหรือคิดเอง',
    forModel:
      'Complex tier, any kind of work: the answer or approach is not known yet. Root-cause investigation, unfamiliar code, architecture, a new design direction, open-ended research.',
    when: 'work that needs insight: unclear cause, unfamiliar material, a design or plan from scratch, anything where a wrong first approach is expensive',
    prompt: 'The approach is not known yet. Explore first, weigh the alternatives, and explain why you chose yours.',
    defaults: { enabled: true, model: 'claude-opus-5-5', effort: 'xhigh' },
  },
  {
    id: 'careful',
    name: 'ละเอียด',
    hint: 'รู้วิธีแล้ว แต่พลาดไม่ได้',
    forModel:
      'Careful tier, any kind of work: the approach is clear but mistakes are costly. Reviews of code or documents, delicate refactors, work with many edge cases.',
    when: 'work that needs thoroughness: reviews, delicate multi-file changes, documents where details matter',
    prompt: 'Mistakes are costly here. List what must stay true and the edge cases before you start, and check each one at the end.',
    defaults: { enabled: true, model: 'claude-opus-5-5', effort: 'high' },
  },
  {
    id: 'standard',
    name: 'ทั่วไป',
    hint: 'งานปกติที่โจทย์ชัด',
    forModel:
      'Standard tier, any kind of work with a clear brief: implement a feature, write a document, build a screen from a decided design, look something up and summarize it.',
    when: 'ordinary work with a clear brief, including writing documents, building a decided design and focused research',
    prompt: 'The brief is clear. Follow it and stay consistent with what is already there.',
    defaults: { enabled: true, model: 'claude-sonnet-5-5', effort: 'medium' },
  },
  {
    id: 'light',
    name: 'เบา',
    hint: 'งานซ้ำ ค้นหา รันคำสั่ง',
    forModel:
      'Light tier, any mechanical work: search and read files, run tests, builds or commands and summarize the result, renames, formatting, small fixes. Fast and cheap.',
    when: 'mechanical work: searching, running tests, builds or commands, renames, formatting, small isolated fixes',
    prompt: 'This is mechanical work. Be quick and report only what matters, with file paths and line numbers where they help.',
    defaults: { enabled: true, model: 'claude-haiku-5-5', effort: 'low' },
  },
]
/** ชื่อ role ก่อนเปลี่ยนเป็นระดับ: ประวัติเก่ายังอ้างถึง */
const OLD_ROLE_NAMES: Record<string, string> = {
  advisor: 'วางแผน / รีวิว',
  explorer: 'ค้นหาโค้ด',
  researcher: 'ค้นคว้า',
  coder: 'เขียนโค้ด',
  runner: 'รันเทสต์ / build',
}
const ROLE_BY_ID = Object.fromEntries(ROLES.map(r => [r.id, r])) as Record<RoleId, RoleDef>

const DEFAULT_CONFIG: Config = {
  enabled: true,
  roles: {
    hardest: ROLE_BY_ID.hardest.defaults,
    complex: ROLE_BY_ID.complex.defaults,
    careful: ROLE_BY_ID.careful.defaults,
    standard: ROLE_BY_ID.standard.defaults,
    light: ROLE_BY_ID.light.defaults,
  },
  maxParallel: 0,
  saverAt: 0,
  hideBand: false,
  mode: 'normal',
  ringColors: {},
}
const EMPTY_USAGE: UsageSnap = { at: 0, startedAt: 0, limits: [], contextWindow: 0 }

const tabAtom = atom({ plugin: 'subagent-control', key: 'tab' } as const, 'main')
const pickerAtom = atom({ plugin: 'subagent-control', key: 'picker' } as const, '')
const remoteAtom = atom({ plugin: 'subagent-control', key: 'remote' } as const, { status: 'off' } as RemoteState)
const rangeAtom = atom({ plugin: 'subagent-control', key: 'range' } as const, 'today')
const paneOpenAtom = atom({ plugin: 'subagent-control', key: 'paneOpen' } as const, false)
const configAtom = atom({ plugin: 'subagent-control', key: 'config' } as const, DEFAULT_CONFIG, {
  shape: 'config-3',
})
const runsAtom = atom({ plugin: 'subagent-control', key: 'runs' } as const, [] as Run[], { shape: 'runs-2' })
const modelUsageAtom = atom({ plugin: 'subagent-control', key: 'modelUsage' } as const, [] as ModelDay[], {
  shape: 'model-usage-1',
})
const sessionModelsAtom = atom({ plugin: 'subagent-control', key: 'sessionModels' } as const, [] as ModelDay[])
const noticeAtom = atom({ plugin: 'subagent-control', key: 'notice' } as const, '')
/** เดินทุกวินาทีเมื่อมีงานที่กำลังทำ เพื่อให้แผงวาดเวลาใหม่ */
const tickAtom = atom({ plugin: 'subagent-control', key: 'tick' } as const, 0)
const dedupedAtom = atom({ plugin: 'subagent-control', key: 'deduped' } as const, 0)
const usageAtom = atom({ plugin: 'subagent-control', key: 'usage' } as const, EMPTY_USAGE, {
  shape: 'usage-1',
})

const MODEL_OPTS: { value: ModelChoice; label: string }[] = [
  { value: 'claude-opus-5-6', label: 'Opus 5.6' },
  { value: 'claude-opus-5-5', label: 'Opus 5.5' },
  { value: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
  { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { value: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  { value: 'claude-fable-5-2', label: 'Fable 5.2' },
  { value: 'inherit', label: 'เหมือน main' },
]
const EFFORT_OPTS: { value: EffortChoice; label: string }[] = [
  { value: 'default', label: 'auto' },
  { value: 'low', label: 'low' },
  { value: 'medium', label: 'medium' },
  { value: 'high', label: 'high' },
  { value: 'xhigh', label: 'xhigh' },
  { value: 'max', label: 'max' },
]
const PARALLEL_OPTS = ['0', '1', '2', '3', '4', '6', '8'].map(v => ({
  value: v,
  label: v === '0' ? 'ไม่จำกัด' : `${v} ตัว`,
}))
const SAVER_OPTS = ['0', '50', '70', '80', '90'].map(v => ({
  value: v,
  label: v === '0' ? 'ปิด' : `≥ ${v}%`,
}))
const MODE_OPTS: { value: DelegationMode; label: string; hint: string }[] = [
  { value: 'economy', label: 'ประหยัด', hint: 'แบ่งเฉพาะงานใหญ่ ใช้ระดับต่ำไว้ก่อน รีวิวเบา ๆ' },
  { value: 'normal', label: 'ปกติ', hint: 'วางแผน แบ่งงานพร้อมกัน รีวิวงานทุกชิ้นแบบจับผิด' },
  { value: 'max', label: 'เค้นสมอง', hint: 'แบ่งละเอียด ใช้ระดับสูงไว้ก่อน มีคนรีวิวซ้ำอิสระ' },
]
const modeOf = (cfg: Config): DelegationMode => (MODE_OPTS.some(o => o.value === cfg.mode) ? cfg.mode! : 'normal')
const RING_OPTS: { key: RingKey; label: string }[] = [
  { key: 'week', label: '7 วัน' },
  { key: 'five', label: '5 ชั่วโมง' },
  { key: 'context', label: 'Context' },
]
/** สีที่เลือกไว้ถ้าเป็น #rrggbb (ค่าใน store ไปอยู่ใน svg จึงไม่รับอย่างอื่น) ไม่งั้นสีเริ่มต้น */
function ringColor(cfg: Config, k: RingKey): string {
  const c = cfg.ringColors?.[k]
  return c && /^#[0-9a-f]{6}$/i.test(c) ? c : RING[k]
}
const RANGE_OPTS: { value: HistoryRange; label: string }[] = [
  { value: 'session', label: 'เซสชันนี้' },
  { value: 'today', label: 'วันนี้' },
  { value: 'week', label: '7 วัน' },
  { value: 'all', label: 'ทั้งหมด' },
]

// ---------- helpers ----------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

function roleOf(type: string): RoleId | undefined {
  if (type.startsWith(AGENT_PREFIX)) {
    const id = type.slice(AGENT_PREFIX.length)
    return id in ROLE_BY_ID ? (id as RoleId) : undefined
  }
  if (type === 'Explore') return 'light'
  if (type === 'Plan') return 'careful'
  return type === 'general-purpose' ? 'standard' : undefined
}

/** ร่าง Claude ตามระดับที่ spawn: เฉพาะ agent ของ mod นี้, type อื่น (Explore, general-purpose ฯลฯ) = standard */
function stageOf(type: string): Stage {
  const id = type.startsWith(AGENT_PREFIX) ? type.slice(AGENT_PREFIX.length) : ''
  return (STAGES as string[]).includes(id) ? (id as Stage) : 'standard'
}

// ---------- กันงานซ้ำ ----------

/** spawn ที่กำลังเริ่ม (ยังไม่อยู่ใน $.agent.list): กัน Agent call หลายตัวในข้อความเดียวหลุดซ้ำกัน */
let inflight: { id: string; description: string; type: string; status: string; key: string[] }[] = []
let inflightSeq = 0
/** เวลาเริ่ม session นี้: งานของ session ก่อนไม่นับเป็น "เพิ่งเสร็จ" */
let sessionStartedAt = 0

/** agent ที่ยังทำงานอยู่: ถามจาก engine ($.agent.list) ถ้ามี ไม่งั้นใช้ประวัติของ mod เอง */
async function liveAgents($: EngineInterface, runs: Run[], now: number) {
  try {
    return await $.agent.list()
  } catch {
    // engine เก่าหรือ list ล้มเหลว: ใช้ประวัติแทน
  }
  return runs
    .filter(r => isLive(r, now))
    .map(r => ({ id: r.agentId, description: r.description, type: r.type, status: 'running' as const }))
}

function fmtTok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return String(Math.round(n))
}
const pad2 = (n: number) => String(n).padStart(2, '0')
const fmtClock = (ms: number) => {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
function fmtDur(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} วิ`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m} นาที ${s % 60} วิ` : `${Math.floor(m / 60)} ชม. ${m % 60} นาที`
}
function bar(pct: number, width: number): string {
  const w = Math.max(4, width)
  const n = Math.max(0, Math.min(w, Math.round((pct / 100) * w)))
  return '█'.repeat(n) + '░'.repeat(w - n)
}
const TH_DAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
const timeTh = (ms: number) => `${fmtClock(ms)} น.`
function fmtWhen(ms: number, now: number): string {
  const d = new Date(ms)
  const dayKey = (x: Date) => x.toDateString()
  const today = new Date(now)
  const tomorrow = new Date(now + 86_400_000)
  const date = `${d.getDate()} ${TH_MONTHS[d.getMonth()]}`
  if (dayKey(d) === dayKey(today)) return `วันนี้ (${TH_DAYS[d.getDay()]} ${date}) ${timeTh(ms)}`
  if (dayKey(d) === dayKey(tomorrow)) return `พรุ่งนี้ (${TH_DAYS[d.getDay()]} ${date}) ${timeTh(ms)}`
  return `${TH_DAYS[d.getDay()]} ${date} ${timeTh(ms)}`
}
function fmtLeft(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `อีก ${m} นาที`
  const h = Math.floor(m / 60)
  if (h < 24) return `อีก ${h} ชม. ${m % 60} นาที`
  return `อีก ${Math.floor(h / 24)} วัน ${h % 24} ชม.`
}
/** [เวลารีเซ็ต, เวลาคงเหลือ] — แสดงคนละแถว */
function fmtReset(s: string | undefined, now: number, timeOnly = false): [string, string] {
  if (!s) return ['', '']
  const t = Date.parse(s)
  if (Number.isNaN(t)) return [`รีเซ็ต ${s}`, '']
  // ราย 5 ชม. รีเซ็ตภายในไม่กี่ชั่วโมงอยู่แล้ว ไม่ต้องบอกวัน
  return [`รีเซ็ต ${timeOnly ? timeTh(t) : fmtWhen(t, now)}`, fmtLeft(t - now)]
}
const LIMIT_LABEL: Record<string, string> = {
  five_hour: '5 ชั่วโมง',
  seven_day: '7 วัน',
  seven_day_opus: '7 วัน (Opus)',
  seven_day_sonnet: '7 วัน (Sonnet)',
  spend_limit: 'วงเงิน',
}
const STATUS_LABEL: Record<Run['status'], string> = {
  running: 'กำลังทำ',
  done: 'เสร็จ',
  failed: 'ผิดพลาด',
  aborted: 'ถูกหยุด',
  denied: 'ถูกบล็อก',
  unknown: 'ไม่ทราบผล',
}
/** เครื่องหมายแทน Claude ตัวเล็กเมื่อวาดรูปไม่ได้ */
const TASK_MARK: Record<Run['status'], [string, Color]> = {
  running: ['●', 'suggestion'],
  done: ['✓', 'success'],
  failed: ['✗', 'error'],
  aborted: ['✗', 'inactive'],
  denied: ['✗', 'inactive'],
  unknown: ['○', 'inactive'],
}
function modelName(m: string): string {
  if (m === 'inherit') return 'เหมือน main'
  const hit = /(opus|sonnet|haiku|fable)-(\d+)-(\d+)/i.exec(m)
  if (hit) return `${hit[1]![0]!.toUpperCase()}${hit[1]!.slice(1).toLowerCase()} ${hit[2]}.${hit[3]}`
  for (const k of ['opus', 'sonnet', 'haiku', 'fable']) if (m.toLowerCase().includes(k)) return k[0]!.toUpperCase() + k.slice(1)
  return m || '?'
}
const roleLabel = (r: Run['role']) => ROLE_BY_ID[r as RoleId]?.name ?? OLD_ROLE_NAMES[r] ?? 'อื่น ๆ'
const sumTok = (t: Tokens) => t.input + t.output + t.cacheRead + t.cacheWrite
const totalTok = (r: Run) => sumTok(r) + (r.pending ? sumTok(r.pending) : 0)
const NO_TOKENS: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
const toTokens = (u: Partial<TurnUsage>): Tokens => ({
  input: u.input_tokens ?? 0,
  output: u.output_tokens ?? 0,
  cacheRead: u.cache_read_input_tokens ?? 0,
  cacheWrite: u.cache_creation_input_tokens ?? 0,
})
const addTokens = <T extends Tokens>(a: T, b: Tokens): T => ({
  ...a,
  input: a.input + b.input,
  output: a.output + b.output,
  cacheRead: a.cacheRead + b.cacheRead,
  cacheWrite: a.cacheWrite + b.cacheWrite,
})
const DAY_MS = 86_400_000
const startOfDay = (ms: number) => new Date(new Date(ms).toDateString()).getTime()
/** บวก token ของ 1 turn ลงแถวของ (วัน, model) นั้น */
function addModelUsage(list: ModelDay[], at: number, u: TurnUsage): ModelDay[] {
  const model = u.model ?? ''
  const add = (d: ModelDay): ModelDay => ({ ...addTokens(d, toTokens(u)), turns: d.turns + 1 })
  if (list.some(d => d.at === at && d.model === model)) return list.map(d => (d.at === at && d.model === model ? add(d) : d))
  return [...list, add({ at, model, ...NO_TOKENS, turns: 0 })]
}
/** token แยกตาม model: thread หลัก (days) + sub-agents (runs) เรียงมากไปน้อย */
function tokensByModel(days: ModelDay[], runs: Run[]): [string, { main: number; sub: number }][] {
  const byModel = new Map<string, { main: number; sub: number }>()
  const slot = (m: string) => {
    const k = modelName(m)
    const g = byModel.get(k) ?? { main: 0, sub: 0 }
    byModel.set(k, g)
    return g
  }
  for (const d of days) slot(d.model).main += sumTok(d)
  for (const r of runs) slot(r.model).sub += totalTok(r)
  return [...byModel.entries()].sort((x, y) => y[1].main + y[1].sub - (x[1].main + x[1].sub))
}
/** เวลาที่รอบปัจจุบันเริ่ม: งานที่ถูกเรียกให้ทำต่อนับจากตอนทำต่อ */
const roundStart = (r: Run) => r.resumedAt ?? r.startedAt
const isLive = (r: Run, now: number) => r.status === 'running' && now - roundStart(r) < STALE_MS
/**
 * ราย 5 ชม.: engine ส่งมาเฉพาะรอบที่มีข้อมูลล่าสุด พอรอบหมดและยังไม่มีข้อความใหม่ รอบนี้จะหายไป
 * (หรือยังเป็นตัวเลขเก่าที่เลยเวลารีเซ็ตแล้ว) จึงถือเป็น 0% เสมอเมื่อเป็นบัญชีที่มีขีดจำกัด
 */
function freshLimits(limits: LimitSnap[], now: number): LimitSnap[] {
  if (limits.length === 0) return limits
  const fresh = limits.map(l =>
    l.kind === 'five_hour' && l.resetsAt && Date.parse(l.resetsAt) <= now ? { ...l, percent: 0, resetsAt: undefined } : l,
  )
  return fresh.some(l => l.kind === 'five_hour') ? fresh : [{ kind: 'five_hour', percent: 0 }, ...fresh]
}

// ---------- writers ----------

/**
 * ไฟล์ store ใช้ร่วมกันทุก session: อ่านค่าล่าสุดแล้วเปลี่ยนเฉพาะส่วนของตัวเอง
 * ถ้ามี session อื่นเขียนแทรก (version ไม่ตรง) ให้อ่านใหม่แล้วลองอีกครั้ง
 */
async function mutateStore($: EngineInterface, key: string, fn: (stored: unknown) => unknown) {
  for (let i = 0; i < 20; i++) {
    const held = (await $.store.get(key, { isVersioned: true })) as { value: unknown; version?: unknown } | undefined
    // Claude Code รุ่นเก่า (เช่น 2.1.325) ไม่รู้จัก version และคืนค่าตรง ๆ: ยังรวมกับค่าล่าสุดได้ แต่กันเขียนแทรกไม่ได้
    if (typeof held?.version !== 'number') return $.store.set(key, fn(held))
    if ((await $.store.set(key, fn(held.value), { ifVersion: held.version })).isSet) return
  }
  throw new Error(`บันทึก ${key} ไม่ได้: session อื่นเขียนอยู่ตลอด`)
}
const listOf = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

type ConfigPatch = Partial<Omit<Config, 'roles'>> & { roles?: Partial<Record<RoleId, Partial<RoleRule>>> }
function parseConfig(v: unknown): Config {
  if (!isObj(v)) return DEFAULT_CONFIG
  const c = v as Partial<Config>
  const { bandHidden: _old, ...rest } = c as Partial<Config> & { bandHidden?: unknown }
  return { ...DEFAULT_CONFIG, ...rest, roles: { ...DEFAULT_CONFIG.roles, ...c.roles } }
}
function patchConfig(c: Config, { roles = {}, ...top }: ConfigPatch): Config {
  const next = { ...c, ...top, roles: { ...c.roles } }
  for (const id of Object.keys(roles) as RoleId[]) next.roles[id] = { ...next.roles[id], ...roles[id] }
  return next
}
/** รับเฉพาะค่าที่เปลี่ยน ค่าที่ session อื่นตั้งไว้จึงไม่ถูกทับ */
async function setConfig($: EngineInterface, patch: ConfigPatch) {
  const v = await update($, configAtom, c => patchConfig(c, patch))
  await mutateStore($, 'config-2', s => patchConfig(parseConfig(s), patch))
  // คำอธิบาย Agent tool เปลี่ยนตามสวิตช์ (มีผลใน thread ใหม่ ส่วน thread นี้ agent.spawn ยังบล็อก/ปล่อยตามจริง)
  try {
    $.ui.invalidate('tool.describe')
  } catch {
    // engine ที่ไม่รองรับ: คำอธิบายใหม่มีผลใน session ถัดไป
  }
  return v
}
async function setRole($: EngineInterface, id: RoleId, patch: Partial<RoleRule>) {
  const v = await setConfig($, { roles: { [id]: patch } })
  await syncAgent($, id, v)
}
/** แก้หรือเพิ่มงานเดียว; undefined = ยังไม่มีในประวัติ */
async function putRun($: EngineInterface, id: string, fn: (r: Run | undefined) => Run) {
  const runs = await update($, runsAtom, list => {
    const run = fn(list.find(r => r.agentId === id))
    return upsertRun(list, run)
  })
  const run = runs.find(r => r.agentId === id)
  if (run) await mutateStore($, 'runs-2', s => upsertRun(listOf<Run>(s), run))
}
function upsertRun(list: Run[], run: Run): Run[] {
  const has = list.some(r => r.agentId === run.agentId)
  return (has ? list.map(r => (r.agentId === run.agentId ? run : r)) : [...list, run]).slice(-MAX_RUNS)
}
async function clearRuns($: EngineInterface) {
  await update($, runsAtom, () => [])
  await $.store.set('runs-2', [])
}

async function recordMainUsage($: EngineInterface, now: number, u: TurnUsage) {
  const add = (l: ModelDay[]) => addModelUsage(l, startOfDay(now), u).slice(-MAX_MODEL_DAYS)
  await update($, modelUsageAtom, add)
  await update($, sessionModelsAtom, l => addModelUsage(l, 0, u))
  await mutateStore($, 'model-usage-1', s => add(listOf<ModelDay>(s)))
}

/** ลงทะเบียน role เป็น agent type ให้ Claude เลือกใช้ได้ (model + effort ตามที่ตั้ง) */
async function syncAgent($: EngineInterface, id: RoleId, cfg: Config) {
  const def = ROLE_BY_ID[id]
  const rule = cfg.roles[id]
  await $.agent.register({
    name: id,
    description: def.forModel,
    prompt: `${WORKER_PROMPT} ${def.prompt}`,
    model: rule.model,
    ...(rule.effort !== 'default' ? { effort: rule.effort } : {}),
  })
}

/** วิธีแบ่งงานตามโหมด; normal มาจากวิธีของ savvy-flow (วางแผน → แบ่งงานพร้อมกัน → รีวิวแบบจับผิด ส่งกลับได้ไม่เกิน 2 รอบ) */
const MODE_POLICY: Record<DelegationMode, string[]> = {
  economy: [
    'Delegation mode: economy (the user wants to save usage):',
    '- Delegate only steps big enough to be worth a brief; do small steps yourself. Prefer one agent over several.',
    '- Give each a self-contained brief: what to do, where (files, docs), constraints, the definition of done, and how to verify it.',
    '- Pick the cheapest tier that can do the task; when unsure between two, take the lower one. Never use hardest unless the user asks for it.',
    '- Review lightly: read the report and the diff, and re-run the verification only if the report is vague. Do not spawn another agent to re-check the work.',
    '- Accept the work, or return it once with a precise list of defects. After one return round, re-plan or ask the user.',
    '- Never delegate final judgment or design decisions: workers report, you decide.',
  ],
  normal: [
    'Delegation mode: normal:',
    '- Plan first: split the request into tasks, each with a self-contained brief: what to do, where (files, docs), constraints, the definition of done, and how to verify it.',
    '- Pick the cheapest tier that gets the task right the first time; when unsure between two, take the higher one. hardest is a reserve: use it only when a task clearly qualifies.',
    '- complex is for insight, careful for thoroughness. A task that needs both is split: complex investigates and writes the brief, careful implements it.',
    '- Run independent tasks in parallel in one message; chain dependent ones, passing each result into the next brief.',
    '- Do not implement in parallel with your workers: while they run, wait for them or prepare the next briefs.',
    '- Review every worker report adversarially, as a claim and not a fact: read the actual diff or output, check it against the brief, and re-run the verification when that is cheap. Do not spawn another agent just to re-check the same work.',
    '- Then accept it, or return it to the same or a higher tier with a precise list of defects. After two return rounds on one task, re-plan or ask the user.',
    '- Never delegate final judgment or design decisions: workers report, you decide.',
  ],
  max: [
    'Delegation mode: max (the user wants the most thorough result):',
    '- Plan first and split the work finely: one clear goal per task, each with a self-contained brief: what to do, where (files, docs), constraints, the definition of done, and how to verify it.',
    '- When unsure between two tiers, take one tier higher. hardest is for tasks that clearly need it or that a lower tier failed.',
    '- complex is for insight, careful for thoroughness. A task that needs both is split: complex investigates and writes the brief, careful implements it.',
    '- Run independent tasks in parallel in one message; chain dependent ones. Do not implement in parallel with your workers.',
    '- Review every worker report adversarially yourself: read the actual diff or output, check it against the brief, and always re-run the verification yourself.',
    '- For every non-trivial change, also start one independent careful-tier review of the result: a fresh agent given the code and the brief, not your conclusion. This is the one extra review; do not re-dispatch it for the same code.',
    '- Then accept it, or return it to the same or a higher tier with a precise list of defects. After two return rounds on one task, re-plan or ask the user.',
    '- Never delegate final judgment or design decisions: workers report, you decide.',
  ],
}

/** คำสั่งใน system prompt ตอนเปิด sub-agents (ว่าง = ไม่ใส่) */
function delegationPolicy(cfg: Config): string {
  if (!cfg.enabled) return ''
  const on = ROLES.filter(r => cfg.roles[r.id]?.enabled !== false)
  if (on.length === 0) return ''
  const lines = on.map(r => `- \`${AGENT_PREFIX}${r.id}\` — ${r.when}.`)
  return [
    '# Sub-agents (turned on by the user)',
    'The user switched on the Sub-agents panel: they want work delegated to sub-agents rather than done entirely in this thread. This takes precedence over any general advice to avoid spawning agents or to do small searches yourself.',
    'Do this on your own initiative: the user does not have to mention sub-agents, a tier or a skill. At the start of every request, and again when the work changes phase, decide which skills fit and which steps to delegate, then do it without asking first.',
    'For a delegated step that a skill fits, name the exact skill in the brief so the sub-agent loads it.',
    'This initiative covers how the work is done, not what is done: keep to what the user asked, and still get their yes for anything that publishes, sends, deletes, spends money or is otherwise hard to undo, even when a skill includes that step. Answer plain questions and conversation directly.',
    'Use the Agent tool with these sub-agent types (each already runs on the model and effort the user picked for it):',
    ...lines,
    'Tiers are by difficulty, not by kind of work: each takes code, documents, research, design, planning, review or commands.',
    ...MODE_POLICY[modeOf(cfg)],
    'How to delegate:',
    '- Delegate every step worth a brief of its own; keep only quick single-file edits, one-off commands and the final integration in this thread.',
    '- Prefer these types over the built-in Explore, Plan and general-purpose agents.',
    '- Say in the brief what kind of work it is and what to return. For a review, search, research or plan, write "do not edit files": no tier is locked to read-only.',
    '- Sub-agents cannot see one another; you hand work between them. Gather facts first (from the project and from docs or the web, in parallel), then plan or design, then make the change, then check it. Paste the findings and their sources into the next brief.',
    '- If a step depends on how a library, API, tool or standard behaves and you are not certain, have it looked up before anyone builds on it. Treat unverified items as open questions.',
    '- Start independent sub-agents in the same message so they run in parallel; wait for their results instead of redoing their work.',
    '- One agent per task: never start a second agent, of any tier, on the same task while one is running, and never redo a review or search finished in this session unless the code changed since. Before each spawn, recall which agents are still running (background ones too, and after a context summary) and wait for them or message them with SendMessage instead. A duplicate spawn is denied with the agent it collides with.',
    '- Review each piece once. Re-review only what changed after the review, and say what changed in the brief; never re-dispatch the same review batch.',
    '- Give each a self-contained brief (goal, files, what is already known, what to report back), since it does not see this conversation.',
    '- Check what a sub-agent reports yourself before you tell the user it is done.',
    '- If a spawn is denied because the user capped how many run at once or turned a tier off, do that step yourself. If it is denied as a duplicate, do not do that work yourself either; wait for or reuse the other agent\'s result.',
    '- When the user asks whether sub-agents are being used, answer from the Agent calls you actually made.',
  ].join('\n')
}

/** ต่อท้ายคำอธิบายของ Skill tool: ใช้ skill เองโดยผู้ใช้ไม่ต้องเอ่ยชื่อ */
const SKILL_POLICY = [
  '# Use skills on your own initiative (turned on by the user)',
  'The user wants matching skills used without having to name them. Before the first edit or command of a request, and again when the work changes phase (investigate, build, write, review), check the skill list. If a skill clearly fits the work, calling this tool is the first step of that work, even when you could do it without the skill.',
  'Pick the most specific one, skip this when nothing fits or for a plain question, and do not load the same skill again while its instructions are still in this conversation. Never start a skill that says only the user may start it. A skill does not widen the request: still get the user\'s yes for anything that publishes, sends, deletes, spends money or is otherwise hard to undo.',
].join('\n')

async function refreshUsage($: EngineInterface) {
  const u = await $.session.usage()
  const at = await $.clock.now()
  await update($, usageAtom, () => ({
    at,
    startedAt: u.startedAt,
    limits: u.rateLimits.map(l => ({ kind: l.kind, percent: l.percentUsed, resetsAt: l.resetsAt })),
    contextPercent: u.context.percent,
    contextTokens: u.context.tokens,
    contextWindow: u.context.window,
  }))
}

const isNoSurface = (reason: string) => reason.startsWith('no-surface')

async function openPane($: EngineInterface) {
  const res = await $.ui.open({ id: PANE, title: TITLE })
  await update($, paneOpenAtom, () => true)
  return res
}
async function closePane($: EngineInterface) {
  await $.ui.close({ id: PANE })
  await update($, paneOpenAtom, () => false)
}

// ---------- remote control ----------

/** child ของ `claude remote-control`; อยู่ได้เท่าที่ module นี้ยังโหลดอยู่ */
let remoteChild: { return: (v: never) => unknown } | undefined

const APP_SESSIONS = 'ccd_session_mgmt'
/** เรียกแอป desktop เรื่อง session นี้; undefined = ไม่มีแอป (terminal) หรือแอปไม่ตอบ */
async function callApp($: EngineInterface, tool: string, args: Record<string, unknown> = {}) {
  try {
    const { content, isError } = await $.mcp.call(APP_SESSIONS, tool, { session_id: 'self', ...args })
    return { isError, text: content.map(c => (c.type === 'text' ? String(c.text) : '')).join('') }
  } catch {
    return undefined
  }
}
/** ให้สวิตช์ตรงกับ Remote Control ที่เปิดจากแอปเอง ซึ่ง mod ไม่ได้รับแจ้งเมื่อเปลี่ยน */
async function syncRemote($: EngineInterface) {
  if (remoteChild) return
  const res = await callApp($, 'get_session')
  if (!res || res.isError) return
  let state: unknown
  try {
    state = (JSON.parse(res.text) as { remoteControlState?: unknown }).remoteControlState
  } catch {
    return
  }
  const status = state === 'on' ? 'on' : state === 'connecting' ? 'starting' : 'off'
  const now = await read($, remoteAtom)
  // เขียนเฉพาะตอนเปลี่ยน: ทุกครั้งที่เขียน แผงจะวาดใหม่
  if (remoteChild || (status === 'off' ? !now.isApp : now.isApp && now.status === status)) return
  await update($, remoteAtom, (): RemoteState => (status === 'off' ? { status } : { status, isApp: true }))
}

async function startRemote($: EngineInterface) {
  await syncRemote($)
  if (remoteChild || (await read($, remoteAtom)).isApp) return
  const child = $.process.spawn({ argv: ['claude', 'remote-control'] })
  child.result?.catch(() => undefined) // ปิดกลางทาง = reject เสมอ ไม่ใช่ความผิดพลาด
  remoteChild = child as unknown as typeof remoteChild
  const mine = remoteChild
  await update($, remoteAtom, (): RemoteState => ({ status: 'starting' }))
  void (async () => {
    let out = ''
    let failed = ''
    try {
      for await (const { text } of child) {
        out = (out + text).slice(-8000)
        // eslint-disable-next-line no-control-regex
        const url = /https:\/\/claude\.ai\/[^\s\x07\x1b]+(?=[\s\x07\x1b])/.exec(out)?.[0]
        if (url && remoteChild === mine) {
          await update($, remoteAtom, (r): RemoteState => (r.url === url ? r : { status: 'on', url }))
        }
      }
    } catch (err) {
      failed = String((err as Error)?.message ?? err)
    }
    // กดปิดเอง: stopRemote จัดสถานะไปแล้ว
    if (remoteChild !== mine) return
    remoteChild = undefined
    // eslint-disable-next-line no-control-regex
    const last = out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/[\r\n]+/).map(l => l.trim()).filter(Boolean).pop()
    await update($, remoteAtom, (): RemoteState => ({ status: 'error', detail: (failed || last || 'หยุดทำงานโดยไม่บอกสาเหตุ').slice(0, 200) }))
  })()
}
async function stopRemote($: EngineInterface) {
  if ((await read($, remoteAtom)).isApp) {
    const res = await callApp($, 'set_remote_control', { enabled: false })
    if (!res || res.isError) {
      await update($, remoteAtom, r => ({ ...r, detail: (res?.text || 'แอปไม่ตอบ').slice(0, 200) }))
      return
    }
    await update($, remoteAtom, (): RemoteState => ({ status: 'off' }))
    return
  }
  const child = remoteChild
  remoteChild = undefined
  await update($, remoteAtom, (): RemoteState => ({ status: 'off' }))
  await child?.return(undefined as never)
}

// ---------- register ----------

/** นับรอบที่แผงวาดจริง (ไม่นับรอบที่คืนภาพเดิมจาก cache) */
let paneDraws = 0

/**
 * ปุ่มรูปที่แผงกับแถบใช้ร่วมกัน; ที่ใส่รูปในปุ่มไม่ได้จะเป็นปุ่มข้อความ
 * draw (เฉพาะแผง): ใส่เลขรอบวาดในทุกรูป แอป desktop ย้าย <img> ที่ src ซ้ำจากแผงเก่าไปแผงใหม่
 * ระหว่างสลับ แผงเก่าหดตอนปุ่มที่กดยังถือ focus แล้ว scroll กระโดด; src ไม่ซ้ำ = ไม่ย้าย
 */
function widgets(els: Elements[keyof Elements], surface: string, draw?: number) {
  const { Box, Button } = els
  // terminal มี Svg ในตารางแต่วาดเป็นกล่องว่าง
  const Svg = surface !== 'terminal' && 'Svg' in els ? els.Svg : undefined
  const svg = (source: string, alt: string, width?: number, height?: number) =>
    Svg ? (
      <Svg
        source={draw === undefined ? source : source.replace(/<\/svg>\s*$/, `<!--${draw}--></svg>`)}
        alt={alt}
        width={width}
        height={height}
      />
    ) : null
  // Claude Code รุ่นเก่า (เช่น 2.1.325) ไม่รับ Svg ในปุ่มและทิ้งทั้งแผง: ลองก่อน ไม่ได้ก็ใช้ข้อความ
  const canIcon = (() => {
    try {
      return Svg !== undefined && Boolean(<Button key="probe" label="-" onPress={() => {}}>{svg(ICON_GEAR, '-', 18, 18)}</Button>)
    } catch {
      return false
    }
  })()
  // แอปตัดกรอบปุ่มให้เฉพาะปุ่ม plain ที่ข้างในเป็น Box (card); ใช้ได้เมื่อ canIcon เท่านั้น
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bareBtn = (key: string, label: string, onPress: () => Promise<unknown>, children: any) => (
    <Button key={key} label={label} plain onPress={onPress}>
      <Box flexDirection="column">{children}</Box>
    </Button>
  )
  const iconBtn = (key: string, label: string, icon: string, onPress: () => Promise<unknown>) =>
    canIcon ? (
      bareBtn(key, label, onPress, svg(icon, label, 22, 22))
    ) : (
      <Button key={key} variant="secondary" onPress={onPress}>
        {label}
      </Button>
    )
  /** label = สิ่งที่จะเกิดเมื่อกด ใช้เป็นชื่อปุ่มและเป็นข้อความเมื่อวาดสวิตช์ไม่ได้ */
  const switchBtn = (key: string, status: RemoteState['status'], label: string, onPress: () => Promise<unknown>) =>
    canIcon ? (
      bareBtn(key, label, onPress, svg(switchSvg(status), '', 40, 24))
    ) : (
      <Button key={key} variant={status === 'off' ? 'primary' : 'secondary'} dimColor={status === 'on'} onPress={onPress}>
        {label}
      </Button>
    )
  return { Svg, svg, canIcon, bareBtn, iconBtn, switchBtn }
}

export const register: Register = on => {
  let scrolledAt = 0
  let drawn: { key: string; tree: RenderElement } | undefined

  on('session.start', async ($, e, next) => {
    const cfg = parseConfig(await $.store.get('config-2'))
    await update($, configAtom, () => cfg)

    const storedModels = await $.store.get('model-usage-1')
    if (Array.isArray(storedModels)) await update($, modelUsageAtom, () => storedModels as ModelDay[])
    await update($, sessionModelsAtom, () => [])
    await update($, dedupedAtom, () => 0)
    inflight = []
    sessionStartedAt = await $.clock.now()
    // โหลดใหม่ = engine ปิด child ตัวเก่าไปแล้ว
    await update($, remoteAtom, () => ({ status: 'off' }))
    await syncRemote($)

    const storedRuns = await $.store.get('runs-2')
    if (Array.isArray(storedRuns)) {
      await update($, runsAtom, () =>
        (storedRuns as Run[]).map(r => (r.status === 'running' ? { ...r, status: 'unknown' as const } : r)),
      )
    }

    await $.command.register({
      name: 'subagents',
      description:
        'เปิด/ปิดแผง sub-agents (on/off = เปิดปิดการใช้ sub-agents, band = ซ่อน/แสดงแถบเหนือช่องพิมพ์, mode = economy/normal/max)',
      argumentHint: '[on|off|band|mode <economy|normal|max>]',
    })
    $.clock.every(1000, () => {
      void (async () => {
        const at = await $.clock.now()
        // กำลังเลื่อนแผงอยู่: รอก่อน วาดใหม่ตอนนี้หน้าจะเด้ง
        if (at - scrolledAt < 1000) return
        if ((await read($, runsAtom)).some(r => isLive(r, at))) await update($, tickAtom, () => at)
      })()
    })
    $.clock.every(5000, () => {
      void (async () => {
        // ปุ่ม Remote control อยู่บนแถบ: ตามแอปไว้ตลอดที่แถบแสดง
        if (!(await read($, configAtom)).hideBand) await syncRemote($)
      })()
    })
    let notice = ''
    for (const role of ROLES) {
      await syncAgent($, role.id, cfg).catch(err => {
        notice = `ลงทะเบียน ${ROLE_BY_ID[role.id].name} ไม่ได้: ${String((err as Error)?.message ?? err).slice(0, 120)}`
      })
    }

    const panes = await $.ui.panes().catch(() => [])
    if (panes.some(p => p.id === PANE)) {
      await update($, paneOpenAtom, () => true)
    } else {
      const opened = await openPane($)
      // no-surface ตอนเริ่ม session เป็นเรื่องปกติในแอป desktop: แผงยังเปิดค้างไว้
      // และจะถูกวาดเองเมื่อ surface ต่อเข้ามา (session.attach) — ไม่ต้องเตือน
      if (!opened.isPlaced && !isNoSurface(opened.reason)) {
        notice = notice || `แผง sub-agents ยังแสดงไม่ได้: ${opened.reason}`
      }
    }
    await update($, noticeAtom, () => notice)

    await refreshUsage($).catch(() => undefined)
    return next(e)
  })

  // /clear และ /resume เปลี่ยน session โดยไม่มี session.start: เริ่มนับ thread หลักใหม่ให้ตรงกับ session id
  on('session.end', async ($, e, next) => {
    await update($, sessionModelsAtom, () => [])
    return next(e)
  })

  on('command.run', { command: 'subagents' }, async ($, e) => {
    const arg = String(e.args ?? '').trim().toLowerCase()
    if (arg === 'on' || arg === 'off') {
      await setConfig($, { enabled: arg === 'on' })
      return { text: arg === 'on' ? 'sub-agents: เปิดใช้งานแล้ว' : 'sub-agents: ปิดแล้ว Claude จะทำงานเองใน thread หลัก' }
    }
    if (arg === 'band') {
      const v = await setConfig($, { hideBand: !(await read($, configAtom)).hideBand })
      return { text: v.hideBand ? 'ซ่อนแถบ sub-agents เหนือช่องพิมพ์แล้ว' : 'แสดงแถบ sub-agents เหนือช่องพิมพ์แล้ว' }
    }
    if (arg === 'mode' || arg.startsWith('mode ')) {
      const want = arg.slice(4).trim()
      const opt = MODE_OPTS.find(o => o.value === want)
      if (!opt) {
        const now = modeOf(await read($, configAtom))
        const cur = MODE_OPTS.find(o => o.value === now)!
        return { text: `โหมดแบ่งงานตอนนี้: ${cur.label} (${cur.value}) · ใช้ /subagents mode economy|normal|max` }
      }
      await setConfig($, { mode: opt.value })
      return { text: `โหมดแบ่งงาน: ${opt.label} (มีผลกับคำอธิบาย Agent tool ตั้งแต่ข้อความถัดไป)` }
    }
    if (await read($, paneOpenAtom)) {
      await closePane($)
      return { text: 'ปิดแผง sub-agents แล้ว' }
    }
    const opened = await openPane($)
    return {
      text: opened.isPlaced ? 'เปิดแผง sub-agents แล้ว' : `แผง sub-agents ยังแสดงไม่ได้: ${opened.reason}`,
    }
  })

  // surface ต่อเข้ามาทีหลัง session.start: ล้างคำเตือนเรื่องแผงที่ค้างอยู่ (ถ้ามี)
  on('session.attach', async ($, e, next) => {
    const res = await next(e)
    const notice = await read($, noticeAtom)
    if (notice.startsWith('แผง sub-agents ยังแสดงไม่ได้')) await update($, noticeAtom, () => '')
    return res
  })

  // ปิดแผงจากปุ่มปิดของแอป ก็ให้สถานะตรงกัน
  on('ui.close', { id: PANE }, async ($, e, next) => {
    await update($, paneOpenAtom, () => false)
    return next(e)
  })

  on('ui.scroll', { requestId: PANE }, async ($, e, next) => {
    scrolledAt = await $.clock.now()
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    const at = await $.clock.now()
    await update($, usageAtom, u => ({
      at,
      startedAt: u.startedAt,
      limits: e.rateLimits.map(l => ({ kind: l.kind, percent: l.percentUsed, resetsAt: l.resetsAt })),
      contextPercent: e.context.percent,
      contextTokens: e.context.tokens,
      contextWindow: e.context.window,
    }))
    return next(e)
  })

  // ทางหลัก: ต่อท้ายคำอธิบายของ Agent tool (ที่เดียวกับคำแนะนำเดิม "ไม่แน่ใจก็อย่า spawn")
  // เพราะ prompt.compose อาจถูก plugin อื่นที่รันก่อนข้ามไป (เช่น cc-plugin-sec-default)
  on('tool.describe', { tool: 'Agent' }, async ($, e, next) => {
    const res = await next(e)
    const text = delegationPolicy(await read($, configAtom))
    return text ? { ...res, description: `${res.description}\n\n${text}` } : res
  })

  on('tool.describe', { tool: 'Skill' }, async ($, e, next) => {
    const res = await next(e)
    return (await read($, configAtom)).enabled ? { ...res, description: `${res.description}\n\n${SKILL_POLICY}` } : res
  })

  // ซ่อน role ที่ปิดอยู่ (หรือทั้งหมดเมื่อปิดสวิตช์หลัก) จากรายการที่ Claude เห็น
  on('agent.offer', async ($, e, next) => {
    if (!e.agent.startsWith(AGENT_PREFIX)) return next(e)
    const cfg = await read($, configAtom)
    const id = e.agent.slice(AGENT_PREFIX.length) as RoleId
    if (!cfg.enabled || cfg.roles[id]?.enabled === false) return { isOffered: false }
    return next(e)
  })

  // ตัดสินว่าจะให้แตก sub-agent ไหม และ role นั้นใช้ model อะไร
  on('agent.spawn', async ($, e, next) => {
    if (e.resume !== undefined || e.workflow !== undefined) return next(e)

    const cfg = await read($, configAtom)
    const now = await $.clock.now()
    const role = roleOf(e.subagentType)
    const rule = role ? cfg.roles[role] : undefined
    const base: Run = {
      agentId: '',
      sessionId: await $.session.id(),
      role: role ?? 'other',
      type: e.subagentType,
      description: e.description,
      model: e.model ?? '',
      // effort ที่ตั้งให้ระดับนี้มีผลเฉพาะ agent type ของ mod นี้ (syncAgent); turn.step แทนด้วยค่าจริงทีหลัง
      ...(rule && e.subagentType.startsWith(AGENT_PREFIX) && rule.effort !== 'default' ? { effort: rule.effort } : {}),
      background: e.background,
      startedAt: now,
      status: 'running',
      ...NO_TOKENS,
      turns: 0,
      durationMs: 0,
    }
    // บล็อกแล้วไม่บันทึกลงประวัติ (ผู้ใช้ไม่ต้องการเห็น) — Claude ยังได้เหตุผลไปทำเองต่อ
    const deny = async (reason: string) => ({ deny: reason })

    if (!cfg.enabled) return deny('ผู้ใช้ปิด sub-agents ไว้ ให้ทำงานนี้เองใน thread หลัก')
    if (role && rule && !rule.enabled && e.subagentType.startsWith(AGENT_PREFIX)) {
      return deny(`ผู้ใช้ปิดระดับ ${ROLE_BY_ID[role].name} ไว้ ให้ทำงานนี้เองหรือใช้ระดับอื่น`)
    }
    const key = taskKey(e.description, e.prompt)
    // agent ลูกที่ sub-agent แตกเอง: ไม่เทียบ (ปัญหางานซ้ำเกิดที่ thread หลัก และลูกส่งข้อความหา agent สายอื่นไม่ได้)
    const guard = !e.fork && e.parentAgentId === undefined
    let model = e.model
    if (!e.fork && rule && rule.enabled) {
      model = rule.model === 'inherit' ? e.parentModel : rule.model
      if (cfg.saverAt > 0) {
        const five = freshLimits((await read($, usageAtom)).limits, now).find(l => l.kind === 'five_hour')
        if (five && five.percent >= cfg.saverAt) model = 'claude-haiku-5-5'
      }
    }

    const agents = guard ? await liveAgents($, await read($, runsAtom), now) : []
    const runs = await read($, runsAtom)
    // ตรวจ + จองช่องแบบ synchronous (ห้ามมี await คั่น) เพื่อให้ call ที่มาพร้อมกันเห็นกัน
    if (cfg.maxParallel > 0) {
      const running = new Set([...runs.filter(r => isLive(r, now)).map(r => r.agentId), ...inflight.map(x => x.id)]).size
      if (running >= cfg.maxParallel) {
        return deny(`มี sub-agents ทำงานอยู่ ${running} ตัว ครบจำนวนที่ผู้ใช้อนุญาตแล้ว รอให้ตัวที่ทำอยู่เสร็จก่อน`)
      }
    }
    if (guard) {
      const dup = findDuplicate(
        { type: e.subagentType, description: e.description, key },
        [...agents, ...inflight],
        runs,
        now,
        sessionStartedAt,
      )
      if (dup) {
        try {
          $.ui.toast(`กันงานซ้ำ: "${e.description}" ซ้ำกับ "${dup.description}" ${dup.kind === 'running' ? 'ที่กำลังทำอยู่' : 'ที่เพิ่งเสร็จ'}`)
        } catch {
          // surface ที่ไม่มี toast
        }
        await update($, dedupedAtom, n => n + 1)
        return deny(duplicateReason(dup, now))
      }
    }
    const slot = { id: `inflight-${++inflightSeq}`, description: e.description, type: e.subagentType, status: 'pending', key }
    inflight.push(slot)

    let res: Awaited<ReturnType<typeof next>>
    try {
      res = await next({ ...e, model })
      if (res.deny === undefined && res.agentId !== undefined) {
        const agentId = res.agentId
        slot.id = agentId // ช่วงที่อยู่ทั้งใน inflight และประวัติ นับเป็นตัวเดียว
        await putRun($, agentId, () => ({ ...base, agentId, model: res.model ?? model ?? '', key }))
      }
    } finally {
      inflight = inflight.filter(x => x !== slot)
    }
    return res
  })

  // token สดระหว่าง turn: พักไว้ใน pending ไม่เขียน store ทุก step; จบ turn แล้วใช้ยอดรวมของ turn แทน จึงไม่นับซ้ำ
  on('turn.step', async function* ($, e, next) {
    const id = e.agentId
    const edit = (fn: (r: Run) => Run) => update($, runsAtom, runs => runs.map(r => (r.agentId === id ? fn(r) : r)))
    // ตัวที่จบไปแล้วแต่ถูกเรียกให้ทำต่อ กลับมานับว่ากำลังทำ
    if (id !== undefined && (await read($, runsAtom)).some(r => r.agentId === id && r.status !== 'running')) {
      const now = await $.clock.now()
      await edit(r => ({ ...r, status: 'running', resumedAt: now, endedAt: undefined }))
    }
    const result = yield* next(e)
    const u = result.usage
    if (id !== undefined && u) {
      const effort = e.effort === undefined ? undefined : String(e.effort)
      await edit(r => ({ ...r, model: u.model, effort: effort ?? r.effort, pending: addTokens(r.pending ?? NO_TOKENS, toTokens(u)) }))
    }
    return result
  })

  // เก็บ token ของแต่ละ sub-agent ทุกครั้งที่ loop ของมันจบ turn
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const id = e.agentId
    const u = e.usage
    const now = await $.clock.now()
    if (id === undefined) {
      if (u) await recordMainUsage($, now, u)
      return result
    }
    const sessionId = await $.session.id()
    const status: Run['status'] = e.reason === 'answer' ? 'done' : e.reason === 'aborted' ? 'aborted' : 'failed'
    await putRun($, id, found => {
      const r: Run = found ?? {
        agentId: id,
        sessionId,
        role: 'other',
        type: '?',
        description: '',
        model: '',
        background: false,
        startedAt: now - e.durationMs,
        status: 'running',
        ...NO_TOKENS,
        turns: 0,
        durationMs: 0,
      }
      return {
        // turn ที่ถูกหยุดกลางทางอาจไม่มียอดรวม: ใช้ยอดที่นับสดไว้
        ...addTokens(r, u ? toTokens(u) : (r.pending ?? NO_TOKENS)),
        pending: undefined,
        model: u?.model ?? r.model,
        turns: r.turns + 1,
        durationMs: r.durationMs + e.durationMs,
        endedAt: now,
        status,
      }
    })
    return result
  })

  // ---------- แถบเหนือช่องพิมพ์ ----------

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const cfg = await read($, configAtom)
    if (cfg.hideBand) return next(e)
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Link } = els
    const { Svg, svg, canIcon, bareBtn } = widgets(els, e.surface)
    const remote = await read($, remoteAtom)
    const remoteOn = remote.status === 'on' || remote.status === 'starting'
    const remoteLabel = remoteOn ? 'ปิด Remote control' : 'เปิด Remote control'
    const toggleRemote = () => (remoteOn ? stopRemote($) : startRemote($))
    const remoteBtn = canIcon ? (
      bareBtn('remote', remoteLabel, toggleRemote, svg(remoteSvg(remote.status), remoteLabel, 22, 22))
    ) : (
      <Button key="remote" variant="secondary" onPress={toggleRemote}>
        {remoteLabel}
      </Button>
    )
    const remoteNote =
      remote.status === 'error' ? `Remote control เปิดไม่ได้: ${remote.detail}` : remote.isApp && remote.detail ? `Remote control ปิดไม่ได้: ${remote.detail}` : ''
    const usage = await read($, usageAtom)
    const paneOpen = await read($, paneOpenAtom)
    const five = freshLimits(usage.limits, await $.clock.now()).find(l => l.kind === 'five_hour')
    const sessionId = await $.session.id()
    const runs = (await read($, runsAtom)).filter(r => r.sessionId === sessionId)
    const models = tokensByModel(await read($, sessionModelsAtom), runs)
      .map(([name, g]) => ({ name, value: g.main + g.sub, color: modelLook(name).grad[0] as Color }))
      .filter(m => m.value > 0)
    const label = (m: { name: string; value: number }) => `${m.name} ${fmtTok(m.value)}`
    const cells = splitWidth(models.map(m => m.value), e.props.bodyColumns, 1)
    const modelBar = models.length > 0 && (
      <Box flexDirection="column" gap={Svg ? 1 : 0}>
        {Svg ? (
          svg(stackSvg(models), models.map(label).join(', '), undefined, STACK_H)
        ) : (
          <Box flexDirection="row">
            {models.map((m, i) => (
              <Text key={`cell:${m.name}`} color={m.color}>
                {'█'.repeat(cells[i]!)}
              </Text>
            ))}
          </Box>
        )}
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          <Text dimColor>session นี้ {fmtTok(models.reduce((n, m) => n + m.value, 0))} tokens</Text>
          {models.map(m => (
            <Text key={`model:${m.name}`}>
              <Text color={m.color}>● </Text>
              {label(m)}
            </Text>
          ))}
        </Box>
      </Box>
    )
    return (
      <Box flexDirection="column" gap={Svg ? 1 : 0}>
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
          <Text>
            <Text color={cfg.enabled ? 'success' : 'inactive'}>{cfg.enabled ? '● ' : '○ '}</Text>
            <Text bold>sub-agents</Text>
            <Text dimColor> · {cfg.enabled ? 'ใช้งานอยู่' : 'ปิดอยู่'}</Text>
            {five ? <Text dimColor> · usage 5 ชม. {Math.round(five.percent)}%</Text> : null}
          </Text>
          <Box flexDirection="row" alignItems="center" gap={1}>
            {remote.url ? <Link href={remote.url} label="ลิงก์ Remote" /> : null}
            {remoteBtn}
            {/* แผงเปิดอยู่ = ไม่ต้องมีปุ่ม (ปิดได้จากปุ่มปิดของแผงเอง); ปิดอยู่ถึงแสดงปุ่มเปิด */}
            {!paneOpen && (
              <Button key="band:pane" variant="primary" onPress={() => openPane($)}>
                แสดงแผง
              </Button>
            )}
          </Box>
        </Box>
        {remoteNote ? <Text color="error">{remoteNote}</Text> : null}
        {modelBar}
      </Box>
    )
  })

  // ---------- แผง ----------

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Select, Link } = els
    const tab = await read($, tabAtom)
    const cfg = await read($, configAtom)
    const runs = await read($, runsAtom)
    const usage = await read($, usageAtom)
    const picker = await read($, pickerAtom)
    const range = await read($, rangeAtom)
    const notice = await read($, noticeAtom)
    const deduped = await read($, dedupedAtom)
    const storedDays = await read($, modelUsageAtom)
    const sessionDays = await read($, sessionModelsAtom)
    const mainDays = range === 'session' ? sessionDays : storedDays
    const tick = await read($, tickAtom)
    const sessionId = await $.session.id()
    const cols = e.props.bodyColumns ?? e.viewport?.columns ?? 50
    // engine ขอวาดใหม่ทุกครั้งที่เลื่อน: ส่งรูปชุดใหม่กลางคันทำให้แอป desktop เด้ง จึงคืนภาพเดิมถ้าไม่มีอะไรเปลี่ยน
    // เทียบเนื้อข้อมูล เพราะ read คืนสำเนาใหม่ทุกครั้ง
    const key = JSON.stringify([e.surface, cols, tab, cfg, runs, usage, picker, range, notice, deduped, storedDays, sessionDays, tick, sessionId])
    if (drawn?.key === key) return drawn.tree
    const { Svg, svg, canIcon, bareBtn, iconBtn, switchBtn } = widgets(els, e.surface, ++paneDraws)
    // ธีมมืดแบบการ์ด (แบบที่ 3) วาดบนพื้นที่มี Svg; terminal คงหน้าตาเดิม
    const rich = Svg !== undefined
    const now = await $.clock.now()
    const barW = Math.max(8, Math.min(20, cols - 26))
    const live = runs.filter(r => isLive(r, now))

    // ข้อความรอง: rich ใช้สีเทาฟ้า, terminal ใช้ dim แบบเดิม
    const dimP = { dimColor: true as const }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const card = (key: string, children: any, marginTop = 1) =>
      rich ? (
        <Box
          key={key}
          flexDirection="column"
          borderStyle="round"
          paddingX={2}
          paddingY={1}
          gap={1}
          marginTop={marginTop}
        >
          {children}
        </Box>
      ) : (
        <Box key={key} flexDirection="column">
          {children}
        </Box>
      )

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const heading = (title: string, hint?: string, icon?: string, right?: any) => (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap" marginTop={rich ? 0 : 2}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          <Box flexDirection="row" alignItems="center" gap={1}>
            {icon && svg(icon, title, 18, 18)}
            <Text bold>
              {title}
            </Text>
          </Box>
          {hint && <Text {...dimP}>{hint}</Text>}
        </Box>
        {right ? <Box flexShrink={0}>{right}</Box> : null}
      </Box>
    )

    // แถวฟอร์ม: ป้าย (+คำอธิบาย) ชิดซ้าย ตัวควบคุมชิดขวา แยกกันชัด; แผงแคบตัวควบคุมลงบรรทัดใหม่
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const field = (key: string, label: any, control: any, hint?: string) => (
      <Box key={key} flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {typeof label === 'string' ? <Text>{label}</Text> : label}
          {hint ? <Text {...dimP}>{hint}</Text> : null}
        </Box>
        <Box flexDirection="row" gap={1} flexShrink={0} justifyContent="flex-end">
          {control}
        </Box>
      </Box>
    )

    // แถวมาตรวัด: ป้ายอยู่คอลัมน์ซ้ายกว้างคงที่ แถบกับคำอธิบายอยู่คอลัมน์ขวา จึงตรงกันเสมอ
    const LABEL_W = 16
    const meter = (
      key: string,
      label: string,
      pct: number,
      value: string,
      color: Color,
      sub?: string,
      extra?: string,
      icon?: string,
      grad?: [string, string],
    ) =>
      rich ? (
        <Box key={key} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
            <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1}>
              {icon && svg(icon, label, 18, 18)}
              <Text>{label}</Text>
            </Box>
            <Text bold>
              {value}
            </Text>
          </Box>
          {svg(barSvg(pct, 400, grad ?? [DARK.orange, DARK.claude]), `${label} ${value}`, undefined, BAR_H)}
          {sub ? <Text {...dimP}>{sub}</Text> : null}
          {extra ? <Text {...dimP}>{extra}</Text> : null}
        </Box>
      ) : (
      <Box key={key} flexDirection="row">
        <Box width={LABEL_W} flexShrink={0} flexDirection="row" alignItems="center" gap={1}>
          {icon && svg(icon, label, 18, 18)}
          <Text>{label}</Text>
        </Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          <Text color={color}>{bar(pct, barW)}</Text>
          <Text>
            <Text bold>{value}</Text>
            {sub ? <Text {...dimP}> · {sub}</Text> : null}
          </Text>
          {extra ? <Text {...dimP}>{extra}</Text> : null}
        </Box>
      </Box>
      )

    const statusLine = canIcon ? (
      <Text>
        <Text bold>sub-agents</Text>
        <Text {...dimP}> v{VERSION}</Text>
      </Text>
    ) : (
      <Text>
        <Text color={cfg.enabled ? (rich ? DARK.green : 'success') : 'inactive'}>{cfg.enabled ? '●' : '○'}</Text>
        <Text bold> {cfg.enabled ? 'ใช้งานอยู่' : 'ปิดอยู่'}</Text>
        <Text {...dimP}>  v{VERSION}</Text>
      </Text>
    )

    // ส่วนหัว: ชื่อ + สวิตช์ + ปุ่มตั้งค่า (icon)
    const status = (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
          {statusLine}
          <Box flexDirection="row" alignItems="center" gap={1}>
            {switchBtn('master', cfg.enabled ? 'on' : 'off', cfg.enabled ? 'ปิด sub-agents' : 'เปิด sub-agents', () =>
              setConfig($, { enabled: !cfg.enabled }),
            )}
            {iconBtn('settings', 'ตั้งค่า', ICON_GEAR, () => update($, tabAtom, (): Tab => 'settings'))}
          </Box>
        </Box>
        {deduped > 0 && <Text {...dimP}>กันงานซ้ำแล้ว {deduped} ครั้งใน session นี้</Text>}
        {notice && <Text color="warning">⚠ {notice}</Text>}
      </Box>
    )

    const settingsHead = (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
        <Text bold>ตั้งค่า</Text>
        {iconBtn('back', 'กลับ', ICON_BACK, () => update($, tabAtom, (): Tab => 'main'))}
      </Box>
    )

    const data = (() => {
      const startOfToday = startOfDay(now)
      const from =
        range === 'today' ? startOfToday : range === 'week' ? now - 7 * 86_400_000 : 0
      // ตัดรายการที่ถูกบล็อก (ของเก่าที่เคยบันทึกไว้) ออกจากทุกส่วนของแผง
      const list = runs.filter(r => (range === 'session' ? r.sessionId === sessionId : r.startedAt >= from) && r.status !== 'denied')
      const counted = list
      const byRole = new Map<string, { n: number; tok: number; models: Set<string> }>()
      for (const r of counted) {
        const k = roleLabel(r.role)
        const g = byRole.get(k) ?? { n: 0, tok: 0, models: new Set<string>() }
        g.n++
        g.tok += totalTok(r)
        g.models.add(modelName(r.model))
        byRole.set(k, g)
      }
      const roleRows = [...byRole.entries()].sort((a, b) => b[1].tok - a[1].tok)
      const maxTok = Math.max(1, ...roleRows.map(([, g]) => g.tok))
      // หน้าหลักแสดงของ session นี้เสมอ ไม่ตามช่วงเวลาที่เลือกในหน้าตั้งค่า; ตัวที่ยังทำอยู่แสดงต่อแม้ /clear แล้ว
      const tasks = runs.filter(r => r.status !== 'denied' && (r.sessionId === sessionId || isLive(r, now)))
      const recent = [...tasks].reverse().slice(0, 15)

      // token แยกตามโมเดล: thread หลัก (เก็บรายวัน) + sub-agents (จาก runs)
      const modelRows = tokensByModel(mainDays.filter(d => range === 'session' || d.at + DAY_MS > from), counted)
      const maxModelTok = Math.max(1, ...modelRows.map(([, g]) => g.main + g.sub))
      return { counted, roleRows, maxTok, taskCount: tasks.length, recent, modelRows, maxModelTok }
    })()
    const { counted, roleRows, maxTok, taskCount, recent, modelRows, maxModelTok } = data

    const limits = freshLimits(usage.limits, now)

    // วงแหวนซ้อน: นอก 7 วัน, กลาง 5 ชม., ใน context (terminal วาดเป็นแถบสีเดียวกัน)
    const limitRing = (kind: string, color: Color, ink: string) => {
      const l = limits.find(x => x.kind === kind)
      const [reset, left] = fmtReset(l?.resetsAt, now, kind === 'five_hour')
      const sub = !l ? 'ไม่มีข้อมูล' : left ? `รีเซ็ต${left}` : reset || (kind === 'five_hour' ? 'ยังไม่เริ่มรอบใหม่' : '')
      return { label: LIMIT_LABEL[kind] ?? kind, pct: l?.percent, color, ink, sub }
    }
    const ring = { week: ringColor(cfg, 'week'), five: ringColor(cfg, 'five'), context: ringColor(cfg, 'context') }
    const rings = [
      limitRing('seven_day', ring.week, inkFor(ring.week)),
      limitRing('five_hour', ring.five, inkFor(ring.five)),
      {
        label: 'Context',
        pct: usage.contextWindow > 0 ? (usage.contextPercent ?? 0) : undefined,
        color: ring.context,
        ink: inkFor(ring.context),
        sub: usage.contextWindow > 0 ? `${fmtTok(usage.contextTokens ?? 0)} / ${fmtTok(usage.contextWindow)}` : 'ไม่มีข้อมูล',
      },
    ]
    const pctText = (p: number | undefined) => (p === undefined ? '–' : `${Math.round(p)}%`)
    // สีวงคงที่ จึงเตือนใกล้เต็มที่ข้อความแทน
    const warnColor = (p: number | undefined): Color | undefined =>
      p === undefined || p < 70 ? undefined : p >= 90 ? 'error' : 'warning'
    const otherLimits = limits.filter(l => l.kind !== 'seven_day' && l.kind !== 'five_hour')
    const usageRow = (key: string, label: string, pct: number | undefined, sub: string, color?: Color) => {
      const warn = warnColor(pct)
      return (
        <Box key={key} flexDirection="row" justifyContent="space-between" gap={1}>
          <Text>
            {color ? <Text color={color}>● </Text> : null}
            {label}
            {color ? null : ` ${pctText(pct)}`}
          </Text>
          {warn ? <Text color={warn}>{sub}</Text> : <Text {...dimP}>{sub}</Text>}
        </Box>
      )
    }

    const rangeSelect = (
      <Select key="range" options={RANGE_OPTS} value={range} onSelect={v => update($, rangeAtom, () => v as HistoryRange)} />
    )

    // ----- หน้าหลัก: วงแหวน usage + Tasks -----
    const mainPage = () => (
      <Box flexDirection="column">
        {card('card:usage', [
          rich ? (
            <Box flexDirection="row" justifyContent="center">
              {svg(ringsSvg(rings), rings.map(r => `${r.label} ${pctText(r.pct)}`).join(', '), RINGS_PX, RINGS_PX)}
            </Box>
          ) : null,
          <Box flexDirection="column">
            {rings.map(r =>
              rich
                ? usageRow(`ring:${r.label}`, r.label, r.pct, r.sub, r.color)
                : meter(`ring:${r.label}`, r.label, r.pct ?? 0, pctText(r.pct), r.color, r.sub),
            )}
            {otherLimits.map(l => {
              const [reset, left] = fmtReset(l.resetsAt, now)
              return usageRow(`lim:${l.kind}`, LIMIT_LABEL[l.kind] ?? l.kind, l.percent, left ? `รีเซ็ต${left}` : reset)
            })}
          </Box>,
        ])}

        {card('card:history', [
          heading('Tasks', undefined, undefined, (
            <Text {...dimP}>
              {live.length > 0 ? `กำลังทำ ${live.length} · ` : ''}session นี้ {taskCount}
            </Text>
          )),
          recent.length === 0 ? <Text {...dimP}>session นี้ยังไม่มีงาน</Text> : null,
          ...recent.map(r => {
            const isOn = isLive(r, now)
            const st = r.status === 'running' && !isOn ? 'unknown' : r.status
            const [mark, color] = TASK_MARK[st]
            return (
              <Box key={`run:${r.agentId}`} flexDirection="row" alignItems={rich ? 'center' : 'flex-start'} gap={1}>
                <Box flexShrink={0}>{rich ? svg(claudeSvg(st, stageOf(r.type)), STATUS_LABEL[st], 40, 38) : <Text color={color}>{mark}</Text>}</Box>
                <Box flexDirection="column" flexGrow={1} flexShrink={1}>
                  <Text bold>{r.description || r.type}</Text>
                  <Text {...dimP}>
                    {modelName(r.model)}
                    {r.effort ? ` · ${r.effort}` : ''} · {fmtDur(r.durationMs + (isOn ? now - roundStart(r) : 0))} · {fmtTok(totalTok(r))} tokens
                  </Text>
                </Box>
              </Box>
            )
          }),
        ])}
      </Box>
    )

    // ----- หน้าตั้งค่า -----
    // Select รับแต่ข้อความ: ที่ใส่ icon ในปุ่มได้จึงใช้ปุ่ม icon ที่กางตัวเลือกใต้แถวแทน
    const choice = (id: RoleId, what: 'model' | 'effort', name: string, icon: string) => {
      const key: Picker = `${what}:${id}`
      return bareBtn(key, name, () => update($, pickerAtom, (p): Picker => (p === key ? '' : key)), svg(icon, name, 22, 22))
    }
    const options = (id: RoleId, rule: RoleRule) => {
      const what = picker === `model:${id}` ? 'model' : picker === `effort:${id}` ? 'effort' : undefined
      if (!canIcon || !what || !rule.enabled) return null
      const list =
        what === 'model'
          ? MODEL_OPTS.map(o => ({ ...o, icon: modelLook(o.label).icon }))
          : EFFORT_OPTS.map(o => ({ ...o, icon: effortIcon(o.value) }))
      // ลอยทับแถวถัดไปจากที่ยึดสูง 0: ถ้าแทรกในหน้า ความสูงแผงเปลี่ยนทุกครั้งที่กาง/หุบ แล้ว scroll กระตุก
      return (
        <Box key={`options:${id}`} height={0}>
          <Box
            key={`float:${id}`}
            position="absolute"
            top={0}
            left={0}
            right={0}
            flexDirection="row"
            flexWrap="wrap"
            gap={1}
            padding={1}
            borderStyle="round"
            backgroundColor="userMessageBackground"
          >
            {list.map(o => (
              bareBtn(
                `pick:${what}:${o.value}`,
                o.value === rule[what] ? `${o.label} (ใช้อยู่)` : o.label,
                async () => {
                  await setRole($, id, { [what]: o.value })
                  await update($, pickerAtom, (): Picker => '')
                },
                <Box
                  flexDirection="column"
                  alignItems="center"
                  paddingX={1}
                  backgroundColor={o.value === rule[what] ? PICKED : undefined}
                >
                  {svg(o.icon, '', 18, 18)}
                  <Text>{o.label}</Text>
                </Box>,
              )
            ))}
          </Box>
        </Box>
      )
    }

    const settingsPage = () => (
      <Box flexDirection="column">
        {card('card:models', [
          heading('การใช้ตามโมเดล', `รวม ${fmtTok(modelRows.reduce((t, [, g]) => t + g.main + g.sub, 0))} tokens`, ICON_CUBE, rangeSelect),
          modelRows.length === 0 ? <Text {...dimP}>ยังไม่มีข้อมูลในช่วงนี้ (เริ่มนับตั้งแต่ติดตั้งเวอร์ชันนี้)</Text> : null,
          modelRows.length > 0 ? (
            <Box flexDirection="column" gap={1}>
              {modelRows.map(([k, g]) => {
                const look = modelLook(k)
                return meter(
                  `model:${k}`,
                  k,
                  ((g.main + g.sub) / maxModelTok) * 100,
                  fmtTok(g.main + g.sub),
                  'claude',
                  `main ${fmtTok(g.main)} · sub-agents ${fmtTok(g.sub)}`,
                  undefined,
                  rich ? look.icon : undefined,
                  look.grad,
                )
              })}
            </Box>
          ) : null,
        ])}

        {card('card:roles', [
          heading('ระดับงาน', 'Claude เลือกตามความยาก'),
          <Box flexDirection="column" gap={1}>
            {ROLES.map(def => {
              const rule = cfg.roles[def.id]
              const toggle = () => setRole($, def.id, { enabled: !rule.enabled })
              return (
                <Box key={`level:${def.id}`} flexDirection="column">
                  {field(
                    `row:${def.id}`,
                    <Box flexDirection="row">
                      {canIcon ? (
                        bareBtn(
                          `en:${def.id}`,
                          `${rule.enabled ? 'ปิด' : 'เปิด'}ระดับ${def.name}`,
                          toggle,
                          <Box flexDirection="row" alignItems="center" gap={1}>
                            {svg(checkSvg(rule.enabled), '', 20, 20)}
                            <Box flexDirection="column" flexShrink={1}>
                              <Text bold={rule.enabled} dimColor={!rule.enabled}>
                                {def.name}
                              </Text>
                              <Text {...dimP}>{def.hint}</Text>
                            </Box>
                          </Box>,
                        )
                      ) : (
                        <Button key={`en:${def.id}`} plain onPress={toggle}>
                          <Text color={rule.enabled ? 'success' : 'inactive'}>{rule.enabled ? '●' : '○'}</Text>
                          <Text bold={rule.enabled} dimColor={!rule.enabled}>
                            {' '}
                            {def.name}
                          </Text>
                        </Button>
                      )}
                    </Box>,
                    !rule.enabled ? null : canIcon ? (
                      [
                        choice(def.id, 'model', modelName(rule.model), modelLook(modelName(rule.model)).icon),
                        choice(def.id, 'effort', `effort ${rule.effort === 'default' ? 'auto' : rule.effort}`, effortIcon(rule.effort)),
                      ]
                    ) : (
                      [
                        <Select
                          key={`model:${def.id}`}
                          options={MODEL_OPTS}
                          value={rule.model}
                          onSelect={v => setRole($, def.id, { model: v as ModelChoice })}
                        />,
                        <Select
                          key={`effort:${def.id}`}
                          options={EFFORT_OPTS}
                          value={rule.effort}
                          onSelect={v => setRole($, def.id, { effort: v as EffortChoice })}
                        />,
                      ]
                    ),
                    canIcon ? undefined : def.hint,
                  )}
                  {options(def.id, rule)}
                </Box>
              )
            })}
          </Box>,
        ])}

        {card('card:mode', [
          heading(
            'โหมดแบ่งงาน',
            MODE_OPTS.find(o => o.value === modeOf(cfg))!.hint,
            undefined,
            <Select
              key="mode"
              options={MODE_OPTS.map(({ value, label }) => ({ value, label }))}
              value={modeOf(cfg)}
              onSelect={v => setConfig($, { mode: v as DelegationMode })}
            />,
          ),
        ])}

        {card('card:limits', [
          heading('ขีดจำกัด'),
          field(
            'f:saver',
            'สลับเป็น Haiku',
            <Select
              key="saver"
              options={SAVER_OPTS}
              value={String(cfg.saverAt)}
              onSelect={v => setConfig($, { saverAt: Number(v) })}
            />,
            'ทุกระดับใช้ Haiku เมื่อ usage 5 ชม. ถึงระดับนี้',
          ),
          field(
            'f:parallel',
            'ทำงานพร้อมกันสูงสุด',
            <Select
              key="maxParallel"
              options={PARALLEL_OPTS}
              value={String(cfg.maxParallel)}
              onSelect={v => setConfig($, { maxParallel: Number(v) })}
            />,
            'จำนวน sub-agent ที่รันพร้อมกันได้',
          ),
        ])}

        {card('card:agentUse', [
          heading(
            'การใช้ตามระดับ',
            `${counted.length} ครั้ง · ${fmtTok(counted.reduce((n, r) => n + totalTok(r), 0))} tokens`,
            ICON_USAGE,
            <Button key="clear" variant="secondary" dimColor onPress={() => clearRuns($)}>
              ล้างประวัติ
            </Button>,
          ),
          roleRows.length > 0 ? (
            <Box flexDirection="column" gap={1}>
              {roleRows.map(([k, g]) =>
                meter(`role:${k}`, k, (g.tok / maxTok) * 100, fmtTok(g.tok), 'claude', `${g.n} ครั้ง · ${[...g.models].join(', ')}`, undefined, undefined, [
                  DARK.accent,
                  '#a78bfa',
                ]),
              )}
            </Box>
          ) : null,
        ])}

        {card('card:band', [
          heading(
            'แถบเหนือช่องพิมพ์',
            'แสดงสถานะเหนือช่องพิมพ์',
            undefined,
            switchBtn('bandToggle', cfg.hideBand ? 'off' : 'on', cfg.hideBand ? 'แสดงแถบ' : 'ซ่อนแถบ', () =>
              setConfig($, { hideBand: !cfg.hideBand }),
            ),
          ),
        ])}

        {card('card:rings', [
          heading('สีวงแหวน usage'),
          ...RING_OPTS.map(({ key: k, label }) => {
            const cur = ringColor(cfg, k)
            const pick = (c: string) => setConfig($, { ringColors: { ...cfg.ringColors, [k]: c } })
            return (
              <Box key={`ring:${k}`} flexDirection="column">
                <Text>{label}</Text>
                <Box flexDirection="row" flexWrap="wrap" alignItems="center" gap={1}>
                  {RING_PRESETS.map(c =>
                    canIcon ? (
                      bareBtn(`ring:${k}:${c}`, c === cur ? `${label} ${c} (ใช้อยู่)` : `${label} ${c}`, () => pick(c), svg(swatchSvg(c, c === cur), '', 22, 22))
                    ) : (
                      <Button key={`ring:${k}:${c}`} plain onPress={() => pick(c)}>
                        <Text color={c}>{c === cur ? '◉' : '●'}</Text>
                      </Button>
                    ),
                  )}
                  <Button
                    key={`ring:${k}:reset`}
                    variant="secondary"
                    dimColor
                    onPress={() => {
                      const { [k]: _drop, ...rest } = cfg.ringColors ?? {}
                      return setConfig($, { ringColors: rest })
                    }}
                  >
                    ค่าเริ่มต้น
                  </Button>
                </Box>
              </Box>
            )
          }),
        ])}

        <Box flexDirection="row" gap={1} marginTop={1}>
          <Button key="refresh" variant="secondary" dimColor onPress={() => refreshUsage($)}>
            รีเฟรช
          </Button>
          <Button
            key="reset"
            variant="secondary"
            dimColor
            onPress={async () => {
              const v = await setConfig($, { ...DEFAULT_CONFIG, enabled: cfg.enabled, hideBand: cfg.hideBand })
              for (const r of ROLES) await syncAgent($, r.id, v)
            }}
          >
            คืนค่าเริ่มต้น
          </Button>
        </Box>
      </Box>
    )

    const tree = (
      <Box flexDirection="column" {...(rich ? { width: '100%' as const } : { paddingX: 1 })}>
        {tab === 'settings' ? settingsHead : status}
        {tab === 'settings' ? settingsPage() : mainPage()}
      </Box>
    )
    drawn = { key, tree }
    return tree
  })
}
