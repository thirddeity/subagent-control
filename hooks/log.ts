import type { SessionMessage } from 'claude-code'

import type { LogItem } from '../types'

// การทำงานของ task เดียว แปลงจากบทสนทนาของ agent เป็นรายการที่แผงแสดง

export const MAX_LOG_ITEMS = 60
const MAX_TEXT = 4000

/** Markdown ไม่รับตัวอักษรควบคุมนอกจาก tab กับขึ้นบรรทัดใหม่ */
// eslint-disable-next-line no-control-regex
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim()
const cut = (s: string, max: number) => {
  const chars = [...s]
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : s
}
/** ข้อความที่ระบบแทรกให้ agent ไม่ใช่คำสั่งของ task */
const withoutReminders = (s: string) => s.replace(/<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder\b[^>]*>/g, '')

/** สิ่งที่เครื่องมือทำอยู่ด้วย: ชื่อไฟล์ คำสั่ง หรือคำค้น บรรทัดเดียว */
export function toolTarget(input: unknown): string {
  if (typeof input !== 'object' || input === null) return ''
  const v = input as Record<string, unknown>
  const path = v.file_path ?? v.notebook_path
  if (typeof path === 'string') return cut(clean(path).split('/').filter(Boolean).slice(-2).join('/'), 160)
  const found = [v.description, v.command, v.pattern, v.query, v.url, v.skill, v.path, v.prompt].find(x => typeof x === 'string' && x.trim() !== '')
  return typeof found === 'string' ? cut(clean(found).replace(/\s+/g, ' '), 160) : ''
}
/** mcp__server__tool เหลือแค่ชื่อ tool */
export const toolName = (name: string) => (name.startsWith('mcp__') ? (name.split('__').pop() ?? name) : name)

const TOOL_LABEL: Record<string, string> = {
  Read: 'อ่านไฟล์',
  Write: 'เขียนไฟล์',
  Edit: 'แก้ไฟล์',
  NotebookEdit: 'แก้ไฟล์',
  Bash: 'รันคำสั่ง',
  Grep: 'ค้นหาในไฟล์',
  Glob: 'หาไฟล์',
  WebSearch: 'ค้นเว็บ',
  WebFetch: 'อ่านหน้าเว็บ',
  Skill: 'ใช้ skill',
  Agent: 'สั่ง sub-agent',
}
/** เครื่องมือที่ไม่รู้จักแสดงชื่อจริง */
export const toolLabel = (tool: string) => TOOL_LABEL[tool] ?? tool

export const textItem = (kind: 'prompt' | 'text', s: string): LogItem[] => {
  const text = cut(clean(kind === 'prompt' ? withoutReminders(s) : s), MAX_TEXT)
  return text === '' ? [] : [{ kind, text }]
}
export const toolItem = (name: string, input: unknown, state?: LogItem['state']): LogItem => ({
  kind: 'tool',
  tool: toolName(name),
  text: toolTarget(input),
  ...(state ? { state } : {}),
})

/** เก่าไปใหม่; tool ที่ยังไม่มีผลลัพธ์ = กำลังทำ เฉพาะเมื่อ task ยังทำอยู่ */
export function logItems(messages: readonly SessionMessage[], isLive: boolean): LogItem[] {
  return messages.flatMap(m =>
    m.role === 'user'
      ? textItem('prompt', m.text)
      : [
          ...textItem('text', m.text),
          ...m.toolUses.map(u =>
            toolItem(u.tool, u.input, u.isError ? 'error' : isLive && u.text === undefined && u.result === undefined ? 'running' : undefined),
          ),
        ],
  )
}

/** engine วาดข้อความรวมได้จำกัดต่อครั้ง เกินแล้วส่วนที่เหลือว่างเปล่า */
const MAX_LOG_CHARS = 80_000
/** เก็บรายการใหม่สุดไว้เท่าที่วาดได้ */
export function latestItems(items: LogItem[]): LogItem[] {
  let left = MAX_LOG_CHARS
  let from = items.length
  while (from > 0 && items.length - from < MAX_LOG_ITEMS && (left -= items[from - 1]!.text.length) >= 0) from--
  return items.slice(from)
}
