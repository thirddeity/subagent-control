import { expect, test } from 'claude-code/testing'

import { claudeSvg, STAGES } from '../hooks/svg'

const STATUSES = ['running', 'done', 'failed', 'aborted', 'denied', 'unknown'] as const

test('every stage and status draws a self-contained svg', () => {
  for (const stage of STAGES)
    for (const st of STATUSES) {
      const s = claudeSvg(st, stage)
      expect(s.startsWith('<svg ')).toBe(true)
      expect(s.endsWith('</svg>')).toBe(true)
      expect(s.includes('viewBox="0 0 31 29"')).toBe(true)
      expect(/<script|href=/.test(s)).toBe(false)
    }
})

test('the five stages look different', () => {
  expect(STAGES).toEqual(['light', 'standard', 'careful', 'complex', 'hardest'])
  for (const st of STATUSES) expect(new Set(STAGES.map(stage => claudeSvg(st, stage))).size).toBe(5)
})

test('only running dances', () => {
  for (const stage of STAGES) {
    expect(claudeSvg('running', stage).includes('class="dance"')).toBe(true)
    expect(claudeSvg('done', stage).includes('dance')).toBe(false)
  }
})

test('no stage means standard', () => {
  for (const st of STATUSES) expect(claudeSvg(st)).toBe(claudeSvg(st, 'standard'))
})

test('grey states have no orange or accessory colour', () => {
  for (const stage of STAGES)
    for (const st of ['failed', 'aborted', 'denied', 'unknown'] as const) {
      const s = claudeSvg(st, stage)
      expect(s.includes('#D97757')).toBe(false)
      // ทุก fill ของตัวละครเป็นสีเทา (r=g=b โดยประมาณ) ยกเว้นป้ายแดงกากบาท
      const fills = [...s.matchAll(/fill="(#[0-9a-fA-F]{6})"/g)].map(m => m[1] ?? '').filter(c => c !== '#d0453f')
      for (const c of fills) {
        const rgb = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16))
        expect(Math.max(...rgb) - Math.min(...rgb) <= 12).toBe(true)
      }
    }
})
