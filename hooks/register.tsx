import { atom, read, update } from 'claude-code'
import type { Color, Elements, EngineInterface, Register, RenderElement, TurnUsage } from 'claude-code'

import type {
  Config,
  DelegationMode,
  EffortChoice,
  LimitSnap,
  LogItem,
  ModelChoice,
  ModelDay,
  QuotaKey,
  RemoteState,
  RoleId,
  RoleRule,
  Run,
  Tab,
  TaskLog,
  Tokens,
  ReloadState,
  UsageSnap,
} from '../types'
import { duplicateReason, findDuplicate, taskKey } from './dedupe'
import { MAX_LOG_ITEMS, latestItems, logItems, textItem, toolItem, toolLabel } from './log'
import {
  ICON_APP,
  ICON_BACK,
  ICON_CLEAR,
  ICON_GEAR,
  ICON_OPEN,
  QUOTA_COLORS,
  barSvg,
  chevronSvg,
  claudeSvg,
  meterSvg,
  modelColor,
  PANE_KEY_W,
  paneKeySvg,
  reloadSvg,
  remoteSvg,
  PRESET_COLORS,
  splitWidth,
  stackSvg,
  swatchSvg,
  toHex,
  switchSvg,
} from './svg'
import type { Stage } from './svg'

const PANE = 'subagent-control'
// release.sh เขียนเลขนี้ให้ตรงกับ .claude-plugin/plugin.json ทุกครั้งที่ปล่อย
const VERSION = '1.0.4'
const TITLE = 'sub-agents'
const AGENT_PREFIX = 'subagent-control:'
const MAX_RUNS = 500
const MAX_MODEL_DAYS = 400
/** จำนวนงานที่จบแล้วที่แสดงในหน้าหลัก */
const MAX_ENDED = 15
/** ขั้นล่าสุดที่หน้าดู task แสดงก่อนกดดูทั้งหมด: พอดีหนึ่งจอ */
const RECENT_STEPS = 6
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
    id: 'careful',
    name: 'ยาก',
    hint: 'ต้องสืบ คิดเอง หรือพลาดไม่ได้',
    forModel:
      'Careful tier, any kind of hard work: the answer or approach is not known yet, or mistakes are costly. Root-cause investigation, unfamiliar code, architecture, a new design direction, reviews of code or documents, delicate refactors, problems a lower tier failed at.',
    when: 'hard work: unclear cause, unfamiliar material, a design or plan from scratch, reviews, delicate multi-file changes, anything where a wrong first approach or a mistake is expensive, or a problem a lower tier failed at',
    prompt:
      'This task is hard: the approach may not be known yet, or mistakes are costly. Find and confirm the real cause or core difficulty before you commit to an approach, and explain why you chose yours. List what must stay true and the edge cases before you start, and check each one at the end.',
    defaults: { enabled: true, model: 'claude-opus-5-6', effort: 'high' },
  },
  {
    id: 'standard',
    name: 'ทั่วไป',
    hint: 'task ปกติที่โจทย์ชัด',
    forModel:
      'Standard tier, any kind of work with a clear brief: implement a feature, write a document, build a screen from a decided design, look something up and summarize it.',
    when: 'ordinary work with a clear brief, including writing documents, building a decided design and focused research',
    prompt: 'The brief is clear. Follow it and stay consistent with what is already there.',
    defaults: { enabled: true, model: 'claude-sonnet-5-6', effort: 'medium' },
  },
  {
    id: 'light',
    name: 'เบา',
    hint: 'task ซ้ำ ๆ ค้นหา รันคำสั่ง',
    forModel:
      'Light tier, any mechanical work: search and read files, run tests, builds or commands and summarize the result, renames, formatting, small fixes. Fast and cheap.',
    when: 'mechanical work: searching, running tests, builds or commands, renames, formatting, small isolated fixes',
    prompt: 'This is mechanical work. Be quick and report only what matters, with file paths and line numbers where they help.',
    defaults: { enabled: true, model: 'claude-haiku-5-5', effort: 'low' },
  },
]
/** ระดับที่รวมเป็น "ยาก" ใน 1.0.0: ประวัติเก่ายังอ้างถึง */
const MERGED_ROLES: Record<string, string> = { hardest: 'ยาก', complex: 'ยาก' }
/** role ก่อนเปลี่ยนเป็นระดับ */
const OLD_ROLE_NAMES: Record<string, string> = {
  ...MERGED_ROLES,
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
    careful: ROLE_BY_ID.careful.defaults,
    standard: ROLE_BY_ID.standard.defaults,
    light: ROLE_BY_ID.light.defaults,
  },
  maxParallel: 0,
  hideBand: false,
  mode: 'normal',
  quotaColors: {},
}
const EMPTY_USAGE: UsageSnap = { at: 0, startedAt: 0, limits: [], contextWindow: 0 }

const tabAtom = atom({ plugin: 'subagent-control', key: 'tab' } as const, 'main')
const moreAtom = atom({ plugin: 'subagent-control', key: 'more' } as const, true)
const pickerAtom = atom({ plugin: 'subagent-control', key: 'picker' } as const, '' as QuotaKey | '')
const colorNoteAtom = atom({ plugin: 'subagent-control', key: 'colorNote' } as const, '')
const noClientAtom = atom({ plugin: 'subagent-control', key: 'noClient' } as const, false)
const remoteAtom = atom({ plugin: 'subagent-control', key: 'remote' } as const, { status: 'off' } as RemoteState)
const reloadAtom = atom({ plugin: 'subagent-control', key: 'reload' } as const, { isLoading: false } as ReloadState)
const taskAtom = atom({ plugin: 'subagent-control', key: 'task' } as const, '')
const NO_LOG: TaskLog = { agentId: '', status: 'none', items: [], isCut: false }
const logAtom = atom({ plugin: 'subagent-control', key: 'log' } as const, NO_LOG)
const allStepsAtom = atom({ plugin: 'subagent-control', key: 'allSteps' } as const, false)
const endedAtom = atom({ plugin: 'subagent-control', key: 'ended' } as const, true)
const paneOpenAtom = atom({ plugin: 'subagent-control', key: 'paneOpen' } as const, false)
const configAtom = atom({ plugin: 'subagent-control', key: 'config' } as const, DEFAULT_CONFIG, {
  shape: 'config-4',
})
const runsAtom = atom({ plugin: 'subagent-control', key: 'runs' } as const, [] as Run[], { shape: 'runs-2' })
const modelUsageAtom = atom({ plugin: 'subagent-control', key: 'modelUsage' } as const, [] as ModelDay[], {
  shape: 'model-usage-1',
})
const sessionModelsAtom = atom({ plugin: 'subagent-control', key: 'sessionModels' } as const, [] as ModelDay[])
const noticeAtom = atom({ plugin: 'subagent-control', key: 'notice' } as const, '')
/** เดินทุกวินาทีเมื่อมีงานที่กำลังทำ (ไม่มี = ทุกนาที) เพื่อให้แผงวาดเวลาใหม่ */
const tickAtom = atom({ plugin: 'subagent-control', key: 'tick' } as const, 0)
const dedupedAtom = atom({ plugin: 'subagent-control', key: 'deduped' } as const, 0)
const usageAtom = atom({ plugin: 'subagent-control', key: 'usage' } as const, EMPTY_USAGE, {
  shape: 'usage-1',
})

const MODEL_OPTS: { value: ModelChoice; label: string }[] = [
  { value: 'claude-opus-5-6', label: 'Opus 5.6' },
  { value: 'claude-sonnet-5-6', label: 'Sonnet 5.6' },
  { value: 'claude-haiku-5-5', label: 'Haiku 5.5' },
  { value: 'claude-fable-5-2', label: 'Fable 5.2' },
  { value: 'inherit', label: 'เหมือน main' },
]
/** โมเดลที่เอาออกจากตัวเลือกแล้ว: ค่าที่เคยตั้งไว้ใช้รุ่นใหม่ในตระกูลเดียวกันแทน */
const RETIRED_MODELS: Record<string, ModelChoice> = { 'claude-opus-5-5': 'claude-opus-5-6', 'claude-sonnet-5-5': 'claude-sonnet-5-6' }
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
const MODE_OPTS: { value: DelegationMode; label: string; hint: string }[] = [
  { value: 'economy', label: 'ประหยัด', hint: 'แบ่งเฉพาะ task ใหญ่ ใช้ระดับต่ำไว้ก่อน' },
  { value: 'normal', label: 'ปกติ', hint: 'วางแผน แบ่ง task ทำพร้อมกัน รีวิวทุก task' },
  { value: 'max', label: 'เค้นสมอง', hint: 'แบ่งละเอียด ใช้ระดับสูงไว้ก่อน รีวิวซ้ำอีกรอบ' },
]
const modeOf = (cfg: Config): DelegationMode => (MODE_OPTS.some(o => o.value === cfg.mode) ? cfg.mode! : 'normal')
const QUOTAS: { key: QuotaKey; label: string }[] = [
  { key: 'five', label: '5 ชั่วโมง' },
  { key: 'week', label: '7 วัน' },
  { key: 'context', label: 'Context' },
]
/** สีที่ผู้ใช้เลือกไว้ ไม่มีหรือไม่ใช่รหัสสี = สีเริ่มต้น */
function quotaColor(cfg: Config, k: QuotaKey): string {
  return toHex(cfg.quotaColors?.[k]) ?? QUOTA_COLORS[k]
}
const REMOTE_LABEL: Record<RemoteState['status'], string> = { off: 'ปิดอยู่', starting: 'กำลังเปิด', on: 'เปิดอยู่', error: 'เปิดไม่ได้' }
/** ใกล้เต็ม = เปลี่ยนสีตัวเลข; สีหลอดคงที่ตามที่ผู้ใช้เลือก */
const warnColor = (p: number): Color | undefined => (p < 70 ? undefined : p >= 90 ? 'error' : 'warning')

// ---------- helpers ----------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

function roleOf(type: string): RoleId | undefined {
  if (type.startsWith(AGENT_PREFIX)) {
    const id = type.slice(AGENT_PREFIX.length)
    if (id in MERGED_ROLES) return 'careful'
    return id in ROLE_BY_ID ? (id as RoleId) : undefined
  }
  if (type === 'Explore') return 'light'
  if (type === 'Plan') return 'careful'
  return type === 'general-purpose' ? 'standard' : undefined
}

/** ร่าง Claude ตามระดับของงาน; งานที่ไม่รู้ระดับ = ทั่วไป */
const stageOf = (role: Run['role']): Stage => (role in MERGED_ROLES ? 'careful' : role in ROLE_BY_ID ? (role as Stage) : 'standard')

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
    .filter(r => isLive(r, now) && !r.workflow)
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
/** 5:24 หรือ 1:05:24 */
function fmtDur(ms: number): string {
  const s = Math.floor(ms / 1000)
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}:${pad2(s % 60)}` : `${Math.floor(m / 60)}:${pad2(m % 60)}:${pad2(s % 60)}`
}
function bar(pct: number, width: number): string {
  const w = Math.max(4, width)
  const n = Math.max(0, Math.min(w, Math.round((pct / 100) * w)))
  return '█'.repeat(n) + '░'.repeat(w - n)
}
const TH_DAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.']
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
function fmtLeft(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `อีก ${m} นาที`
  const h = Math.floor(m / 60)
  if (h < 24) return `อีก ${h} ชม. ${m % 60} นาที`
  return `อีก ${Math.floor(h / 24)} วัน ${h % 24} ชม.`
}
/** "รีเซ็ตในอีก 1 วัน 18 ชม. (พฤ. 09:00 น.)"; ไกลเกินสัปดาห์บอกเป็นวันที่ เพราะชื่อวันอย่างเดียวกำกวม */
function fmtReset(s: string | undefined, now: number, withDay: boolean): string {
  if (!s) return ''
  const t = Date.parse(s)
  if (Number.isNaN(t)) return `รีเซ็ต ${s}`
  const d = new Date(t)
  const day = t - now < 7 * DAY_MS ? TH_DAYS[d.getDay()] : `${d.getDate()} ${TH_MONTHS[d.getMonth()]}`
  return `รีเซ็ตใน${fmtLeft(t - now)}${withDay ? ` (${day} ${fmtClock(t)} น.)` : ''}`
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
const roleLabel = (r: Run) => ROLE_BY_ID[r.role as RoleId]?.name ?? OLD_ROLE_NAMES[r.role] ?? (r.workflow ? 'Workflow' : 'อื่น ๆ')
/** type "?" = จบแล้วแต่ engine ไม่เคยบอกตอนเริ่ม */
const runName = (r: Run) => r.description || (r.type === '?' ? 'ไม่ทราบชื่อ' : r.type)
/** workflow ที่ไม่ได้ตั้งชื่อ agent ส่งคำสั่งทั้งก้อนมาเป็นชื่อ: เหลือบรรทัดเดียวสั้น ๆ */
const shortName = (s: string) => {
  const line = [...s.replace(/\s+/g, ' ').trim()]
  return line.length > 80 ? `${line.slice(0, 79).join('').trimEnd()}…` : line.join('')
}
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
function tokensByModel(days: ModelDay[], runs: Run[]): [string, number][] {
  const byModel = new Map<string, number>()
  const add = (model: string, n: number) => byModel.set(modelName(model), (byModel.get(modelName(model)) ?? 0) + n)
  for (const d of days) add(d.model, sumTok(d))
  for (const r of runs) add(r.model, totalTok(r))
  return [...byModel.entries()].sort((x, y) => y[1] - x[1])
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
  // เก็บเฉพาะช่องที่ยังมีอยู่: ค่าที่เลิกใช้ (ระดับเดิม, saverAt, การปิดรายระดับ) ต้องไม่ค้างไปมีผลโดยผู้ใช้มองไม่เห็น
  const roles = { ...DEFAULT_CONFIG.roles }
  for (const { id } of ROLES) {
    const rule = { ...roles[id], ...c.roles?.[id] }
    roles[id] = { ...rule, model: RETIRED_MODELS[rule.model] ?? rule.model, enabled: true }
  }
  return {
    enabled: c.enabled ?? DEFAULT_CONFIG.enabled,
    roles,
    maxParallel: c.maxParallel ?? DEFAULT_CONFIG.maxParallel,
    hideBand: c.hideBand ?? DEFAULT_CONFIG.hideBand,
    mode: c.mode ?? DEFAULT_CONFIG.mode,
    // ringColors = สีวงแหวนที่ผู้ใช้เลือกไว้ใน 0.x ของโควตาเดียวกัน
    quotaColors: c.quotaColors ?? (c as { ringColors?: Config['quotaColors'] }).ringColors ?? DEFAULT_CONFIG.quotaColors,
  }
}
function patchConfig(c: Config, { roles = {}, ...top }: ConfigPatch): Config {
  const next = { ...c, ...top, roles: { ...c.roles } }
  for (const id of Object.keys(roles) as RoleId[]) next.roles[id] = { ...next.roles[id], ...roles[id] }
  return next
}
/** รับเฉพาะค่าที่เปลี่ยน ค่าที่ session อื่นตั้งไว้จึงไม่ถูกทับ */
async function setConfig($: EngineInterface, patch: ConfigPatch) {
  const v = await update($, configAtom, c => patchConfig(c, patch))
  // เก็บช่องที่ไม่รู้จักไว้ตามเดิม: session ที่ยังใช้รุ่น 0.x อ่านไฟล์เดียวกัน
  await mutateStore($, 'config-2', s => {
    const old = isObj(s) ? (s as Partial<Config>) : {}
    const next = patchConfig(parseConfig(s), patch)
    return { ...old, ...next, roles: { ...old.roles, ...next.roles } }
  })
  // คำอธิบาย Agent tool เปลี่ยนตามสวิตช์ (มีผลใน thread ใหม่ ส่วน thread นี้ agent.spawn ยังบล็อก/ปล่อยตามจริง)
  try {
    $.ui.invalidate('tool.describe')
  } catch {
    // engine ที่ไม่รองรับ: คำอธิบายใหม่มีผลใน session ถัดไป
  }
  return v
}
async function setColor($: EngineInterface, k: QuotaKey, color: string) {
  await update($, colorNoteAtom, () => '')
  await setConfig($, { quotaColors: { ...(await read($, configAtom)).quotaColors, [k]: color } })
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

// ---------- ดูการทำงานของ task ----------

/** engine อ่านบทสนทนาของ agent ที่ workflow สั่งให้ไม่ได้: จดเองจากแต่ละ step (หายเมื่อโหลด mod ใหม่) */
const steps = new Map<string, LogItem[][]>()
const MAX_STEP_AGENTS = 60
function recordStep(id: string, items: LogItem[], isFirst = false) {
  if (items.length === 0) return
  const list = steps.get(id) ?? []
  // ใส่ใหม่ท้ายสุด: ตอนเต็มจะทิ้งตัวที่ไม่ได้ทำอะไรนานที่สุด ไม่ใช่ตัวที่ยังทำอยู่
  steps.delete(id)
  steps.set(id, isFirst ? [items, ...list] : [...list, items].slice(-MAX_LOG_ITEMS))
  if (steps.size > MAX_STEP_AGENTS) steps.delete(steps.keys().next().value!)
}
let isLogBusy = false
let isLogStale = false
let logAt = 0
/** ถูกเรียกระหว่างที่อ่านอยู่: อ่านอีกรอบเมื่อเสร็จ ไม่งั้นหน้าจะค้างข้อมูลก่อนจบ หรือค้าง "กำลังโหลด" เมื่อเปลี่ยน task */
async function loadLog($: EngineInterface) {
  isLogStale = true
  if (isLogBusy) return
  isLogBusy = true
  try {
    while (isLogStale) {
      isLogStale = false
      await loadLogOnce($)
    }
  } finally {
    isLogBusy = false
  }
}
/** อ่านการทำงานของ task ที่เปิดดูอยู่ใหม่; เขียนเฉพาะเมื่อเปลี่ยน แผงจะได้ไม่วาดซ้ำ */
async function loadLogOnce($: EngineInterface) {
  const id = await read($, taskAtom)
  if (id === '') return
  const run = (await read($, runsAtom)).find(r => r.agentId === id)
  const live = run !== undefined && isLive(run, await $.clock.now())
  const found = await $.session.messages({ agentId: id, last: MAX_LOG_ITEMS }).catch(() => undefined)
  let items: LogItem[] = []
  let isCut = false
  if (Array.isArray(found) && found.length > 0) {
    items = logItems(found, live)
    isCut = found.length >= MAX_LOG_ITEMS
  } else {
    const own = steps.get(id) ?? []
    items = own.flatMap((step, i) => step.map(x => (live && i === own.length - 1 && x.kind === 'tool' ? { ...x, state: 'running' as const } : x)))
    isCut = own.length >= MAX_LOG_ITEMS
  }
  const shown = latestItems(items)
  const log: TaskLog = {
    agentId: id,
    status: items.length > 0 ? 'ready' : 'none',
    items: shown,
    isCut: isCut || items.length > shown.length,
  }
  // ระหว่างอ่านผู้ใช้อาจเปิด task อื่นไปแล้ว
  if ((await read($, taskAtom)) === id && JSON.stringify(await read($, logAtom)) !== JSON.stringify(log)) await update($, logAtom, () => log)
}
async function openTask($: EngineInterface, id: string) {
  await update($, logAtom, (): TaskLog => ({ ...NO_LOG, agentId: id, status: 'loading' }))
  await update($, allStepsAtom, () => false)
  await update($, taskAtom, () => id)
  // เปิดจากรายการที่เลื่อนลงมาแล้ว: ให้เห็นหัวหน้าใหม่
  await $.ui.scroll({ in: PANE, to: 'start' }).catch(() => undefined)
  await loadLog($)
}
/** แอปเปิดได้แค่แผงรวม เลือก task ให้ไม่ได้ */
async function openAppTasks($: EngineInterface) {
  const res = await $.mcp.call('ccd_view', 'show_pane', { pane: 'tasks' }).catch(() => undefined)
  if (res === undefined || res.isError) $.ui.toast('เปิดงานเบื้องหลังจากแผงนี้ไม่ได้ ให้เปิดจากเมนูของแอป')
}
/** เอา task ที่จบแล้วออกจากรายการ; ประวัติยังอยู่ ยอด token และการกันงานซ้ำจึงไม่เปลี่ยน */
async function clearRuns($: EngineInterface, ids: string[]) {
  const clear = (list: Run[]) => list.map(r => (ids.includes(r.agentId) ? { ...r, cleared: true as const } : r))
  await update($, runsAtom, clear)
  await mutateStore($, 'runs-2', s => clear(listOf<Run>(s)))
}
function upsertRun(list: Run[], run: Run): Run[] {
  const has = list.some(r => r.agentId === run.agentId)
  return (has ? list.map(r => (r.agentId === run.agentId ? run : r)) : [...list, run]).slice(-MAX_RUNS)
}
async function recordMainUsage($: EngineInterface, now: number, u: TurnUsage) {
  const add = (l: ModelDay[]) => addModelUsage(l, startOfDay(now), u).slice(-MAX_MODEL_DAYS)
  await update($, modelUsageAtom, add)
  await update($, sessionModelsAtom, l => addModelUsage(l, 0, u))
  await mutateStore($, 'model-usage-1', s => add(listOf<ModelDay>(s)))
}

/** ดึงยอดที่ session อื่นเขียนไว้หลัง session นี้เริ่ม; งานของ session นี้ใช้ของตัวเอง เพราะมี token ที่ยังไม่ลง store */
async function pullStore($: EngineInterface) {
  const sessionId = await $.session.id()
  const days = await $.store.get('model-usage-1')
  if (Array.isArray(days)) await update($, modelUsageAtom, () => days as ModelDay[])
  const stored = listOf<Run>(await $.store.get('runs-2'))
  await update($, runsAtom, list => {
    const mine = list.filter(r => r.sessionId === sessionId || r.status === 'running')
    const ids = new Set(mine.map(r => r.agentId))
    const others = stored.filter(r => !ids.has(r.agentId)).map(r => (r.status === 'running' ? { ...r, status: 'unknown' as const } : r))
    return [...others, ...mine].sort((a, b) => a.startedAt - b.startedAt).slice(-MAX_RUNS)
  })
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
    '- Pick the cheapest tier that can do the task; when unsure between two, take the lower one.',
    '- Review lightly: read the report and the diff, and re-run the verification only if the report is vague. Do not spawn another agent to re-check the work.',
    '- Accept the work, or return it once with a precise list of defects. After one return round, re-plan or ask the user.',
    '- Never delegate final judgment or design decisions: workers report, you decide.',
  ],
  normal: [
    'Delegation mode: normal:',
    '- Plan first: split the request into tasks, each with a self-contained brief: what to do, where (files, docs), constraints, the definition of done, and how to verify it.',
    '- Pick the cheapest tier that gets the task right the first time; when unsure between two, take the higher one.',
    '- When the approach is not known yet, split the task: one careful agent investigates and writes the brief, then a separate agent implements it.',
    '- Run independent tasks in parallel in one message; chain dependent ones, passing each result into the next brief.',
    '- Do not implement in parallel with your workers: while they run, wait for them or prepare the next briefs.',
    '- Review every worker report adversarially, as a claim and not a fact: read the actual diff or output, check it against the brief, and re-run the verification when that is cheap. Do not spawn another agent just to re-check the same work.',
    '- Then accept it, or return it to the same or a higher tier with a precise list of defects. After two return rounds on one task, re-plan or ask the user.',
    '- Never delegate final judgment or design decisions: workers report, you decide.',
  ],
  max: [
    'Delegation mode: max (the user wants the most thorough result):',
    '- Plan first and split the work finely: one clear goal per task, each with a self-contained brief: what to do, where (files, docs), constraints, the definition of done, and how to verify it.',
    '- When unsure between two tiers, take one tier higher.',
    '- When the approach is not known yet, split the task: one careful agent investigates and writes the brief, then a separate agent implements it.',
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
  const lines = ROLES.map(r => `- \`${AGENT_PREFIX}${r.id}\` — ${r.when}.`)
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
    '- If a spawn is denied because the user capped how many run at once, do that step yourself. If it is denied as a duplicate, do not do that work yourself either; wait for or reuse the other agent\'s result.',
    '- When the user asks whether sub-agents are being used, answer from the Agent calls you actually made.',
  ].join('\n')
}

/** ต่อท้ายคำอธิบายของ Skill tool: ใช้ skill เองโดยผู้ใช้ไม่ต้องเอ่ยชื่อ */
const SKILL_POLICY = [
  '# Use skills on your own initiative (turned on by the user)',
  'The user wants matching skills used without having to name them. Before the first edit or command of a request, and again when the work changes phase (investigate, build, write, review), check the skill list. If a skill clearly fits the work, calling this tool is the first step of that work, even when you could do it without the skill.',
  'Pick the most specific one, skip this when nothing fits or for a plain question, and do not load the same skill again while its instructions are still in this conversation. Never start a skill that says only the user may start it. A skill does not widen the request: still get the user\'s yes for anything that publishes, sends, deletes, spends money or is otherwise hard to undo.',
].join('\n')

async function refreshUsage($: EngineInterface, live?: LimitSnap[]) {
  const u = await $.session.usage()
  const at = await $.clock.now()
  await update($, usageAtom, () => ({
    at,
    startedAt: u.startedAt,
    limits: live ?? u.rateLimits.map(l => ({ kind: l.kind, percent: l.percentUsed, resetsAt: l.resetsAt })),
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
/** ถามแอปตรง ๆ: แอปถอดแผงออกเองได้โดยไม่มี ui.close มาถึง mod ค่าที่จำไว้จึงค้างเป็น "เปิด" */
async function isPaneOpen($: EngineInterface) {
  const isKept = await read($, paneOpenAtom)
  const panes = await $.ui.panes().catch(() => undefined)
  return panes ? panes.some(p => p.id === PANE) : isKept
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

// ---------- reload ----------

/** ชื่อหลอดที่แอปใช้ -> ชื่อที่ engine ใช้; หลอดอื่น (เช่น รายสัปดาห์แยกโมเดล) แผงไม่แสดง */
const appLimitKind = (label: string) => (/^5-hour/i.test(label) ? 'five_hour' : /^weekly.*all models/i.test(label) ? 'seven_day' : undefined)
/**
 * โควตาทั้งบัญชีตอนนี้จากแอป desktop รวมที่ใช้จาก session อื่น
 * ($.session.usage มีแค่ตัวเลขจากคำตอบล่าสุดของ session นี้); undefined = ถามไม่ได้
 */
async function liveLimits($: EngineInterface): Promise<LimitSnap[] | undefined> {
  const res = await callApp($, 'get_usage')
  if (!res || res.isError) return undefined
  try {
    const { plan } = JSON.parse(res.text) as { plan?: { status?: string; windows?: { label?: unknown; percentUsed?: unknown; resetsAt?: unknown }[] } }
    if (plan?.status !== 'ok') return undefined
    const limits = (plan.windows ?? []).flatMap(w => {
      const kind = appLimitKind(String(w.label))
      return kind && typeof w.percentUsed === 'number'
        ? [{ kind, percent: w.percentUsed, resetsAt: typeof w.resetsAt === 'string' ? w.resetsAt : undefined }]
        : []
    })
    return limits.length > 0 ? limits : undefined
  } catch {
    return undefined
  }
}
async function reload($: EngineInterface) {
  // เช็กกับเปลี่ยนในคำสั่งเดียว: กดรัวแล้วไม่ถามแอปซ้อน
  let isBusy = false
  await update($, reloadAtom, r => ((isBusy = r.isLoading) ? r : { isLoading: true }))
  if (isBusy) return
  let next: Partial<ReloadState> = { note: 'โหลดตัวเลขใหม่ไม่ได้' }
  try {
    // อย่างน้อยครึ่งวินาที: แอปตอบเร็วแล้วจะไม่เห็นว่ากดติด
    const [live] = await Promise.all([liveLimits($), $.clock.sleep(500).catch(() => undefined)])
    await refreshUsage($, live)
    const at = await $.clock.now()
    await update($, tickAtom, () => at)
    next = live ? {} : { note: 'ดึงโควตาสดจากแอปไม่ได้ ตัวเลขนี้มาจากคำตอบล่าสุดใน session นี้' }
  } catch {
    // ใช้ข้อความด้านบน
  } finally {
    await update($, reloadAtom, r => ({ ...r, ...next, isLoading: false }))
  }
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
  const { Box, Text, Button } = els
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
  // รุ่นที่ไม่รู้จักขนาดตัวอักษร ระยะแบบชื่อ หรือความสูงเป็นเศษ จะทิ้งทั้งแผงเช่นกัน: ใช้ขนาดปกติและไม่มีเส้นคั่น
  const canSize = (() => {
    try {
      return Boolean(<Text size="caption">-</Text>) && Boolean(<Box height={0.05} minWidth={6} gap="xs" paddingY="xs" />)
    } catch {
      return false
    }
  })()
  const small = canSize ? { size: 'footnote' as const } : {}
  const tiny = canSize ? { size: 'caption' as const } : {}
  // แอปตัดกรอบปุ่มให้เฉพาะปุ่ม plain ที่ข้างในเป็น Box (card); ใช้ได้เมื่อ canIcon เท่านั้น
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bareBtn = (key: string, label: string, onPress: () => Promise<unknown>, children: any) => (
    <Button key={key} label={label} plain onPress={onPress}>
      <Box flexDirection="column">{children}</Box>
    </Button>
  )
  const iconBtn = (key: string, label: string, icon: string, onPress: () => Promise<unknown>) =>
    canIcon ? (
      bareBtn(key, label, onPress, svg(icon, label, 20, 20))
    ) : (
      <Button key={key} variant="secondary" onPress={onPress}>
        {label}
      </Button>
    )
  /** label = สิ่งที่จะเกิดเมื่อกด ใช้เป็นชื่อปุ่มและเป็นข้อความเมื่อวาดสวิตช์ไม่ได้ */
  const switchBtn = (key: string, isOn: boolean, label: string, onPress: () => Promise<unknown>) =>
    canIcon ? (
      bareBtn(key, label, onPress, svg(switchSvg(isOn), '', 34, 20))
    ) : (
      <Button key={key} variant={isOn ? 'secondary' : 'primary'} dimColor={isOn} onPress={onPress}>
        {label}
      </Button>
    )
  return { Svg, svg, canIcon, canSize, small, tiny, bareBtn, iconBtn, switchBtn }
}

export const register: Register = on => {
  let scrolledAt = 0
  let lastOffset = 0
  let drawn: { key: string; tree: RenderElement } | undefined

  on('session.start', async ($, e, next) => {
    const cfg = parseConfig(await $.store.get('config-2'))
    await update($, configAtom, () => cfg)

    const storedModels = await $.store.get('model-usage-1')
    if (Array.isArray(storedModels)) await update($, modelUsageAtom, () => storedModels as ModelDay[])
    await update($, sessionModelsAtom, () => [])
    await update($, dedupedAtom, () => 0)
    await update($, taskAtom, () => '')
    // โหลด mod ใหม่กลางการกด reload: ไม่ให้ค้างหมุน
    await update($, reloadAtom, () => ({ isLoading: false }))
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
        // ไม่มีงานก็ขยับนาทีละครั้ง: เวลาถึงรีเซ็ตและยอดวันนี้จะได้ไม่ค้าง
        if ((await read($, runsAtom)).some(r => isLive(r, at)) || at - (await read($, tickAtom)) >= 60_000) await update($, tickAtom, () => at)
        // เปิดดู task อยู่: อ่านต่อทุก 2 วินาทีจนกว่าจะจบ
        const viewed = await read($, taskAtom)
        if (viewed !== '' && at - logAt >= 2000 && (await read($, runsAtom)).some(r => r.agentId === viewed && isLive(r, at))) {
          logAt = at
          await loadLog($)
        }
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
    await update($, taskAtom, () => '')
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
        return { text: `โหมดแบ่ง task ตอนนี้: ${cur.label} (${cur.value}) · ใช้ /subagents mode economy|normal|max` }
      }
      await setConfig($, { mode: opt.value })
      return { text: `โหมดแบ่ง task: ${opt.label} (มีผลกับคำอธิบาย Agent tool ตั้งแต่ข้อความถัดไป)` }
    }
    if (await isPaneOpen($)) {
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

  // แถบเลื่อนโหมดและสี (hooks/slider.tsx, hooks/color.tsx) ส่งค่าที่ผู้ใช้เลือกมาทางนี้
  on('ui.message', { requestId: PANE }, async ($, e, next) => {
    const data = isObj(e.data) ? (e.data as { mode?: unknown; color?: unknown }) : {}
    const mode = e.element === 'modeSlider' ? MODE_OPTS[Number(data.mode)] : undefined
    if (mode) await setConfig($, { mode: mode.value })
    const color = e.element === 'colorSliders' ? toHex(data.color) : undefined
    const k = await read($, pickerAtom)
    if (color && k) await setColor($, k, color)
    return next(e)
  })
  on('ui.fault', { requestId: PANE }, async ($, e, next) => {
    await update($, noClientAtom, () => true)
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

  // ปิดสวิตช์หลัก = ซ่อนทุกระดับจากรายการที่ Claude เห็น
  // ระดับที่เลิกใช้แล้วยังลงทะเบียนค้างอยู่ใน session ที่โหลด mod ใหม่กลางทาง: ซ่อนด้วย
  on('agent.offer', async ($, e, next) => {
    if (!e.agent.startsWith(AGENT_PREFIX)) return next(e)
    const cfg = await read($, configAtom)
    if (!cfg.enabled || !(e.agent.slice(AGENT_PREFIX.length) in ROLE_BY_ID)) return { isOffered: false }
    return next(e)
  })

  // ตัดสินว่าจะให้แตก sub-agent ไหม และ role นั้นใช้ model อะไร
  on('agent.spawn', async ($, e, next) => {
    if (e.resume !== undefined) return next(e)
    // workflow สั่งเอง ไม่ใช้กฎของ mod แต่ต้องจดชื่อไว้ตอนนี้ เพราะตอนจบ engine บอกแค่ id
    if (e.workflow !== undefined) {
      const startedAt = await $.clock.now()
      const sessionId = await $.session.id()
      const res = await next(e)
      const agentId = res.agentId
      // background = รันนอกเครื่อง: engine ไม่บอกตอนจบ ถ้าจดไว้จะค้างว่ากำลังทำ
      if (res.deny === undefined && agentId !== undefined && !e.background) {
        recordStep(agentId, textItem('prompt', e.prompt), true)
        const name = { role: roleOf(e.subagentType) ?? 'other', type: e.subagentType, description: shortName(e.description), workflow: true as const }
        await putRun($, agentId, found =>
          found
            ? { ...found, ...name }
            : { agentId, sessionId, ...name, model: res.model ?? e.model ?? '', background: e.background, startedAt, status: 'running', ...NO_TOKENS, turns: 0, durationMs: 0 },
        )
      }
      return res
    }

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
    const key = taskKey(e.description, e.prompt)
    // agent ลูกที่ sub-agent แตกเอง: ไม่เทียบ (ปัญหางานซ้ำเกิดที่ thread หลัก และลูกส่งข้อความหา agent สายอื่นไม่ได้)
    const guard = !e.fork && e.parentAgentId === undefined
    let model = e.model
    if (!e.fork && rule) model = rule.model === 'inherit' ? e.parentModel : rule.model

    const agents = guard ? await liveAgents($, await read($, runsAtom), now) : []
    const runs = await read($, runsAtom)
    // ตรวจ + จองช่องแบบ synchronous (ห้ามมี await คั่น) เพื่อให้ call ที่มาพร้อมกันเห็นกัน
    if (cfg.maxParallel > 0) {
      const running = new Set([...runs.filter(r => isLive(r, now) && !r.workflow).map(r => r.agentId), ...inflight.map(x => x.id)]).size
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
          $.ui.toast(`กัน task ซ้ำ: "${e.description}" ซ้ำกับ "${dup.description}" ${dup.kind === 'running' ? 'ที่กำลังทำอยู่' : 'ที่เพิ่งเสร็จ'}`)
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
      await edit(r => ({ ...r, status: 'running', resumedAt: now, endedAt: undefined, cleared: undefined }))
    }
    const result = yield* next(e)
    if (id !== undefined) recordStep(id, [...textItem('text', result.answer), ...result.toolUses.map(t => toolItem(t.name, t.input))])
    if (id !== undefined && result.toolUses.length > 0) await edit(r => ({ ...r, steps: (r.steps ?? 0) + result.toolUses.length }))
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
        cleared: undefined,
      }
    })
    if ((await read($, taskAtom)) === id) await loadLog($)
    return result
  })

  // ---------- แถบเหนือช่องพิมพ์ ----------

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const cfg = await read($, configAtom)
    if (cfg.hideBand) return next(e)
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Link } = els
    const { svg, small, canIcon, canSize, bareBtn } = widgets(els, e.surface)
    const remote = await read($, remoteAtom)
    const remoteOn = remote.status === 'on' || remote.status === 'starting'
    // ชื่อปุ่มบอกสิ่งที่จะเกิดเมื่อกด, รูป (หรือข้อความเมื่อวาดรูปไม่ได้) บอกสถานะ
    const remoteLabel = remoteOn ? 'ปิด Remote control' : 'เปิด Remote control'
    const toggleRemote = () => (remoteOn ? stopRemote($) : startRemote($))
    const remoteNote =
      remote.status === 'error' ? `Remote control เปิดไม่ได้: ${remote.detail}` : remote.isApp && remote.detail ? `Remote control ปิดไม่ได้: ${remote.detail}` : ''
    const now = await $.clock.now()
    const live = (await read($, runsAtom)).filter(r => isLive(r, now)).length
    const state = !cfg.enabled ? 'sub-agents ปิดอยู่' : live > 0 ? `กำลังทำ ${live} task` : 'ไม่มี task ที่กำลังทำ'
    const isOpen = await isPaneOpen($)
    // มิเตอร์และปุ่มนูนวาดได้เฉพาะแอป desktop; ที่อื่นเป็นข้อความ
    const isDesktop = e.surface === 'desktop' && canIcon && canSize
    const status = (
      <Text {...small} wrap="truncate-end">
        {state}
      </Text>
    )
    const link = remote.url ? <Link href={remote.url} label="ลิงก์ Remote" /> : null
    const note = remoteNote ? <Text color="error">{remoteNote}</Text> : null
    if (isDesktop)
      return (
        <Box flexDirection="column" gap="xs">
          <Box flexDirection="row" alignItems="center" gap="xs">
            {svg(meterSvg(live > 0), '', 22, 18)}
            <Box flexGrow={1} flexShrink={1} minWidth={0}>
              {status}
            </Box>
            <Box flexShrink={0}>{bareBtn('remote', remoteLabel, toggleRemote, svg(remoteSvg(remote.status), remoteLabel, 20, 20))}</Box>
            {/* แผงเปิดอยู่ = ไม่ต้องมีปุ่ม (ปิดได้จากปุ่มปิดของแผงเอง) */}
            {isOpen ? null : (
              <Box flexShrink={0}>{bareBtn('band:pane', 'แสดงแผง', () => openPane($), svg(paneKeySvg('แสดงแผง'), 'แสดงแผง', PANE_KEY_W, 22))}</Box>
            )}
          </Box>
          {link}
          {note}
        </Box>
      )
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap">
          <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1}>
            <Text color={live > 0 ? 'claude' : 'inactive'}>●</Text>
            {status}
          </Box>
          <Box flexDirection="row" alignItems="center" gap={1}>
            {link}
            <Button key="remote" plain label={remoteLabel} onPress={toggleRemote}>
              <Text dimColor>Remote {REMOTE_LABEL[remote.status]}</Text>
            </Button>
            {isOpen ? null : (
              <Button key="band:pane" plain label="แสดงแผง" onPress={() => openPane($)}>
                <Text bold {...small}>
                  แสดงแผง
                </Text>
              </Button>
            )}
          </Box>
        </Box>
        {note}
      </Box>
    )
  })

  // ---------- แผง ----------

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button, Select, Input } = els
    const picker = await read($, pickerAtom)
    const colorNote = await read($, colorNoteAtom)
    const noClient = await read($, noClientAtom)
    const tab = await read($, tabAtom)
    const more = await read($, moreAtom)
    const cfg = await read($, configAtom)
    const runs = await read($, runsAtom)
    const usage = await read($, usageAtom)
    const notice = await read($, noticeAtom)
    const reloading = await read($, reloadAtom)
    const deduped = await read($, dedupedAtom)
    const viewed = await read($, taskAtom)
    const log = await read($, logAtom)
    const isEndedOpen = await read($, endedAtom)
    const isAllSteps = await read($, allStepsAtom)
    const storedDays = await read($, modelUsageAtom)
    const sessionDays = await read($, sessionModelsAtom)
    const tick = await read($, tickAtom)
    const sessionId = await $.session.id()
    const cols = e.props.bodyColumns ?? e.viewport?.columns ?? 50
    // ความสูงของแผง (บรรทัด); แบบ inline กรอบสูงตามเนื้อหา จึงไม่ยืด
    const fill = e.props.placement === 'inline' || e.props.placement === 'widget' ? 0 : (e.props.scroll?.bodyRows ?? 0)
    // รู้ว่ากำลังเลื่อนจากตรงนี้ ไม่ใช้ ui.scroll: hook นั้นคั่นคำสั่งเลื่อน เลื่อนเร็วแล้ว engine ตอบตำแหน่งผิด
    const offset = e.props.scroll?.offset ?? 0
    if (offset !== lastOffset) {
      lastOffset = offset
      scrolledAt = await $.clock.now()
    }
    // engine ขอวาดใหม่ทุกครั้งที่เลื่อน: ส่งรูปชุดใหม่กลางคันทำให้แอป desktop เด้ง จึงคืนภาพเดิมถ้าไม่มีอะไรเปลี่ยน
    // เทียบเนื้อข้อมูล เพราะ read คืนสำเนาใหม่ทุกครั้ง
    const key = JSON.stringify([e.surface, cols, fill, tab, more, picker, colorNote, noClient, cfg, runs, usage, notice, reloading, deduped, viewed, log, isEndedOpen, isAllSteps, storedDays, sessionDays, tick, sessionId])
    if (drawn?.key === key) return drawn.tree
    const { Svg, svg, canIcon, bareBtn, iconBtn, switchBtn, small, tiny, canSize } = widgets(els, e.surface, ++paneDraws)
    // rich = วาดรูปได้; terminal ใช้ตัวอักษรแทน
    const rich = Svg !== undefined
    // Client = ชิ้นที่รับการชี้และลากเมาส์เองได้ มีเฉพาะแอป desktop
    const Client = e.surface === 'desktop' && canIcon && canSize && !noClient && 'Client' in els ? els.Client : undefined
    const Markdown = e.surface !== 'terminal' && 'Markdown' in els ? els.Markdown : undefined
    const now = await $.clock.now()
    const dim = { dimColor: true as const }
    const xs = rich && canSize ? 'xs' : 0

    // ----- ชิ้นส่วนที่ใช้ทั้งสองหน้า -----

    /* eslint-disable @typescript-eslint/no-explicit-any */
    const heading = (title: string, right?: string) => (
      <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
        <Text bold {...small}>
          {title}
        </Text>
        {right ? (
          <Text {...dim} {...tiny}>
            {right}
          </Text>
        ) : null}
      </Box>
    )
    /** เส้นคั่นบาง ๆ สีตามธีม; ที่วาดไม่ได้ไม่มีเส้น */
    const divider = (k: string) => (rich && canSize ? <Box key={k} height={0.05} backgroundColor="promptBorder" /> : null)
    const rows = (id: string, list: any[]) => (
      <Box flexDirection="column">{list.flatMap((row, i) => [divider(`line:${id}:${i}`), row])}</Box>
    )
    /** แถวตั้งค่า: ชื่อ+คำอธิบายชิดซ้าย ตัวควบคุมชิดขวา; แผงแคบตัวควบคุมลงบรรทัดใหม่ */
    const field = (k: string, label: string, hint: string, control: any) => (
      <Box
        key={k}
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        gap={1}
        paddingY={xs}
        flexWrap={cols < 40 ? 'wrap' : 'nowrap'}
      >
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          <Text {...small}>{label}</Text>
          <Text {...dim} {...tiny}>
            {hint}
          </Text>
        </Box>
        <Box flexDirection="row" alignItems="center" gap={xs || 1} flexShrink={0}>
          {control}
        </Box>
      </Box>
    )
    /* eslint-enable @typescript-eslint/no-explicit-any */
    const LABEL_W = 11
    /** ชื่อ | หลอด | ค่า แล้วคำอธิบายใต้หลอด; ชื่อกว้างคงที่ หลอดทุกแถวจึงตรงกัน */
    const meter = (k: string, label: string, pct: number, color: string, value: string, sub = '', barH = 8, warn?: Color) => (
      <Box key={k} flexDirection="column">
        <Box flexDirection="row" alignItems="center" gap={2}>
          <Box width={LABEL_W} flexShrink={0}>
            <Text {...dim} {...small}>
              {label}
            </Text>
          </Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            {svg(barSvg(pct, color, barH), `${label} ${value}`, undefined, barH) ?? (
              <Text color={color as Color}>{bar(pct, Math.min(20, cols - LABEL_W - 18))}</Text>
            )}
          </Box>
          <Box {...(canSize ? { minWidth: 5 } : {})} flexShrink={0} justifyContent="flex-end">
            <Text color={warn} {...small}>
              {value}
            </Text>
          </Box>
        </Box>
        {sub ? (
          <Box paddingLeft={LABEL_W + 2}>
            <Text {...dim} {...tiny}>
              {sub}
            </Text>
          </Box>
        ) : null}
      </Box>
    )
    const tokens = (n: number) => `${fmtTok(n)} tokens`

    /** isButton = แถวในรายการ กดเพื่อดูการทำงาน */
    const taskRow = (r: Run, isOn: boolean, isButton = true) => {
      const st = r.status === 'running' && !isOn ? 'unknown' : r.status
      const [mark, color] = TASK_MARK[st]
      const px = isOn ? 32 : 26
      const time = fmtDur(r.durationMs + (isOn ? now - roundStart(r) : 0))
      const open = () => openTask($, r.agentId)
      // พื้นหลังตอนชี้ครอบพอดีกับเนื้อหา: เว้นข้างในไม่ให้เบียดข้อความ และเว้นข้างนอกไม่ให้ชนเส้นคั่น (task ที่จบแล้วไม่มีเส้นคั่น แถวจึงติดกัน)
      const isCard = isButton && canIcon && e.surface === 'desktop' // surface อื่นวาดปุ่มแบบนี้เหลือแค่ชื่อปุ่ม
      const pad = isCard && canSize ? { paddingX: 'sm' as const, paddingY: isOn ? ('sm' as const) : ('xs' as const) } : { paddingY: isOn ? (xs as 'xs' | 0) : (0 as const) }
      const row = (
        <Box flexDirection="row" alignItems={rich ? 'center' : 'flex-start'} gap={1} {...pad}>
          <Box width={rich ? 4 : 1} flexShrink={0} justifyContent="center">
            {svg(claudeSvg(st, stageOf(r.role)), STATUS_LABEL[st], px, Math.round((px * 29) / 31)) ?? <Text color={color}>{mark}</Text>}
          </Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1}>
            {isButton && !isCard ? (
              <Button key={`run:${r.agentId}`} plain onPress={open}>
                {runName(r)}
              </Button>
            ) : (
              <Text bold={isOn} {...small}>
                {runName(r)}
              </Text>
            )}
            <Text {...tiny}>
              {isOn ? <Text {...dim}>{roleLabel(r)}</Text> : <Text color={color}>{STATUS_LABEL[st]}</Text>}
              <Text {...dim}>
                {' '}
                · {modelName(r.model)} · {time}
              </Text>
            </Text>
          </Box>
          <Box flexDirection="column" alignItems="flex-end" flexShrink={0}>
            <Text bold {...small}>
              {fmtTok(totalTok(r))}
            </Text>
            <Text {...dim} {...tiny}>
              tokens
            </Text>
          </Box>
          {isCard ? svg(ICON_OPEN, '', 14, 14) : null}
        </Box>
      )
      if (!isCard) return row
      return (
        <Box key={`row:${r.agentId}`} flexDirection="column" paddingY={isOn ? xs : 0}>
          {bareBtn(`run:${r.agentId}`, `ดูการทำงานของ ${runName(r)}`, open, row)}
        </Box>
      )
    }

    // ----- หน้าหลัก: โควตา, token ของ session, งาน -----

    const mainPage = () => {
      const limits = freshLimits(usage.limits, now)
      const quota = (kind: string, color: string) => {
        const l = limits.find(x => x.kind === kind)
        const label = LIMIT_LABEL[kind] ?? kind
        if (!l) return meter(`quota:${kind}`, label, 0, color, '–', 'ไม่มีข้อมูล')
        const sub = fmtReset(l.resetsAt, now, kind !== 'five_hour') || (kind === 'five_hour' ? 'ยังไม่เริ่มรอบใหม่' : '')
        return meter(`quota:${kind}`, label, l.percent, color, `${Math.round(l.percent)}%`, sub, 8, warnColor(l.percent))
      }
      const context = usage.contextWindow > 0 ? (usage.contextPercent ?? 0) : undefined

      // แสดงของ session นี้เท่านั้น; ตัวที่ยังทำอยู่แสดงต่อแม้ /clear แล้ว; งานที่ถูกบล็อก (ประวัติเก่า) ไม่แสดง
      const tasks = runs.filter(r => r.status !== 'denied' && (r.sessionId === sessionId || isLive(r, now))).reverse()
      const live = tasks.filter(r => isLive(r, now))
      const ended = tasks.filter(r => !isLive(r, now) && !r.cleared)
      const toggleEnded = () => update($, endedAtom, v => !v)
      const endedTitle = !isEndedOpen
        ? `task ที่จบแล้ว (${ended.length})`
        : ended.length > MAX_ENDED
          ? `task ที่จบแล้ว (ล่าสุด ${MAX_ENDED} จาก ${ended.length})`
          : 'task ที่จบแล้ว'
      const used = (list: Run[]) => tokens(list.reduce((n, r) => n + totalTok(r), 0))
      const models = tokensByModel(sessionDays, runs.filter(r => r.sessionId === sessionId))
        .map(([name, value]) => ({ name, value, color: modelColor(name) }))
        .filter(m => m.value > 0)

      return [
        <Box key="quota" flexDirection="column" gap={xs}>
          {quota('five_hour', quotaColor(cfg, 'five'))}
          {quota('seven_day', quotaColor(cfg, 'week'))}
          {limits.filter(l => l.kind !== 'five_hour' && l.kind !== 'seven_day').map(l => quota(l.kind, quotaColor(cfg, 'week')))}
          {context === undefined
            ? meter('quota:context', 'Context', 0, quotaColor(cfg, 'context'), '–', 'ไม่มีข้อมูล')
            : meter(
                'quota:context',
                'Context',
                context,
                quotaColor(cfg, 'context'),
                `${Math.round(context)}%`,
                `${fmtTok(usage.contextTokens ?? 0)} จาก ${tokens(usage.contextWindow)}`,
                8,
                warnColor(context),
              )}
        </Box>,
        models.length > 0 && (
          <Box key="session" flexDirection="column" gap={xs}>
            {heading('token ที่ใช้ใน session นี้', `รวม ${tokens(models.reduce((n, m) => n + m.value, 0))}`)}
            {svg(stackSvg(models), models.map(m => `${m.name} ${fmtTok(m.value)}`).join(', '), undefined, 8) ?? (
              <Box flexDirection="row">
                {splitWidth(models.map(m => m.value), Math.max(models.length, cols - 2), 1).map((n, i) => (
                  <Text key={`cell:${models[i]!.name}`} color={models[i]!.color as Color}>
                    {'█'.repeat(n)}
                  </Text>
                ))}
              </Box>
            )}
            <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
              {models.map(m => (
                <Text key={`model:${m.name}`} {...tiny}>
                  <Text color={m.color as Color}>● </Text>
                  {m.name} {fmtTok(m.value)}
                </Text>
              ))}
            </Box>
          </Box>
        ),
        live.length > 0 && (
          <Box key="live" flexDirection="column" gap={xs}>
            {heading(`กำลังทำ ${live.length} task`, used(live))}
            {rows('live', live.map(r => taskRow(r, true)))}
          </Box>
        ),
        ended.length > 0 && (
          <Box key="ended" flexDirection="column" gap={xs}>
            <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
              {canIcon ? (
                <Text bold {...small}>
                  {endedTitle}
                </Text>
              ) : (
                <Button key="ended" plain onPress={toggleEnded}>
                  {`${isEndedOpen ? '▾' : '▸'} ${endedTitle}`}
                </Button>
              )}
              <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
                <Text {...dim} {...tiny}>
                  {used(ended)}
                </Text>
                {iconBtn('clear', 'clear task ที่จบแล้ว', ICON_CLEAR, () => clearRuns($, ended.map(r => r.agentId)))}
                {canIcon ? iconBtn('ended', isEndedOpen ? 'หุบ task ที่จบแล้ว' : 'กาง task ที่จบแล้ว', chevronSvg(isEndedOpen), toggleEnded) : null}
              </Box>
            </Box>
            {isEndedOpen ? divider('line:ended') : null}
            {isEndedOpen ? <Box flexDirection="column">{ended.slice(0, MAX_ENDED).map(r => taskRow(r, false))}</Box> : null}
          </Box>
        ),
        // กลางพื้นที่ที่เหลือด้านล่าง
        live.length === 0 && (
          <Box key="idle" flexDirection="column" flexGrow={1} alignItems="center" justifyContent="center" paddingY={1}>
            <Text {...dim} {...small}>
              ไม่มี task ที่กำลังทำ
            </Text>
          </Box>
        ),
      ]
    }

    // ----- หน้าดูการทำงานของ task -----

    const taskPage = (r: Run) => {
      const isOn = isLive(r, now)
      const items = log.agentId === r.agentId ? log.items : []
      const isLoading = log.agentId !== r.agentId || log.status === 'loading'
      const prose = (text: string) => (Markdown ? <Markdown text={text} /> : <Text {...small}>{text}</Text>)
      // ขั้น = การใช้เครื่องมือ 1 ครั้ง เรียงจากบนลงล่างตามที่ทำจริง ขั้นที่กำลังทำจึงอยู่ล่างสุดเสมอ
      const prompt = items[0]?.kind === 'prompt' ? items[0] : undefined
      const last = items.at(-1)
      const answer = !isOn && last?.kind === 'text' ? last : undefined
      const tools = items.filter(x => x.kind === 'tool')
      // อ่านมาแค่ช่วงล่าสุด: นับเลขขั้นต่อจากของก่อนหน้า
      const total = log.isCut ? Math.max(r.steps ?? 0, tools.length) : tools.length
      const first = total - tools.length
      const isDoing = tools.some(x => x.state === 'running')
      const hidden = isAllSteps ? 0 : Math.max(0, tools.length - RECENT_STEPS)
      const summary = !isOn ? `ทำไป ${total} ขั้น` : isDoing ? `กำลังทำขั้นที่ ${total}` : `ทำแล้ว ${total} ขั้น`
      const current = { backgroundColor: 'userMessageBackground' as const, paddingX: 1 }
      const step = (x: LogItem, n: number) => {
        const isNow = x.state === 'running'
        const [mark, color, state]: [string, Color, string] =
          isNow ? ['●', 'suggestion', 'กำลังทำ'] : x.state === 'error' ? ['✗', 'error', 'ผิดพลาด'] : ['✓', 'success', '']
        return (
          <Box key={`step:${n}`} flexDirection="row" alignItems="flex-start" gap={1} paddingY={xs} {...(isNow ? current : { paddingX: 1 })}>
            <Box width={3} flexShrink={0} justifyContent="flex-end">
              <Text {...(isNow ? { bold: true } : dim)} {...small}>
                {n}
              </Text>
            </Box>
            <Text color={color} {...small}>
              {mark}
            </Text>
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              <Text bold={isNow} {...small}>
                {toolLabel(x.tool ?? '')}
              </Text>
              {x.text ? (
                <Text {...dim} {...tiny}>
                  {x.text}
                </Text>
              ) : null}
            </Box>
            {state ? (
              <Text color={color} {...tiny}>
                {state}
              </Text>
            ) : null}
          </Box>
        )
      }
      return [
        <Box key="task" flexDirection="column">
          {taskRow(r, isOn, false)}
        </Box>,
        items.length === 0 && (
          <Text key="empty" {...dim} {...small}>
            {isLoading ? 'กำลังโหลด' : isOn ? 'ยังไม่มีอะไรให้แสดง' : 'อ่านการทำงานของ task นี้ไม่ได้แล้ว'}
          </Text>
        ),
        answer && (
          <Box key="answer" flexDirection="column" gap={xs}>
            {heading('คำตอบ')}
            {prose(answer.text)}
          </Box>
        ),
        items.length > 0 && (isOn || tools.length > 0) && (
          <Box key="log" flexDirection="column" gap={xs}>
            {heading('ขั้นตอน', summary)}
            {hidden > 0 || isAllSteps ? (
              <Button key="allSteps" plain onPress={() => update($, allStepsAtom, v => !v)}>
                {isAllSteps ? 'แสดงเฉพาะขั้นล่าสุด' : `แสดงขั้นที่ ${first + 1}–${first + hidden}`}
              </Button>
            ) : null}
            {isAllSteps && first > 0 ? (
              <Text {...dim} {...tiny}>
                ขั้นที่ 1–{first} เก่าเกินกว่าจะแสดง
              </Text>
            ) : null}
            {rows('log', tools.slice(hidden).map((x, i) => step(x, first + hidden + i + 1)))}
            {isOn && !isDoing ? (
              <Box key="wait" flexDirection="row" gap={1} paddingY={xs} {...current}>
                <Box width={3} flexShrink={0} />
                <Text color="suggestion" {...small}>
                  ●
                </Text>
                <Text bold {...small}>
                  กำลังรอโมเดลตอบ
                </Text>
              </Box>
            ) : null}
          </Box>
        ),
        prompt && (
          <Box key="prompt" flexDirection="column" gap={xs}>
            {heading('คำสั่งที่ส่งให้ task')}
            {prose(prompt.text)}
          </Box>
        ),
      ]
    }

    // ----- หน้าตั้งค่า -----

    const colorPicker = (k: QuotaKey) => {
      const color = quotaColor(cfg, k)
      return (
        <Box key={`picker:${k}`} flexDirection="column" gap={xs}>
          {svg(barSvg(60, color), `ตัวอย่างหลอด ${QUOTAS.find(q => q.key === k)!.label}`, undefined, 8)}
          <Box flexDirection="row" flexWrap="wrap" gap={xs || 1}>
            {PRESET_COLORS.map(c =>
              canIcon ? (
                bareBtn(`preset:${c}`, `ใช้สี ${c}`, () => setColor($, k, c), svg(swatchSvg(c, c === color), '', 24, 24))
              ) : (
                <Button key={`preset:${c}`} plain label={`ใช้สี ${c}`} onPress={() => setColor($, k, c)}>
                  <Text color={c as Color}>{c === color ? '◉' : '●'}</Text>
                </Button>
              ),
            )}
          </Box>
          {Client ? <Client key="colorSliders" module="./color.tsx" width="100%" props={{ color }} /> : null}
          <Input
            key="hex"
            label="รหัสสี"
            value={color}
            placeholder="#7ED69A"
            submitLabel="ใช้สีนี้"
            onSubmit={async v => {
              const hex = toHex(v)
              if (hex) await setColor($, k, hex)
              else await update($, colorNoteAtom, () => 'รหัสสีต้องเป็นตัวเลข 0-9 หรือ A-F 6 ตัว เช่น #7ED69A')
            }}
          />
          {colorNote ? (
            <Text color="error" {...tiny}>
              {colorNote}
            </Text>
          ) : null}
        </Box>
      )
    }

    const settingsPage = () => {
      const mode = MODE_OPTS.findIndex(o => o.value === modeOf(cfg))
      const today = startOfDay(now)
      const days = tokensByModel(storedDays.filter(d => d.at === today), runs.filter(r => r.startedAt >= today && r.status !== 'denied')).filter(([, n]) => n > 0)
      const dayTotal = days.reduce((n, [, v]) => n + v, 0)
      return [
        <Box key="mode" flexDirection="column" gap={xs}>
          {heading('โหมดแบ่ง task')}
          {Client ? (
            <Client key="modeSlider" module="./slider.tsx" width="100%" props={{ value: mode, labels: MODE_OPTS.map(o => o.label) }} />
          ) : (
            <Select
              key="mode"
              options={MODE_OPTS.map(({ value, label }) => ({ value, label }))}
              value={modeOf(cfg)}
              onSelect={v => setConfig($, { mode: v as DelegationMode })}
            />
          )}
          <Text {...dim} {...tiny}>
            {MODE_OPTS[mode]!.hint}
          </Text>
        </Box>,
        <Box key="roles" flexDirection="column" gap={xs}>
          {heading('ระดับ task', 'โมเดลและ effort')}
          {rows('roles', [
            ...ROLES.map(def =>
              field(`row:${def.id}`, def.name, def.hint, [
                <Box key={`cell:model:${def.id}`} width={15}>
                  <Select
                    key={`model:${def.id}`}
                    options={MODEL_OPTS}
                    value={cfg.roles[def.id].model}
                    onSelect={v => setRole($, def.id, { model: v as ModelChoice })}
                  />
                </Box>,
                <Box key={`cell:effort:${def.id}`} width={12}>
                  <Select
                    key={`effort:${def.id}`}
                    options={EFFORT_OPTS}
                    value={cfg.roles[def.id].effort}
                    onSelect={v => setRole($, def.id, { effort: v as EffortChoice })}
                  />
                </Box>,
              ]),
            ),
            field(
              'f:parallel',
              'ทำงานพร้อมกันสูงสุด',
              'จำนวน sub-agent ที่ทำงานพร้อมกันได้',
              <Box width={12}>
                <Select
                  key="maxParallel"
                  options={PARALLEL_OPTS}
                  value={String(cfg.maxParallel)}
                  onSelect={v => setConfig($, { maxParallel: Number(v) })}
                />
              </Box>,
            ),
          ])}
        </Box>,
        <Box key="today" flexDirection="column" gap={xs}>
          {heading('token ที่ใช้วันนี้', dayTotal > 0 ? `รวม ${tokens(dayTotal)}` : undefined)}
          {days.length === 0 ? (
            <Text {...dim} {...tiny}>
              วันนี้ยังไม่มีการใช้
            </Text>
          ) : null}
          {days.map(([name, n]) => meter(`today:${name}`, name, (n / dayTotal) * 100, modelColor(name), fmtTok(n), '', 6))}
        </Box>,
        <Box key="more" flexDirection="column" gap={xs}>
          {canIcon ? (
            bareBtn('more', more ? 'หุบเพิ่มเติม' : 'กางเพิ่มเติม', () => update($, moreAtom, m => !m), (
              <Box flexDirection="row" justifyContent="space-between" alignItems="center">
                <Text bold {...small}>
                  เพิ่มเติม
                </Text>
                {svg(chevronSvg(more), '', 16, 16)}
              </Box>
            ))
          ) : (
            <Button key="more" plain onPress={() => update($, moreAtom, m => !m)}>
              {more ? '▾ เพิ่มเติม' : '▸ เพิ่มเติม'}
            </Button>
          )}
          {more
            ? rows('more', [
                field(
                  'f:band',
                  'แถบเหนือช่องพิมพ์',
                  'แสดงจำนวน task และปุ่มเหนือช่องพิมพ์',
                  switchBtn('bandToggle', !cfg.hideBand, cfg.hideBand ? 'แสดงแถบ' : 'ซ่อนแถบ', () => setConfig($, { hideBand: !cfg.hideBand })),
                ),
                <Box key="f:colors" flexDirection="column" gap={xs} paddingY={xs}>
                  <Text {...small}>สีหลอดโควตา</Text>
                  <Box flexDirection="row" gap={rich ? 2 : 1} flexWrap="wrap">
                    {QUOTAS.map(({ key: k, label }) => {
                      const toggle = async () => {
                        await update($, colorNoteAtom, () => '')
                        await update($, pickerAtom, p => (p === k ? '' : k))
                      }
                      const name = picker === k ? `ปิดช่องเลือกสี ${label}` : `เลือกสีหลอด ${label}`
                      return canIcon ? (
                        bareBtn(
                          `color:${k}`,
                          name,
                          toggle,
                          <Box flexDirection="row" alignItems="center" gap={1}>
                            {svg(swatchSvg(quotaColor(cfg, k), picker === k), '', 24, 24)}
                            <Text bold={picker === k} {...small}>
                              {label}
                            </Text>
                          </Box>,
                        )
                      ) : (
                        <Button key={`color:${k}`} plain label={name} onPress={toggle}>
                          <Text color={quotaColor(cfg, k) as Color}>● </Text>
                          <Text bold={picker === k}>{label}</Text>
                        </Button>
                      )
                    })}
                  </Box>
                  {picker ? colorPicker(picker) : null}
                </Box>,
                field(
                  'f:reset',
                  'คืนค่าเริ่มต้น',
                  'โหมด ระดับ task จำนวนที่ทำพร้อมกัน และสีหลอด',
                  <Button
                    key="reset"
                    plain
                    label="คืนค่าเริ่มต้น"
                    onPress={async () => {
                      const v = await setConfig($, { ...DEFAULT_CONFIG, enabled: cfg.enabled, hideBand: cfg.hideBand })
                      for (const r of ROLES) await syncAgent($, r.id, v)
                    }}
                  >
                    <Text bold {...small}>
                      คืนค่า
                    </Text>
                  </Button>,
                ),
              ])
            : null}
        </Box>,
      ]
    }

    const isSettings = tab === 'settings'
    const task = isSettings || viewed === '' ? undefined : runs.find(r => r.agentId === viewed)
    const isMain = !isSettings && task === undefined
    const head = (
      <Box key="head" flexDirection="column">
        <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Text>
            {!isMain || canIcon ? null : <Text color={cfg.enabled ? 'success' : 'inactive'}>{cfg.enabled ? '● ' : '○ '}</Text>}
            <Text bold>{isSettings ? 'ตั้งค่า' : task ? 'task' : 'sub-agents'}</Text>
            <Text {...dim} {...small}>
              {' '}
              {isSettings ? `v${VERSION}` : task ? '' : cfg.enabled ? 'ใช้งานอยู่' : 'ปิดอยู่'}
            </Text>
          </Text>
          {!isMain ? (
            <Box flexDirection="row" alignItems="center" gap={1}>
              {task && e.surface === 'desktop' ? (
                canIcon ? (
                  bareBtn('appTasks', 'เปิดงานเบื้องหลังของแอป', () => openAppTasks($), (
                    <Box flexDirection="row" alignItems="center" gap={1} {...(canSize ? { paddingX: 'sm' as const, paddingY: 'xs' as const } : {})}>
                      {svg(ICON_APP, '', 16, 16)}
                      <Text {...small}>งานเบื้องหลัง</Text>
                    </Box>
                  ))
                ) : (
                  <Button key="appTasks" variant="secondary" onPress={() => openAppTasks($)}>
                    งานเบื้องหลัง
                  </Button>
                )
              ) : null}
              {iconBtn('back', 'กลับ', ICON_BACK, async () => {
                await update($, taskAtom, () => '')
                await update($, tabAtom, (): Tab => 'main')
              })}
            </Box>
          ) : (
            <Box flexDirection="row" alignItems="center" gap={1}>
              {switchBtn('master', cfg.enabled, cfg.enabled ? 'ปิด sub-agents' : 'เปิด sub-agents', () => setConfig($, { enabled: !cfg.enabled }))}
              {iconBtn('reload', reloading.isLoading ? 'กำลังโหลด' : 'โหลดตัวเลขใหม่', reloadSvg(reloading.isLoading), async () => void reload($))}
              {iconBtn('settings', 'ตั้งค่า', ICON_GEAR, async () => {
                await pullStore($).catch(() => undefined)
                await update($, tabAtom, (): Tab => 'settings')
              })}
            </Box>
          )}
        </Box>
        {isMain && deduped > 0 ? (
          <Text {...dim} {...tiny}>
            กัน task ซ้ำแล้ว {deduped} ครั้งใน session นี้
          </Text>
        ) : null}
        {isMain && reloading.note ? (
          <Text {...dim} {...tiny}>
            {reloading.note}
          </Text>
        ) : null}
        {isMain && notice ? <Text color="warning">⚠ {notice}</Text> : null}
      </Box>
    )
    const page = (
      <Box flexDirection="column" flexShrink={0} gap={rich && canSize ? 'sm' : 1} {...(rich ? { width: '100%' as const } : { paddingX: 1 })} {...(fill > 0 && isMain ? { minHeight: fill } : {})}>
        {head}
        {isSettings ? settingsPage() : task ? taskPage(task) : mainPage()}
      </Box>
    )
    // แอป desktop วาดแผงใหม่ทุกแถวที่เลื่อนผ่าน และถ้าเคยกดในแผงจะโฟกัสกล่องนอกสุดซ้ำทุกครั้งที่วาด หน้าจึงเด้ง
    // กล่องแบบ overflowX="scroll" แอปไม่ทำให้โฟกัสได้ จึงไม่มีการโฟกัสซ้ำ; ข้างในกว้างเท่าแผง ข้อความยังขึ้นบรรทัดใหม่ตามเดิม
    const tree =
      e.surface === 'desktop' ? (
        <Box flexDirection="column" overflowX="scroll" width="100%">
          {page}
        </Box>
      ) : (
        page
      )
    drawn = { key, tree }
    return tree
  })
}
