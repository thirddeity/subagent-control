import { expect, test } from 'claude-code/testing'

import { latestItems, logItems, textItem, toolTarget } from '../hooks/log'

test('toolTarget: path เหลือสองส่วนท้าย, ไม่มี path ใช้คำสั่งหรือคำค้นบรรทัดเดียว', () => {
  expect(toolTarget({ file_path: '/Users/x/repo/src/parser.ts' })).toBe('src/parser.ts')
  expect(toolTarget({ notebook_path: '/a/b/c.ipynb' })).toBe('b/c.ipynb')
  expect(toolTarget({ file_path: 'README.md' })).toBe('README.md')
  expect(toolTarget({ command: ' npm\u0007 run\n\n  test ' })).toBe('npm run test')
  expect(toolTarget({ description: '  ', pattern: 'foo' })).toBe('foo')
  expect(toolTarget({ count: 1 })).toBe('')
  expect(toolTarget(null)).toBe('')
  expect(toolTarget('ls')).toBe('')
})

test('ข้อความใน log: ตัดตัวอักษรควบคุม (เก็บ tab กับขึ้นบรรทัดใหม่) และตัดข้อความยาว', () => {
  expect(textItem('text', 'a\u0000b\u001bc\td\r\ne\u009f')).toEqual([{ kind: 'text', text: 'abc\td\ne' }])
  expect(textItem('text', ' \u0007 ')).toEqual([])
  const long = textItem('text', 'x'.repeat(5000))[0]!.text
  expect(long.length).toBe(4000)
  expect(long.endsWith('…')).toBe(true)
  expect(textItem('text', 'x'.repeat(4000))[0]!.text).toBe('x'.repeat(4000))
  const target = toolTarget({ command: 'y'.repeat(300) })
  expect(target.length).toBe(160)
  expect(target.endsWith('…')).toBe(true)
})

test('logItems: ตัด system-reminder จากคำสั่ง และ tool ไม่มีผลลัพธ์เป็นกำลังทำเฉพาะตอน task ยังทำ', () => {
  const messages = [
    { role: 'user' as const, text: '<system-reminder id="1">ลับ</system-reminder id="1">ทำงาน', toolUses: [] },
    { role: 'assistant' as const, text: '', toolUses: [{ tool_use_id: 't1', tool: 'mcp__srv__lookup', input: { query: 'q' } }] },
  ]
  expect(logItems(messages, true)).toEqual([
    { kind: 'prompt', text: 'ทำงาน' },
    { kind: 'tool', tool: 'lookup', text: 'q', state: 'running' },
  ])
  expect(logItems(messages, false)[1]).toEqual({ kind: 'tool', tool: 'lookup', text: 'q' })
})

test('latestItems: ตัดของเก่าเมื่อยาวเกินที่วาดได้ เก็บของใหม่ไว้', () => {
  const items = Array.from({ length: 40 }, (_, i) => ({ kind: 'text' as const, text: `${i}`.padEnd(4000, 'x') }))
  const shown = latestItems(items)
  expect(shown.length).toBe(20)
  expect(shown.at(-1)).toEqual(items.at(-1)!)
  expect(latestItems(items.slice(0, 3)).length).toBe(3)
  expect(latestItems(Array.from({ length: 90 }, () => ({ kind: 'tool' as const, text: 'a' }))).length).toBe(60)
})
