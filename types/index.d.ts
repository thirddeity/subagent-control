export type Tab = 'main' | 'settings'

/** ระดับความยากของงาน (ไม่ใช่ประเภทงาน) */
export type RoleId = 'careful' | 'standard' | 'light'
/** isApp = Remote Control ของ session นี้ที่แอป Claude เปิดเอง ไม่ใช่ process ที่แผงเปิด */
export type RemoteState = { status: 'off' | 'starting' | 'on' | 'error'; url?: string; detail?: string; isApp?: boolean }
export type ModelChoice =
  | 'claude-opus-5-6'
  | 'claude-sonnet-5-6'
  | 'claude-haiku-5-5'
  | 'claude-fable-5-2'
  | 'inherit'
export type EffortChoice = 'default' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** วิธีแบ่งงานที่ต่อท้ายคำอธิบาย Agent tool: ประหยัด / ปกติ / เค้นสมอง */
export type DelegationMode = 'economy' | 'normal' | 'max'
/** หลอดโควตาในหน้าหลัก */
export type QuotaKey = 'five' | 'week' | 'context'

/** enabled เป็น true เสมอ: รุ่น 0.x อ่าน store เดียวกันและถือว่าไม่มีช่องนี้ = ปิด */
export type RoleRule = { enabled: true; model: ModelChoice; effort: EffortChoice }

export type Config = {
  /** สวิตช์หลัก: ปิดแล้ว Claude แตก sub-agent ไม่ได้ */
  enabled: boolean
  roles: Record<RoleId, RoleRule>
  /** จำนวน sub-agent ที่ทำงานพร้อมกันได้; 0 = ไม่จำกัด */
  maxParallel: number
  /**
   * ซ่อนแถบ sub-agents เหนือช่องพิมพ์ (ไม่มีช่องนี้ = แสดง)
   * ชื่อเดิม bandHidden มาจากปุ่ม ✕ ที่เอาออกแล้วใน 0.1.21 จึงไม่อ่านค่านั้นอีก ให้แถบกลับมาแสดง
   */
  hideBand?: boolean
  /** ไม่มีช่องนี้ = normal */
  mode?: DelegationMode
  /** สีหลอดโควตาที่ผู้ใช้เลือก (#rrggbb); ไม่มี = สีเริ่มต้น */
  quotaColors?: Partial<Record<QuotaKey, string>>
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
  /** agent ที่ workflow (เช่น Ultracode) สั่ง: แสดงอย่างเดียว ไม่ใช้กฎของ mod */
  workflow?: true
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
  /** จำนวนขั้น (ครั้งที่ใช้เครื่องมือ) ทั้งหมด; ประวัติเก่าไม่มี */
  steps?: number
  /** ผู้ใช้กด clear แล้ว: ไม่แสดงในรายการ แต่ token ยังนับ */
  cleared?: true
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

/** ปุ่ม reload; note = ทำไมตัวเลขไม่สด */
export type ReloadState = { isLoading: boolean; note?: string }

/** 1 บรรทัดในหน้าดูการทำงานของ task; prompt = คำสั่งที่ส่งให้ agent, text = ข้อความที่ agent ตอบ */
export type LogItem = { kind: 'prompt' | 'text' | 'tool'; text: string; tool?: string; state?: 'running' | 'error' }
/** การทำงานของ task ที่เปิดดูอยู่ (เก่าไปใหม่); isCut = มีรายการก่อนหน้าที่ไม่ได้แสดง */
export type TaskLog = { agentId: string; status: 'loading' | 'ready' | 'none'; items: LogItem[]; isCut: boolean }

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
      /** กลุ่ม "เพิ่มเติม" ในหน้าตั้งค่ากางอยู่ */
      more: boolean
      /** หลอดที่กำลังเลือกสี; '' = ปิดช่องเลือกสี */
      picker: QuotaKey | ''
      /** รหัสสีที่พิมพ์มาใช้ไม่ได้ */
      colorNote: string
      /** แอปวาด Client ไม่ได้: ใช้ตัวเลือกแบบธรรมดาแทน */
      noClient: boolean
      remote: RemoteState
      reload: ReloadState
      paneOpen: boolean
      /** agentId ของ task ที่เปิดดูอยู่; '' = หน้าหลัก */
      task: string
      log: TaskLog
      /** หน้าดู task แสดงทุกขั้น ไม่ใช่แค่ช่วงล่าสุด */
      allSteps: boolean
      /** รายการ task ที่จบแล้วกางอยู่ */
      ended: boolean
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
