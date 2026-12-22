export type Tab = 'main' | 'settings'
export type HistoryRange = 'session' | 'today' | 'week' | 'all'

/** ระดับความยากของงาน (ไม่ใช่ประเภทงาน) */
export type RoleId = 'hardest' | 'complex' | 'careful' | 'standard' | 'light'
/** ตัวเลือก icon ที่กางอยู่ในหน้าตั้งค่า */
export type Picker = '' | `${'model' | 'effort'}:${RoleId}`
/** isApp = Remote Control ของ session นี้ที่แอป Claude เปิดเอง ไม่ใช่ process ที่แผงเปิด */
export type RemoteState = { status: 'off' | 'starting' | 'on' | 'error'; url?: string; detail?: string; isApp?: boolean }
export type ModelChoice =
  | 'claude-opus-5-6'
  | 'claude-opus-5-5'
  | 'claude-sonnet-5-6'
  | 'claude-sonnet-5-5'
  | 'claude-haiku-5-5'
  | 'claude-fable-5-2'
  | 'inherit'
export type EffortChoice = 'default' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** วิธีแบ่งงานที่ต่อท้ายคำอธิบาย Agent tool: ประหยัด / ปกติ / เค้นสมอง */
export type DelegationMode = 'economy' | 'normal' | 'max'
export type RingKey = 'week' | 'five' | 'context'

export type RoleRule = { enabled: boolean; model: ModelChoice; effort: EffortChoice }

export type Config = {
  /** สวิตช์หลัก: ปิดแล้ว Claude แตก sub-agent ไม่ได้ */
  enabled: boolean
  roles: Record<RoleId, RoleRule>
  /** จำนวน sub-agent ที่ทำงานพร้อมกันได้; 0 = ไม่จำกัด */
  maxParallel: number
  /** โหมดประหยัด: % ของ usage 5 ชม. ที่ทุกระดับเปลี่ยนไปใช้ Haiku; 0 = ปิด */
  saverAt: number
  /**
   * ซ่อนแถบ sub-agents เหนือช่องพิมพ์ (ไม่มีช่องนี้ = แสดง)
   * ชื่อเดิม bandHidden มาจากปุ่ม ✕ ที่เอาออกแล้วใน 0.1.21 จึงไม่อ่านค่านั้นอีก ให้แถบกลับมาแสดง
   */
  hideBand?: boolean
  /** ไม่มีช่องนี้ = normal */
  mode?: DelegationMode
  /** สีวงแหวน usage ที่ผู้ใช้เลือก (#rrggbb); ไม่มี = สีเริ่มต้น */
  ringColors?: Partial<Record<RingKey, string>>
}

export type RunStatus = 'running' | 'done' | 'failed' | 'aborted' | 'denied' | 'unknown'

export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number }

export type Run = Tokens & {
  agentId: string
  /** session ที่สั่งงานนี้ (ประวัติเก่าไม่มี) */
  sessionId?: string
  /** ประวัติเก่าอาจเป็น role เดิม เช่น advisor */
  role: string
  type: string
  description: string
  model: string
  /** effort ที่ engine ส่งจริง (turn.step) หรือที่ตั้งไว้ของระดับนั้น; ไม่มี = ไม่ทราบ */
  effort?: string
  background: boolean
  startedAt: number
  endedAt?: number
  /** เริ่มรอบล่าสุดเมื่อถูกเรียกให้ทำต่อหลังจบไปแล้ว */
  resumedAt?: number
  status: RunStatus
  denyReason?: string
  turns: number
  durationMs: number
  /** คำสำคัญของงาน (description + ไฟล์ใน prompt) ไว้เทียบงานซ้ำ */
  key?: string[]
  /** token ของ turn ที่ยังไม่จบ; จบแล้วย้ายเข้ายอดรวม */
  pending?: Tokens
}

export type LimitSnap = { kind: string; percent: number; resetsAt?: string }

export type UsageSnap = {
  at: number
  startedAt: number
  limits: LimitSnap[]
  contextPercent?: number
  contextTokens?: number
  contextWindow: number
}

/** token ของ thread หลักแยกตาม model (รายวัน; at = เที่ยงคืนของวันนั้น) */
export type ModelDay = Tokens & {
  at: number
  model: string
  turns: number
}

declare module 'claude-code' {
  interface PluginState {
    'subagent-control': {
      tab: Tab
      picker: Picker
      remote: RemoteState
      range: HistoryRange
      paneOpen: boolean
      notice: string
      deduped: number
      tick: number
      config: Shaped<Config>
      runs: Shaped<Run[]>
      modelUsage: Shaped<ModelDay[]>
      sessionModels: ModelDay[]
      usage: Shaped<UsageSnap>
    }
  }
}
