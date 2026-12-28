import { expect, mock, test as rawTest } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { findDuplicate, taskKey } from '../hooks/dedupe'
import { claudeSvg, hexToHsv, hsvToHex, modelColor, toHex } from '../hooks/svg'
import type { Config, Run } from '../types'

// runtime มี setTimeout แต่ types ของ claude-code ไม่ได้ประกาศไว้
declare const setTimeout: (fn: (v?: unknown) => void, ms: number) => unknown

/** ทุกเทสต์อยู่ใน session 's1' */
const test = (name: string, fn: ($: Engine, on: On) => unknown) =>
  rawTest(name, async ($, on) => {
    on('session.id', () => ({ value: 's1' }) as never)
    await fn($, on)
  })

const PANE = {
  plugin: 'subagent-control',
  component: 'Pane',
  requestId: 'subagent-control',
  props: {
    title: 'sub-agents',
    isFocused: false,
    bodyColumns: 48,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
} as const

/** ไฟล์ store ที่ทุก session ใช้ร่วมกัน: เทสต์อ่าน/เขียน data ตรง ๆ แทน session อื่นได้ */
function sharedStore(on: On, data: Record<string, unknown> = {}) {
  const s = { data, writes: 0, versioned: false, onRead: () => {} }
  on('store.get', (_, e) => {
    const { key, isVersioned } = e as { key: string; isVersioned?: boolean }
    const value = structuredClone(s.data[key])
    const version = s.writes
    s.versioned ||= isVersioned === true
    s.onRead()
    return (isVersioned ? { value, version } : { value }) as never
  })
  on('store.set', (_, e) => {
    const { key, value, ifVersion } = e as { key: string; value: unknown; ifVersion?: number }
    if (ifVersion !== undefined && ifVersion !== s.writes) return { value: { isSet: false, version: s.writes } } as never
    s.data[key] = structuredClone(value)
    s.writes++
    return { value: ifVersion === undefined ? undefined : { isSet: true, version: s.writes } } as never
  })
  return s
}

/** ชื่อปุ่ม: สวิตช์ที่เป็นรูปมี label, ปุ่มข้อความมี text */
const nameOf = (b: { text: string; props: Record<string, unknown> } | undefined) => String(b?.props.label ?? b?.text)

const spawnArgs = (subagentType: string, description: string) =>
  ({ prompt: description, subagentType, description }) as never

test('ปิด sub-agents แล้วสถานะชัด และ spawn ถูกบล็อก', async ($, on) => {
  let spawned = 0
  on('agent.spawn', (_, e) => {
    spawned++
    return { model: e.model ?? 'x', agentId: 'a1' }
  })
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.now() }))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: /sub-agents ใช้งานอยู่/ })).toBeDefined()
    expect(nameOf(await ui.find({ type: 'Button', key: 'master' }))).toContain('ปิด sub-agents')

    await ui.press({ key: 'master' })
    expect(await ui.find({ type: 'Text', text: /sub-agents ปิดอยู่/ })).toBeDefined()
    expect(nameOf(await ui.find({ type: 'Button', key: 'master' }))).toContain('เปิด sub-agents')

    const res = await $.agent.spawn(spawnArgs('Explore', 'ค้นไฟล์'))
    expect(res.deny).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /ถูกบล็อก/ })).toBeUndefined()
    expect(spawned).toBe(0)

    await ui.press({ key: 'master' })
    await ui.unmount()
  }
})

test('ระดับกำหนด model: Plan→ยาก, general-purpose→ทั่วไป, Explore→เบา ไม่ดูประเภทงาน', async ($, on) => {
  const models: (string | undefined)[] = []
  on('agent.spawn', (_, e) => {
    models.push(e.model)
    return { model: e.model ?? 'x', agentId: `a${models.length}` }
  })
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.now() }))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.agent.spawn(spawnArgs('Plan', 'ออกแบบ API'))
  await $.agent.spawn(spawnArgs('general-purpose', 'write the onboarding document'))
  await $.agent.spawn(spawnArgs('Explore', 'ค้นหา route ทั้งหมด'))
  await $.agent.spawn(spawnArgs('subagent-control:careful', 'ออกแบบหน้า checkout'))
  expect(models).toEqual(['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-5-6'])
  expect((await ui.find({ type: 'Text', text: /ออกแบบ API/ }))?.text).toContain('ออกแบบ API')

  await ui.press({ key: 'settings' })
  await ui.select({ key: 'model:standard', value: 'claude-fable-5-2' })
  await $.agent.spawn(spawnArgs('general-purpose', 'translate the landing page'))
  expect(models[4]).toBe('claude-fable-5-2')
  await ui.press({ key: 'back' })
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  await ui.unmount()

  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await term.press({ key: 'settings' })
  await term.select({ key: 'model:standard', value: 'claude-haiku-5-5' })
  await $.agent.spawn(spawnArgs('general-purpose', 'summarize meeting notes'))
  expect(models[5]).toBe('claude-haiku-5-5')
  for (const m of ['claude-opus-5-6', 'claude-sonnet-5-6']) {
    await term.select({ key: 'model:standard', value: m })
    await $.agent.spawn(spawnArgs('general-purpose', `งานของ ${m}`))
    expect(models.at(-1)).toBe(m)
  }
  await term.unmount()
})

test('หลอดโควตา: ลำดับ 5 ชั่วโมง / 7 วัน / Context บอกเวลารีเซ็ต และไม่มีข้อมูลไม่แสดงเป็น 0%', async ($, on) => {
  const now = new Date(2026, 5, 3, 12, 0).getTime() // พุธ
  on('session.measure', () => ({ changed: [] }))
  on('clock.now', () => ({ value: now }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const bars = async () => (await ui.findAll({ type: 'Svg' })).map(x => String(x.props.alt)).filter(a => /^(5 ชั่วโมง|7 วัน|Context)/.test(a))
  expect(await bars()).toEqual(['5 ชั่วโมง –', '7 วัน –', 'Context –'])
  const iso = (ms: number) => new Date(ms).toISOString()
  await $.session.measure({
    rateLimits: [
      { kind: 'five_hour', percentUsed: 42.4, resetsAt: iso(now + 134 * 60_000) },
      { kind: 'seven_day', percentUsed: 100, resetsAt: iso(new Date(2026, 5, 5, 6, 0).getTime()) },
      { kind: 'seven_day_opus', percentUsed: 10 },
    ],
    context: { percent: 24, tokens: 48_000, window: 200_000 },
  } as never)
  expect(await bars()).toEqual(['5 ชั่วโมง 42%', '7 วัน 100%', '7 วัน (Opus) 10%', 'Context 24%'])
  expect(await ui.find({ type: 'Text', text: 'รีเซ็ตในอีก 2 ชม. 14 นาที' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'รีเซ็ตในอีก 1 วัน 18 ชม. (ศ. 06:00 น.)' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '48k จาก 200k tokens' })).toBeDefined()
  // ใกล้เต็มเตือนที่ตัวเลข
  expect((await ui.find({ type: 'Text', text: '100%' }))?.props.color).toBe('error')
  expect((await ui.find({ type: 'Text', text: '42%' }))?.props.color).toBeUndefined()
  await ui.unmount()
})

test('Remote control: เปิดแล้วได้ลิงก์, ปิดแล้วจบ, คำสั่งล้มเหลวบอกสาเหตุ', async ($, on) => {
  let argv: readonly string[] = []
  let hold: Promise<void> | undefined
  let release = () => {}
  on('process.spawn', async function* (_, e) {
    argv = e.argv
    if (!hold) {
      yield { stream: 'stderr', text: '\x1b[31mnot logged in\x1b[0m\n' }
      return { value: { code: 1, signal: null } } as never
    }
    // ลิงก์มาไม่ครบในชิ้นเดียว ต้องไม่ตัดกลาง
    yield { stream: 'stdout', text: 'Open https://claude.ai/code/ses' }
    yield { stream: 'stdout', text: 'sion_1?x=2\n' }
    await hold
    return { value: { code: 0, signal: null } } as never
  })
  on('clock.now', () => ({ value: Date.now() }))
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)

  await ui.press({ key: 'remote' })
  expect([...argv]).toEqual(['claude', 'remote-control'])
  expect((await ui.find({ type: 'Text', text: /Remote control เปิดไม่ได้/ }))?.text).toContain('not logged in')

  hold = new Promise(r => (release = r))
  const pressed = ui.press({ key: 'remote' })
  await new Promise(r => setTimeout(r, 30))
  expect((await ui.find({ type: 'Link' }))?.props.href).toBe('https://claude.ai/code/session_1?x=2')
  const stopped = ui.press({ key: 'remote' })
  release()
  await Promise.all([pressed, stopped])
  expect(await ui.find({ type: 'Link' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: /เปิดไม่ได้/ })).toBeUndefined()
  await ui.unmount()
})

test('Remote control: session ที่แอปเปิดไว้แล้ว สวิตช์ต้องขึ้นว่าเปิด กดปิดได้ และไม่เปิดซ้ำ', async ($, on) => {
  let state = 'on'
  let refuse = false
  let spawned = 0
  const calls: string[] = []
  on('mcp.call', (_, e) => {
    calls.push(e.tool)
    if (e.tool === 'set_remote_control') {
      if (refuse) return { value: { content: [{ type: 'text', text: 'locked' }], isError: true } } as never
      state = 'off'
    }
    return { value: { content: [{ type: 'text', text: JSON.stringify({ remoteControlState: state }) }], isError: false } } as never
  })
  on('process.spawn', async function* () {
    spawned++
    return { value: { code: 0, signal: null } } as never
  })
  on('clock.now', () => ({ value: Date.now() }))
  await started($, on, {})
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  const name = async () => nameOf(await ui.find({ type: 'Button', key: 'remote' }))

  expect(await name()).toBe('ปิด Remote control')

  refuse = true
  await ui.press({ key: 'remote' })
  expect(await name()).toBe('ปิด Remote control')
  expect((await ui.find({ type: 'Text', text: /ปิดไม่ได้/ }))?.text).toContain('locked')

  refuse = false
  await ui.press({ key: 'remote' })
  expect(await name()).toBe('เปิด Remote control')
  expect(calls).toContain('set_remote_control')

  // แอปเปิดทีหลังโดยแผงยังไม่รู้: กดเปิดต้องไม่แตก process ซ้อน
  state = 'connecting'
  await ui.press({ key: 'remote' })
  expect(await name()).toBe('ปิด Remote control')
  expect(spawned).toBe(0)
  await ui.unmount()
})

test('Remote control: ปุ่มบนแถบเป็น icon (ข้อความใน terminal) และไม่อยู่ในหน้าตั้งค่า', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  for (const surface of ['desktop', 'terminal'] as const) {
    const band = await $.ui.mount({ ...BAND, surface } as never)
    const button = await band.find({ type: 'Button', key: 'remote' })
    expect(nameOf(button)).toBe('เปิด Remote control')
    if (surface === 'terminal') expect(button?.text).toContain('Remote ปิดอยู่')
    else {
      expect(button?.text ?? '').not.toContain('Remote ปิดอยู่')
      expect(await band.find({ type: 'Svg', text: undefined, key: undefined, props: { alt: 'เปิด Remote control' } } as never)).toBeDefined()
    }
    await band.unmount()
  }

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'settings' })
  expect(await pane.find({ type: 'Button', key: 'remote' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: /Remote/ })).toBeUndefined()
  await pane.unmount()
})

test('เลื่อนแผง: ใช้ภาพเดิม ไม่วาดใหม่จนกว่าข้อมูลหรือความกว้างเปลี่ยน และปุ่มยังกดได้', async ($, on) => {
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.now() }))
  on('agent.spawn', (_, e) => ({ model: e.model ?? 'x', agentId: 'a1' }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.agent.spawn(spawnArgs('Explore', 'ค้นไฟล์แรก'))
  await ui.redraw()
  const at = (offset: number, bodyColumns = 48) => ui.redraw({ ...PANE.props, bodyColumns, scroll: { offset, bodyRows: 60 } })

  // รูปทุกรูปไม่ซ้ำกันทุกครั้งที่วาดจริง: รูปชุดเดิม = ไม่ได้วาดใหม่
  const drawing = async () => (await ui.findAll({ type: 'Svg' })).map(x => String(x.props.source)).join()

  const first = await drawing()
  expect(first).not.toBe('')
  for (const offset of [6, 18, 27, 0]) {
    await at(offset)
    expect(await drawing()).toBe(first)
  }

  await at(0, 60)
  expect(await drawing()).not.toBe(first)

  await ui.press({ key: 'master' })
  expect(nameOf(await ui.find({ type: 'Button', key: 'master' }))).toContain('เปิด sub-agents')
  // ค่าที่เคยถูกเขียนแล้วก็ต้องเทียบได้ว่าไม่เปลี่ยน
  await at(3, 60)
  const settled = await drawing()
  for (const offset of [9, 20]) {
    await at(offset, 60)
    expect(await drawing()).toBe(settled)
  }
  await ui.press({ key: 'settings' })
  expect(await ui.find({ type: 'Button', key: 'back' })).toBeDefined()
  await ui.unmount()
})

test('คำอธิบาย Agent และ Skill tool มีคำสั่งให้เริ่มใช้เองตอนเปิด', async ($, on) => {
  on('tool.describe', (_, e) => ({ description: e.description }))
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.now() }))
  const describe = async (tool = 'Agent') =>
    (await $.tool.describe({ tool, description: 'Launch a new agent.', provider: { plugin: 'engine', tier: 'core' } } as never)).description

  expect(await describe()).toContain('subagent-control:light')
  expect(await describe()).toContain('name the exact skill in the brief')
  expect(await describe('Skill')).toContain('Use skills on your own initiative')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'master' })
  expect(await describe()).toBe('Launch a new agent.')
  expect(await describe('Skill')).toBe('Launch a new agent.')
  await ui.unmount()
})

test('หน้าตั้งค่า: token ที่ใช้วันนี้แยกตามโมเดล รวมทุก session ไม่นับวันก่อน', async ($, on) => {
  const now = new Date(2026, 5, 3, 12, 0).getTime()
  const day = new Date(2026, 5, 3).getTime()
  on('clock.now', () => ({ value: now }))
  const run = { role: 'light', type: 'x', description: 'งาน', status: 'done', output: 0, cacheRead: 0, cacheWrite: 0, turns: 1, durationMs: 1 }
  const main = { output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 }
  await started($, on, {}, {
    'runs-2': [
      { ...run, agentId: 'a', sessionId: 's2', model: 'claude-haiku-5-5', input: 20_000, startedAt: day + 1000 },
      { ...run, agentId: 'b', sessionId: 's1', model: 'claude-haiku-5-5', input: 9_000_000, startedAt: day - 1000 },
    ],
    'model-usage-1': [
      { ...main, at: day, model: 'claude-opus-5-6', input: 60_000 },
      { ...main, at: day - 86_400_000, model: 'claude-opus-5-6', input: 7_000_000 },
    ],
  })
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'settings' })
    expect(await ui.find({ type: 'Text', text: 'รวม 80k tokens' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '60k' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '20k' })).toBeDefined()
    if (surface === 'desktop') {
      const bars = (await ui.findAll({ type: 'Svg' })).filter(x => /^(Opus|Haiku)/.test(String(x.props.alt)))
      expect(bars.map(b => /width="([\d.]+)%" height="6" rx="3" fill="url/.exec(String(b.props.source))?.[1])).toEqual(['75.0', '25.0'])
    }
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

const BAND = {
  plugin: 'subagent-control',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 10 },
  },
} as const

test('หน้าตั้งค่า: เปิดแล้วรวมยอดที่ session อื่นใช้หลัง session นี้เริ่ม และงานของ session นี้ไม่หาย', async ($, on) => {
  const now = new Date(2026, 5, 3, 12, 0).getTime()
  const day = new Date(2026, 5, 3).getTime()
  on('clock.now', () => ({ value: now }))
  const { store } = await started($, on, {})
  await $.agent.spawn(spawnArgs('general-purpose', 'งานของเรา'))
  const zero = { output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 }
  store.data['model-usage-1'] = [{ ...zero, at: day, model: 'claude-opus-5-6', input: 60_000 }]
  ;(store.data['runs-2'] as unknown[]).push({ ...zero, agentId: 'z', sessionId: 's2', role: 'light', type: 'x', description: 'งานอื่น', model: 'claude-haiku-5-5', status: 'done', startedAt: now, durationMs: 1, input: 20_000 })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'settings' })
  expect(await ui.find({ type: 'Text', text: 'รวม 80k tokens' })).toBeDefined()
  await ui.press({ key: 'back' })
  expect(await ui.find({ type: 'Text', text: 'กำลังทำ 1 task' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'งานอื่น' })).toBeUndefined()
  await ui.unmount()
})

test('ไม่มีงานที่กำลังทำ: เวลาถึงรีเซ็ตยังเดินทุกนาที', async ($, on) => {
  const start = 1_800_000_000_000
  const clock = mock.clock(on, { now: start })
  await started($, on, {}, {}, true)
  await $.session.measure({ rateLimits: [{ kind: 'five_hour', percentUsed: 95, resetsAt: new Date(start + 60_000).toISOString() }], context: { window: 0 } } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '95%' })).toBeDefined()
  await clock.advance(125_000)
  expect(await ui.find({ type: 'Text', text: '95%' })).toBeUndefined()
  await ui.unmount()
})

test('แถบเหนือช่องพิมพ์: บรรทัดเดียว บอกจำนวนงาน ไม่มีโควตาและ token', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  await started($, on, {})
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  const text = async (re: RegExp) => (await band.find({ type: 'Text', text: re }))?.text
  expect(await text(/task/)).toBe('ไม่มี task ที่กำลังทำ')
  await $.session.measure({ rateLimits: [{ kind: 'five_hour', percentUsed: 38 }], context: { window: 0 } } as never)
  await $.agent.spawn(spawnArgs('subagent-control:standard', 'alpha parser'))
  await $.agent.spawn(spawnArgs('subagent-control:standard', 'beta docs'))
  await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1, usage: { model: 'claude-opus-5-6', input_tokens: 990_000, output_tokens: 0 } } as never)
  expect(await text(/task/)).toBe('กำลังทำ 2 task')
  expect(await band.find({ type: 'Text', text: /Opus|990k|38%/ })).toBeUndefined()
  await $.command.run({ command: 'subagents', args: 'off' } as never)
  expect(await text(/sub-agents/)).toBe('sub-agents ปิดอยู่')
  await band.unmount()
})

test('ไม่มีงานที่กำลังทำ: ข้อความอยู่กลางพื้นที่ที่เหลือ หน้ายืดเต็มแผง; แบบ inline และหน้าตั้งค่าไม่ยืด', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  await started($, on, {})
  // กล่องแรกคือกล่องเลื่อนของ desktop กล่องถัดไปคือตัวหน้า
  const root = async (ui: { findAll: (q: never) => Promise<unknown> }) => ((await ui.findAll({ type: 'Box' } as never)) as { props: { minHeight?: number } }[])[1]!.props.minHeight
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await root(dock as never)).toBe(60)
  expect((await dock.find({ type: 'Box', key: 'idle' }))?.props).toMatchObject({ flexGrow: 1, alignItems: 'center', justifyContent: 'center' })
  await $.agent.spawn(spawnArgs('subagent-control:standard', 'alpha parser'))
  expect(await dock.find({ type: 'Box', key: 'idle' })).toBeUndefined()
  await dock.press({ key: 'settings' })
  expect(await root(dock as never)).toBeUndefined()
  await dock.press({ key: 'back' })
  await dock.unmount()
  const inline = await $.ui.mount({ ...PANE, props: { ...PANE.props, placement: 'inline' }, surface: 'desktop' } as never)
  expect(await root(inline as never)).toBeUndefined()
  await inline.unmount()
})

test('หน้าหลัก: token ที่ใช้ใน session นี้เป็นเส้นเดียวแบ่งตามโมเดล', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  await started($, on, {})
  const turn = (model: string, input_tokens: number, agentId?: string) =>
    $.turn.complete({ agentId, reason: 'answer', answer: 'ok', durationMs: 1, usage: { model, input_tokens, output_tokens: 0 } } as never)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    if (surface === 'terminal') {
      // ยังไม่มี token = ไม่มีเส้นเปล่า
      expect(await ui.find({ type: 'Text', text: /token ที่ใช้ใน session นี้/ })).toBeUndefined()
      await turn('claude-opus-5-6', 990_000)
      await $.agent.spawn(spawnArgs('subagent-control:standard', 'alpha parser'))
      await turn('claude-sonnet-5-6', 10_000, 'a1')
      const cells = (await ui.findAll({ type: 'Text', text: /^█+$/ })).map(t => t.text.length)
      expect(cells.reduce((a, b) => a + b, 0)).toBe(46)
      expect(cells.at(-1)).toBeGreaterThan(0)
    } else {
      expect((await ui.findAll({ type: 'Svg' })).some(x => x.props.alt === 'Opus 5.6 990k, Sonnet 5.6 10k')).toBe(true)
    }
    expect(await ui.find({ type: 'Text', text: 'รวม 1.0M tokens' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Sonnet 5\.6 10k/ })).toBeDefined()
    await ui.unmount()
  }
  // รุ่นเก่ากว่าในตระกูลเดียวกันต้องแยกออกจากรุ่นปัจจุบัน
  expect(modelColor('Opus 5.5')).not.toBe(modelColor('Opus 5.6'))
})

test('ยอด session นี้: resume แล้วไม่นับ sub-agent ของ session อื่น และ /clear แล้วเริ่มนับใหม่', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  // session ที่ resume มา เริ่มตั้งแต่ 1 ชม. ก่อน
  on('session.usage', () => ({ value: { startedAt: now - 3_600_000, rateLimits: [], context: { window: 0 } } }) as never)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as never)
  const run = { role: 'light', type: 'x', description: 'งาน', status: 'done', startedAt: now - 60_000, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1, durationMs: 1 }
  await started($, on, {}, {
    'runs-2': [
      { ...run, agentId: 'm', sessionId: 's1', model: 'claude-sonnet-5-5', input: 20_000 },
      { ...run, agentId: 'o', sessionId: 's2', model: 'claude-haiku-5-5', input: 9_000_000 },
    ],
  })
  await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1, usage: { model: 'claude-opus-5-5', input_tokens: 5000, output_tokens: 0 } } as never)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ type: 'Text', text: 'รวม 25k tokens' })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /Haiku/ })).toBeUndefined()

  await $.session.end({ reason: 'clear', sessionId: 's1', resume: {} } as never)
  expect(await pane.find({ type: 'Text', text: /Opus/ })).toBeUndefined()
  await pane.unmount()
})

test('แถบเหนือช่องพิมพ์: ค่าซ่อนจากปุ่ม ✕ รุ่นเก่าถูกทิ้ง แถบกลับมาแสดง', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  const { store } = await started($, on, { bandHidden: true } as never)
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' } as never)
  expect(await band.find({ type: 'Text', text: /task ที่กำลังทำ/ })).toBeDefined()
  await $.command.run({ command: 'subagents', args: 'band' } as never)
  expect(await band.find({ type: 'Text', text: /task ที่กำลังทำ/ })).toBeUndefined()
  expect((store.data['config-2'] as { hideBand?: boolean }).hideBand).toBe(true)
  await band.unmount()
})

test('แถบเหนือช่องพิมพ์: ไม่มีสวิตช์และปุ่มซ่อน, ซ่อน/แสดงได้จากแผง', async ($, on) => {
  // engine วาดแถบว่างเมื่อ mod ส่งต่อ
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.now() }))

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  const status = () => band.find({ type: 'Text', text: /task ที่กำลังทำ/ })
  expect(await status()).toBeDefined()
  // ปุ่ม Remote control กับปุ่มเปิดแผงตอนแผงปิดอยู่
  expect((await band.findAll({ type: 'Button' })).map(b => b.key)).toEqual(['remote', 'band:pane'])

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'settings' })
  await pane.press({ key: 'bandToggle' })
  expect(await status()).toBeUndefined()
  expect(nameOf(await pane.find({ type: 'Button', key: 'bandToggle' }))).toContain('แสดงแถบ')
  await pane.press({ key: 'bandToggle' })
  expect(await status()).toBeDefined()
  await pane.unmount()
  await band.unmount()
})

test('กันงานซ้ำ: งานเดียวกับตัวที่กำลังทำถูกบล็อก งานต่างเป้าหมายผ่าน', async ($, on) => {
  const live: { id: string; description: string; type: string; status: string; name?: string }[] = []
  let n = 0
  on('agent.spawn', (_, e) => {
    n++
    live.push({ id: `a${n}`, description: e.description, type: e.subagentType, status: 'running', name: `bg${n}` })
    return { model: e.model ?? 'x', agentId: `a${n}` }
  })
  on('agent.list', () => ({ value: live }) as never)
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.now() }))
  on('ui.toast', () => ({ value: undefined }) as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const review = (d: string, p: string) =>
    $.agent.spawn({ prompt: p, subagentType: 'subagent-control:careful', description: d } as never)

  expect((await review('รีวิว xray', 'Review src/xray/index.ts')).deny).toBeUndefined()
  expect((await review('รีวิว phr', 'Review src/phr/index.ts')).deny).toBeUndefined()

  // ซ้ำตรง ๆ และซ้ำแบบเปลี่ยนคำนิดหน่อยแต่ไฟล์เดิม
  const again = await review('รีวิว xray', 'Review src/xray/index.ts again')
  expect(again.deny).toContain('a1')
  const reword = await review('ตรวจซ้ำ xray', 'Check src/xray/index.ts')
  expect(reword.deny).toContain('a1')

  // งานเดิมแต่สั่งคนละระดับก็ยังซ้ำ
  const other = await $.agent.spawn({ prompt: 'Review src/xray/index.ts', subagentType: 'subagent-control:standard', description: 'รีวิว xray' } as never)
  expect(other.deny).toContain('a1')

  // ระดับเดียวกันแต่เป็นงานแก้ไฟล์ ไม่ใช่รีวิว: ทำได้
  const fix = await $.agent.spawn({
    prompt: 'Fix src/xray/index.ts',
    subagentType: 'subagent-control:careful',
    description: 'แก้ xray',
  } as never)
  expect(fix.deny).toBeUndefined()

  await ui.unmount()

  // กันงานซ้ำเปิดเสมอ ไม่มีสวิตช์ให้ปิด; งานต่างไฟล์ผ่านได้ตามปกติ
  const ui2 = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui2.press({ key: 'settings' })
  expect(await ui2.find({ type: 'Button', key: 'dedupeToggle' })).toBeUndefined()
  expect((await review('รีวิว zeta', 'Review src/zeta/index.ts')).deny).toBeUndefined()
  await ui2.unmount()
  expect(n).toBe(4)
})

test('กันงานซ้ำ: spawn พร้อมกัน, waiting, เพิ่งเสร็จ, Task 1/2 ที่อ้างแผนเดียวกัน', async ($, on) => {
  const live: { id: string; description: string; type: string; status: string }[] = []
  let n = 0
  on('agent.spawn', async (_, e) => {
    n++
    const id = `a${n}`
    await new Promise(r => setTimeout(r, 5)) // engine ใช้เวลาเริ่ม agent: call ที่มาพร้อมกันต้องเห็นกัน
    live.push({ id, description: e.description, type: e.subagentType, status: 'running' })
    return { model: e.model ?? 'x', agentId: id }
  })
  on('agent.list', () => ({ value: live }) as never)
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.now() }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('turn.complete', () => ({ text: 'ok' }) as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const sp = (type: string, d: string, p: string) =>
    $.agent.spawn({ prompt: p, subagentType: `subagent-control:${type}`, description: d } as never)

  // Agent call 4 ตัวในข้อความเดียวที่ตรวจ batch เดียวกัน: ผ่านแค่ตัวเดียว
  const four = await Promise.all([1, 2, 3, 4].map(() => sp('careful', 'ตรวจ batch แรก', 'Review src/a.ts src/b.ts')))
  expect(four.filter(r => r.deny === undefined).length).toBe(1)

  // ตัวที่ waiting ยังนับว่าทำงานอยู่
  live[0]!.status = 'waiting'
  expect((await sp('careful', 'ตรวจ batch แรก', 'Review src/a.ts src/b.ts')).deny).toContain('a1')

  // งานต่อเนื่องตามแผนเดียวกัน (Task 1 / Task 2 อ้าง plan.md ร่วม) ผ่านทั้งคู่
  expect((await sp('standard', 'Implement Task 1', 'Follow docs/plan.md, edit src/x.ts')).deny).toBeUndefined()
  expect((await sp('standard', 'Implement Task 2', 'Follow docs/plan.md, edit src/y.ts')).deny).toBeUndefined()

  // รีวิวเสร็จแล้ว (list ยังเก็บไว้เป็น completed): สั่งรีวิว batch เดิมซ้ำทันทีถูกบล็อก
  live[0]!.status = 'completed'
  await $.turn.complete({ agentId: 'a1', reason: 'answer', answer: 'ok', isAborted: false, turnId: 't1', durationMs: 10 } as never)
  const again = await sp('careful', 'ตรวจ batch แรก', 'Review src/a.ts src/b.ts')
  expect(again.deny).toContain('เพิ่งทำเสร็จ')
  await ui.unmount()
})

test('อัปเกรดจาก 0.2.x: งานระดับเดิมนับเป็น "ยาก", โมเดล 5.5 ที่เอาออกแล้วใช้ 5.6 แทน, ค่าที่เลิกใช้ไม่มีผลค้าง', async ($, on) => {
  const now = Date.now()
  on('agent.offer', () => ({ isOffered: true }) as never)
  on('clock.now', () => ({ value: now }))
  const run = { sessionId: 's1', type: 'subagent-control:hardest', model: 'claude-opus-5-5', background: false, startedAt: now, status: 'done', input: 1, output: 1, cacheRead: 0, cacheWrite: 0, turns: 1, durationMs: 10 }
  const { models, store } = await started(
    $,
    on,
    {
      saverAt: 1, // เคยตั้งให้สลับเป็น Haiku
      ringColors: { five: '#f59e0b' },
      roles: {
        hardest: { enabled: true, model: 'claude-fable-5-2', effort: 'max' },
        careful: { enabled: false, model: 'claude-opus-5-5', effort: 'xhigh' }, // เคยปิดไว้
        standard: { enabled: true, model: 'claude-sonnet-5-5', effort: 'low' },
      },
    } as never,
    { 'runs-2': [{ ...run, agentId: 'o1', role: 'hardest', description: 'งานเก่า' }, { ...run, agentId: 'o2', role: 'advisor', type: 'Plan', description: 'งานเก่ากว่า' }] },
  )
  await $.session.measure({ rateLimits: [{ kind: 'five_hour', percentUsed: 95 }], context: { window: 0 } } as never)
  const res = await $.agent.spawn(spawnArgs('subagent-control:careful', 'รีวิวโค้ด'))
  expect(res.deny).toBeUndefined()
  expect(models).toEqual(['claude-opus-5-6'])
  // ระดับเดิมที่ยังลงทะเบียนค้างใน session: ไม่เสนอให้ Claude
  const offered = async (id: string) => (await $.agent.offer({ agent: `subagent-control:${id}` } as never)).isOffered
  expect([await offered('hardest'), await offered('complex'), await offered('careful')]).toEqual([false, false, true])

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const done = (await ui.findAll({ type: 'Svg' })).filter(x => x.props.alt === 'เสร็จ').map(x => plain(x.props.source))
  expect(done).toEqual([claudeSvg('done', 'standard'), claudeSvg('done', 'careful')])
  await ui.press({ key: 'settings' })
  expect((await ui.find({ type: 'Select', key: 'model:careful' }))?.props.value).toBe('claude-opus-5-6')
  const standard = (await ui.find({ type: 'Select', key: 'model:standard' }))?.props as { value: string; options: { label: string }[] }
  expect(standard.value).toBe('claude-sonnet-5-6')
  expect(standard.options.map(o => o.label)).toEqual(['Opus 5.6', 'Sonnet 5.6', 'Haiku 5.5', 'Fable 5.2', 'เหมือน main'])
  expect((await ui.find({ type: 'Select', key: 'effort:careful' }))?.props.value).toBe('xhigh')
  expect(await ui.find({ key: 'model:hardest' })).toBeUndefined()
  await ui.select({ key: 'effort:careful', value: 'high' })
  // รุ่น 0.2.x ใน session อื่นอ่านไฟล์เดียวกัน: ค่าของรุ่นนั้นยังอยู่ครบ และไม่เห็นว่าระดับถูกปิด
  expect(store.data['config-2']).toMatchObject({ saverAt: 1, ringColors: { five: '#f59e0b' }, roles: { hardest: { model: 'claude-fable-5-2', effort: 'max' } } })
  expect((store.data['config-2'] as Config).roles.careful).toEqual({ enabled: true, model: 'claude-opus-5-6', effort: 'high' })
  await ui.unmount()
})

test('Tasks: tokens เดินสดระหว่าง turn, จบแล้วเท่ายอดของ turn.complete ไม่นับซ้ำ และท่า Claude เปลี่ยนตามสถานะ', async ($, on) => {
  let now = Date.now()
  let n = 0
  on('agent.spawn', (_, e) => ({ model: e.model ?? 'x', agentId: `a${++n}` }))
  const store = sharedStore(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: now }))
  on('turn.complete', () => ({ text: 'ok' }) as never)
  const usage = { model: 'claude-sonnet-5-5', input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 8000, cache_creation_input_tokens: 500 }
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage } as never
  })
  const step = async (agentId: string, index: number) => {
    for await (const _ of $.turn.step({ turnId: 't', index, model: 'x', messageCount: 1, agentId } as never)) void _
  }
  const complete = (agentId: string, reason: string, u?: object) =>
    $.turn.complete({ agentId, reason, answer: '', isAborted: reason === 'aborted', turnId: 't', durationMs: 75_000, usage: u } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const row = async (re: RegExp) => (await ui.find({ type: 'Text', text: re }))?.text
  const pose = async (alt: string) => (await ui.findAll({ type: 'Svg' })).find(x => x.props.alt === alt)

  await $.agent.spawn(spawnArgs('general-purpose', 'เขียนคู่มือ'))
  now += 131_000
  const before = store.writes
  await step('a1', 0)
  await step('a1', 1)
  expect(store.writes).toBe(before)
  expect(await row(/Sonnet 5\.5 ·/)).toBe('ทั่วไป · Sonnet 5.5 · 2:11')
  expect(await row(/^20k$/)).toBeDefined()
  expect(await row(/กำลังทำ 1 task/)).toBeDefined()
  expect(await row(/20k tokens/)).toBeDefined()
  expect(String((await pose('กำลังทำ'))?.props.source)).toContain('class="dance"')

  await complete('a1', 'answer', { ...usage, input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: 16000, cache_creation_input_tokens: 1000 })
  expect(await row(/Sonnet 5\.5 ·/)).toBe('เสร็จ · Sonnet 5.5 · 1:15')
  expect(await row(/^20k$/)).toBeDefined()
  expect(await row(/ไม่มี task ที่กำลังทำ/)).toBeDefined()
  expect(String((await pose('เสร็จ'))?.props.source)).not.toContain('class="dance"')

  // ถูกหยุดกลางทางและไม่มียอดรวม: ยอดที่นับสดไว้ต้องไม่หาย
  await $.agent.spawn(spawnArgs('general-purpose', 'แปลหน้าเว็บ'))
  await step('a2', 0)
  await complete('a2', 'aborted')
  expect(await row(/^10k$/)).toBeDefined()
  expect(await row(/30k tokens/)).toBeDefined()
  expect(await pose('ถูกหยุด')).toBeDefined()
  await ui.unmount()
})

test('Tasks: แสดงเฉพาะงานของ session นี้ แม้อีก session ทำงานพร้อมกัน', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  const run = { role: 'light', type: 'x', model: 'claude-haiku-5-5', background: false, startedAt: now, status: 'done', input: 1, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1, durationMs: 1 }
  const { store } = await started($, on, {}, {
    'runs-2': [
      { ...run, agentId: 'x1', sessionId: 's1', description: 'งานของเรา', startedAt: now - 3 * 86_400_000 },
      { ...run, agentId: 'x2', sessionId: 's2', description: 'งานอีก session' },
      { ...run, agentId: 'x3', description: 'งานก่อนอัปเดต' },
    ],
  })
  await $.agent.spawn(spawnArgs('general-purpose', 'เขียนคู่มือ'))
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // terminal วาดชื่อ task เป็นป้ายปุ่ม, desktop เป็นข้อความในปุ่ม
    const named = surface === 'terminal' ? 'Button' : 'Text'
    expect(await ui.find({ type: named, text: /งานของเรา/ })).toBeDefined()
    expect(await ui.find({ type: named, text: /เขียนคู่มือ/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /งานอีก session|งานก่อนอัปเดต/ })).toBeUndefined()
    expect(await ui.find({ type: 'Button', text: /งานอีก session|งานก่อนอัปเดต/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: 'กำลังทำ 1 task' })).toBeDefined()
    expect(await ui.find({ type: named, text: surface === 'terminal' ? '▾ task ที่จบแล้ว' : 'task ที่จบแล้ว' })).toBeDefined()
    await ui.unmount()
  }
  // ประวัติของ session อื่นยังอยู่ครบ
  expect((store.data['runs-2'] as Run[]).map(r => r.sessionId)).toEqual(['s1', 's2', undefined, 's1'])
})

test('กันงานซ้ำ: งานรีวิวไม่บล็อกงานที่ต้องแก้ไฟล์ด้วย ทั้งตอนกำลังทำและเพิ่งเสร็จ', () => {
  const now = 1_000_000
  const dup = (first: string, then: string, done: boolean) => {
    const a = { type: 'subagent-control:careful', description: first, key: taskKey(first, '') }
    const run = { ...a, agentId: 'a1', status: 'done', startedAt: now, endedAt: now } as Run
    const want = { type: 'subagent-control:standard', description: then, key: taskKey(then, '') }
    return findDuplicate(want, done ? [] : [{ ...a, id: 'a1', status: 'running' }], done ? [run] : [], now, 0)?.kind
  }
  const long = 'the billing invoice export flow in api'
  expect(dup('Review auth', 'Review and fix auth', false)).toBeUndefined()
  expect(dup('Find unused exports', 'Find and remove unused exports', false)).toBeUndefined()
  expect(dup('ตรวจหน้า login', 'ตรวจและแก้หน้า login', false)).toBeUndefined()
  expect(dup(`Review ${long}`, `Review and fix ${long}`, true)).toBeUndefined()
  // งานเดิมจริง ๆ ยังต้องถูกกัน
  expect(dup('Review auth', 'Check auth', false)).toBeUndefined()
  expect(dup('Review auth flow', 'Review the auth flow', false)).toBe('running')
  expect(dup(`Review ${long}`, `Review ${long} again`, true)).toBe('recent')
})

/** session ที่เริ่มแล้ว มีค่าตั้งตามที่ให้; คืนรายการ model ที่ spawn ได้จริง */
async function started($: Engine, on: On, config: Partial<Config>, data: Record<string, unknown> = {}, hasClock = false) {
  const models: (string | undefined)[] = []
  const store = sharedStore(on, { 'config-2': config, ...data })
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  on('agent.register', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.panes', () => ({ value: [{ id: 'subagent-control' }] }) as never)
  if (!hasClock) on('clock.every', () => ({ value: undefined }) as never)
  on('session.measure', () => ({ changed: [] }))
  on('turn.complete', () => ({ text: 'ok' }) as never)
  on('agent.spawn', async (_, e) => {
    const agentId = `a${models.push(e.model)}`
    await new Promise(r => setTimeout(r, 5))
    return { model: e.model ?? 'x', agentId }
  })
  await $.session.start({ cwd: '/tmp', source: 'startup' } as never)
  return { models, store }
}

test('ขีดจำกัดจำนวน: สั่งพร้อมกันไม่เกินที่ตั้ง และนับตัวที่ถูกเรียกให้ทำต่อ', async ($, on) => {
  let now = Date.now()
  on('clock.now', () => ({ value: now }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage: { model: 'claude-sonnet-5-5', input_tokens: 5000, output_tokens: 0 } } as never
  })
  await started($, on, { maxParallel: 2 })
  const spawn = (d: string) => $.agent.spawn(spawnArgs('general-purpose', d))
  const done = (agentId: string) =>
    $.turn.complete({ agentId, reason: 'answer', answer: 'ok', isAborted: false, turnId: 't', durationMs: 10_000 } as never)

  const four = await Promise.all(['alpha parser', 'beta docs', 'gamma css', 'delta sql'].map(spawn))
  expect(four.filter(r => r.deny === undefined).length).toBe(2)
  await done('a1')
  await done('a2')

  now += 600_000
  for await (const _ of $.turn.step({ turnId: 't2', index: 0, model: 'x', messageCount: 1, agentId: 'a1' } as never)) void _
  now += 5_000
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /กำลังทำ 1/ })).toBeDefined()
  // 10 วิของรอบแรก + 5 วิของรอบนี้ ไม่รวม 10 นาทีที่หยุดพัก
  expect(await ui.find({ type: 'Text', text: /· 0:15$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /^5k$/ })).toBeDefined()
  await ui.unmount()
  const two = await Promise.all(['epsilon api', 'zeta chart'].map(spawn))
  expect(two.filter(r => r.deny === undefined).length).toBe(1)
})

test('เลยเวลารีเซ็ต 5 ชั่วโมงแล้วไม่แสดงตัวเลขเก่า', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  await started($, on, {})
  await $.session.measure({
    rateLimits: [{ kind: 'five_hour', percentUsed: 95, resetsAt: new Date(now - 60_000).toISOString() }],
    context: { percent: 0, tokens: 0, window: 200000 },
  } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /95%/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'ยังไม่เริ่มรอบใหม่' })).toBeDefined()
  await ui.unmount()
})

test('หลาย session: เขียนแล้วไม่ทับประวัติ ยอด และค่าตั้งของ session อื่น', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  const { store } = await started($, on, {})
  store.data['config-2'] = { maxParallel: 3, roles: { light: { enabled: true, model: 'claude-sonnet-5-6', effort: 'low' } } }
  store.data['model-usage-1'] = [{ at: 1, model: 'other', input: 7, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 }]
  store.data['runs-2'] = [{ agentId: 'other', status: 'done' }]

  await $.agent.spawn(spawnArgs('general-purpose', 'alpha parser'))
  await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: 1, usage: { model: 'claude-opus-5-5', input_tokens: 10, output_tokens: 5 } } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'master' })
  await ui.unmount()

  expect((store.data['runs-2'] as Run[]).map(r => r.agentId)).toEqual(['other', 'a1'])
  expect((store.data['model-usage-1'] as { model: string }[]).map(d => d.model)).toEqual(['other', 'claude-opus-5-5'])
  const cfg = store.data['config-2'] as Config
  expect([cfg.enabled, cfg.maxParallel, cfg.roles.light.model]).toEqual([false, 3, 'claude-sonnet-5-6'])
})

test('หลาย session: อีก session เขียนแทรกระหว่างอ่านกับเขียน ต้องลองใหม่ ไม่ทับ', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  const { store } = await started($, on, {})
  store.onRead = () => {
    store.onRead = () => {}
    store.data['runs-2'] = [{ agentId: 'other', status: 'done' }]
    store.writes++
  }
  await $.agent.spawn(spawnArgs('general-purpose', 'alpha parser'))
  // รุ่นเก่าไม่มี version จึงกันจังหวะนี้ไม่ได้
  if (store.versioned) expect((store.data['runs-2'] as Run[]).map(r => r.agentId)).toEqual(['other', 'a1'])
})

/** ตัดเลขรอบวาดที่แผงใส่ท้ายรูปออก ให้เทียบกับรูปต้นฉบับได้ */
const plain = (source: unknown) => String(source).replace(/<!--\d+--><\/svg>$/, '</svg>')

test('งาน: ตัวละครตามระดับงาน (Explore = เบา, Plan = ยาก, type อื่น = ทั่วไป) และบอกระดับ · โมเดล · เวลา', async ($, on) => {
  on('clock.now', () => ({ value: 1_000_000 }))
  await started($, on, {})
  await $.agent.spawn(spawnArgs('subagent-control:careful', 'ออกแบบสถาปัตยกรรม'))
  await $.agent.spawn(spawnArgs('Explore', 'ค้นไฟล์ทั้งหมด'))
  await $.agent.spawn(spawnArgs('code-reviewer', 'สืบหาสาเหตุ'))

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    if (surface === 'desktop') {
      const poses = (await ui.findAll({ type: 'Svg' })).filter(x => x.props.alt === 'กำลังทำ').map(x => plain(x.props.source))
      // ใหม่สุดก่อน
      expect(poses).toEqual([claudeSvg('running', 'standard'), claudeSvg('running', 'light'), claudeSvg('running', 'careful')])
    }
    const texts = (await ui.findAll({ type: 'Text', text: /· 0:00$/ })).map(t => t.text.trim()).filter(t => !t.startsWith('·'))
    expect(texts.slice(1)).toEqual(['เบา · Haiku 5.5 · 0:00', 'ยาก · Opus 5.6 · 0:00'])
    expect(texts[0]).toContain('อื่น ๆ · ')
    await ui.unmount()
  }
})

test('โหมดแบ่งงาน: ประหยัด / ปกติ / เค้นสมอง เปลี่ยนคำอธิบาย Agent tool จากหน้าตั้งค่าและคำสั่ง', async ($, on) => {
  on('tool.describe', (_, e) => ({ description: e.description }))
  on('clock.now', () => ({ value: Date.now() }))
  const { store } = await started($, on, {})
  const describe = async () =>
    (await $.tool.describe({ tool: 'Agent', description: 'Launch a new agent.', provider: { plugin: 'engine', tier: 'core' } } as never)).description

  const normal = await describe()
  expect(normal).toContain('Delegation mode: normal')
  expect(normal).toContain('After two return rounds on one task, re-plan or ask the user.')
  // บรรทัดเดิมยังอยู่ทุกโหมด
  expect(normal).toContain('name the exact skill in the brief')

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'settings' })
  // แถบเลื่อนเป็นชิ้นเดียว ไม่ใช่ปุ่มต่อกันที่แอปถมพื้นเทาทีละท่อนตอนชี้เมาส์
  const slider = async () => (await ui.find({ type: 'Client', key: 'modeSlider' }))?.props.props as { value: number } | undefined
  expect((await slider())?.value).toBe(1)
  await ui.post({ mode: 0 }, { in: 'modeSlider' })
  expect((await slider())?.value).toBe(0)
  // ค่าที่ไม่มีจริงไม่เปลี่ยนอะไร
  await ui.post({ mode: 9 }, { in: 'modeSlider' })
  const economy = await describe()
  expect(economy).toContain('Delegation mode: economy')
  expect(economy).not.toContain('Delegation mode: normal')
  expect((store.data['config-2'] as Config).mode).toBe('economy')

  expect((await $.command.run({ command: 'subagents', args: 'mode max' } as never)).text).toContain('เค้นสมอง')
  const max = await describe()
  expect(max).toContain('Delegation mode: max')
  expect(max).toContain('independent careful-tier review')
  expect(max).toContain('name the exact skill in the brief')
  expect((await slider())?.value).toBe(2)
  // ทุกโหมดพูดถึงเฉพาะระดับที่มีจริง
  for (const text of [normal, economy, max]) expect(text).not.toMatch(/hardest|complex/)

  // ค่าที่ไม่รู้จักไม่เปลี่ยนโหมด
  expect((await $.command.run({ command: 'subagents', args: 'mode turbo' } as never)).text).toContain('เค้นสมอง')
  expect(await describe()).toBe(max)
  expect(new Set([normal, economy, max]).size).toBe(3)
  await ui.unmount()

  // terminal ไม่มีรูปในปุ่ม: ใช้ Select
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await term.select({ key: 'mode', value: 'normal' })
  expect(await describe()).toBe(normal)
  await term.unmount()
})

test('สีหลอดโควตา: เลือกสีเองได้ทุกสี ค่าแปลกใน store ไม่ถูกใส่ลงในรูป', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  const { store } = await started($, on, { quotaColors: { week: '"/><script>' } })
  await $.session.measure({
    rateLimits: [
      { kind: 'five_hour', percentUsed: 40 },
      { kind: 'seven_day', percentUsed: 60 },
    ],
    context: { percent: 20, tokens: 1, window: 200000 },
  } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const bar = async (label: string) => String((await ui.findAll({ type: 'Svg' })).find(x => String(x.props.alt).startsWith(label))?.props.source)
  expect(await bar('5 ชั่วโมง')).toContain('#7ED69A')
  expect(await bar('7 วัน')).toContain('#E2574F')
  expect(await bar('7 วัน')).not.toContain('<script')

  const saved = () => (store.data['config-2'] as Config).quotaColors
  await ui.press({ key: 'settings' })
  expect(await ui.find({ type: 'Input', key: 'hex' })).toBeUndefined()
  // สีสำเร็จรูป
  await ui.press({ key: 'color:five' })
  await ui.press({ key: 'preset:#F0A03C' })
  expect(saved()?.five).toBe('#F0A03C')
  // พิมพ์รหัสสีเอง
  await ui.input({ key: 'hex', text: 'zzz' })
  expect(saved()?.five).toBe('#F0A03C')
  expect(await ui.find({ type: 'Text', text: 'รหัสสีต้องเป็น' })).toBeDefined()
  await ui.input({ key: 'hex', text: '12ab9f' })
  expect(saved()?.five).toBe('#12AB9F')
  expect(await ui.find({ type: 'Text', text: 'รหัสสีต้องเป็น' })).toBeUndefined()
  // เลื่อนปรับสีเอง: มีผลกับหลอดที่เปิดอยู่เท่านั้น
  await ui.press({ key: 'color:week' })
  await ui.post({ color: '#010203' }, { in: 'colorSliders' })
  await ui.post({ color: '"/><script>' }, { in: 'colorSliders' })
  expect(saved()).toMatchObject({ five: '#12AB9F', week: '#010203' })
  // กดชื่อเดิมซ้ำ = ปิดช่องเลือกสี
  await ui.press({ key: 'color:week' })
  expect(await ui.find({ type: 'Input', key: 'hex' })).toBeUndefined()
  await ui.press({ key: 'back' })
  expect(await bar('5 ชั่วโมง')).toContain('#12AB9F')
  await ui.unmount()
})

test('แถบเลื่อน: คลิก ลาก ชี้ และลูกศร เลือกโหมดได้; ลากปรับสีได้', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  const { store } = await started($, on, {})
  const saved = () => store.data['config-2'] as Config
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'settings' })
  const at = { in: 'modeSlider' }
  const drawn = async () => JSON.stringify(await ui.drawn(at))
  await ui.resize({ columns: 40, rows: 2, ...at })
  const before = await drawn()
  // ชี้: เน้นจุดเดียว ยังไม่เปลี่ยนโหมด และหายเมื่อเมาส์ออก
  await ui.pointer({ type: 'move', x: 38, y: 0, ...at })
  expect((await drawn()).split('fill-opacity').length).toBe(2)
  await ui.pointer({ type: 'leave', x: 38, y: 0, ...at })
  expect(await drawn()).toBe(before)
  expect(saved()?.mode ?? 'normal').toBe('normal')
  // ลากจากกลางไปซ้าย: เปลี่ยนตอนปล่อย
  await ui.pointer({ type: 'down', x: 20, y: 0, button: 'left', ...at })
  await ui.pointer({ type: 'move', x: 1, y: 0, button: 'left', ...at })
  await ui.pointer({ type: 'up', x: 1, y: 0, button: 'left', ...at })
  await ui.advance(50)
  expect(saved().mode).toBe('economy')
  await ui.key({ key: 'right', ...at })
  await ui.advance(50)
  expect(saved().mode).toBe('normal')

  await ui.press({ key: 'color:five' })
  const c = { in: 'colorSliders' }
  await ui.resize({ columns: 51, rows: 3, ...c })
  await ui.pointer({ type: 'down', x: 30, y: 2, button: 'left', ...c })
  await ui.pointer({ type: 'up', x: 0, y: 2, button: 'left', ...c })
  await ui.advance(50)
  expect(saved().quotaColors?.five).toBe('#000000')
  await ui.unmount()
})

test('สี: แปลงไปกลับได้ค่าเดิม', () => {
  for (const c of ['#7ED69A', '#E2574F', '#000000', '#FFFFFF', '#808080', '#0000FF']) expect(hsvToHex(hexToHsv(c))).toBe(c)
  expect([toHex('abc'), toHex('#12345'), toHex(5), toHex('red')]).toEqual(['#AABBCC', undefined, undefined, undefined])
})

test('คืนค่าเริ่มต้น: โหมด ระดับงาน งานพร้อมกัน และสีหลอด แต่ไม่แตะสวิตช์และแถบ; เพิ่มเติมหุบได้', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  const { store } = await started($, on, {
    enabled: false,
    hideBand: true,
    mode: 'max',
    maxParallel: 2,
    quotaColors: { five: '#2FA673' },
    roles: { light: { enabled: true, model: 'claude-opus-5-6', effort: 'max' } } as never,
  })
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'settings' })
    await ui.press({ key: 'more' })
    expect(await ui.find({ type: 'Button', key: 'reset' })).toBeUndefined()
    await ui.press({ key: 'more' })
    await ui.press({ key: 'reset' })
    const cfg = store.data['config-2'] as Config
    expect([cfg.enabled, cfg.hideBand, cfg.mode, cfg.maxParallel, cfg.quotaColors]).toEqual([false, true, 'normal', 0, {}])
    expect(cfg.roles.light).toEqual({ enabled: true, model: 'claude-haiku-5-5', effort: 'low' })
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
})

test('แผงวาดใหม่: รูปทุกรูปไม่ซ้ำกับรอบก่อน แอปจึงไม่ย้ายรูปเก่ามาใช้ (scroll ไม่กระโดด)', async ($, on) => {
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: 1_000_000 }))
  on('agent.spawn', (_, e) => ({ model: e.model ?? 'x', agentId: 'a1' }))
  await $.agent.spawn(spawnArgs('subagent-control:careful', 'รีวิวโค้ด'))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const sources = async () => new Set((await ui.findAll({ type: 'Svg' })).map(x => String(x.props.source)))
  const overlap = (a: Set<string>, b: Set<string>) => [...a].filter(x => b.has(x))

  await ui.press({ key: 'settings' })
  const a = await sources()
  expect(a.size > 5).toBe(true)
  await ui.press({ key: 'bandToggle' })
  const b = await sources()
  expect(overlap(a, b)).toEqual([])
  await ui.press({ key: 'color:week' })
  expect(overlap(b, await sources())).toEqual([])

  await ui.press({ key: 'back' })
  const c = await sources()
  await ui.press({ key: 'master' })
  expect(overlap(c, await sources())).toEqual([])
  // เลื่อนแผงอย่างเดียว: ยังคืนภาพเดิม (รูปเดิม) ไม่วาดใหม่
  const d = await sources()
  await ui.redraw({ ...PANE.props, scroll: { offset: 12, bodyRows: 60 } })
  expect([...(await sources())]).toEqual([...d])
  await ui.unmount()
})

test('แผงบน desktop: กล่องนอกสุดเป็นแบบที่แอปไม่โฟกัสซ้ำตอนเลื่อน (กดในแผงแล้ว scroll ไม่กระตุก)', async ($, on) => {
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: 1_000_000 }))
  const root = async (surface: 'desktop' | 'terminal') => {
    const ui = await $.ui.mount({ ...PANE, surface })
    const boxes = await ui.findAll({ type: 'Box' })
    await ui.unmount()
    return boxes[0]?.props.overflowX
  }
  expect(await root('desktop')).toBe('scroll')
  expect(await root('terminal')).toBe(undefined)
})

test('Workflow (Ultracode): task มีชื่อตั้งแต่เริ่มจนจบ และไม่กินจำนวนพร้อมกันหรือกันงานซ้ำของ Agent tool', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  await started($, on, { maxParallel: 1 })
  const wf = (description: string, agentIndex: number, background = false) =>
    $.agent.spawn({ ...(spawnArgs('workflow-subagent', description) as object), background, workflow: { runId: 'wf_1', agentIndex } } as never)
  const done = (agentId: string) =>
    $.turn.complete({ agentId, reason: 'answer', answer: 'ok', durationMs: 1000, usage: { model: 'claude-opus-5-6', input_tokens: 10, output_tokens: 0 } } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const shows = async (text: string | RegExp) => (await ui.find({ type: 'Text', text })) !== undefined

  await wf('review:alpha parser', 1)
  await wf(`ตรวจไฟล์\n  ${'ยาว '.repeat(60)}`, 2)
  expect(await shows('review:alpha parser')).toBe(true)
  expect(await shows(/^ตรวจไฟล์ ยาว .*…$/)).toBe(true)
  expect(await shows(/^Workflow/)).toBe(true)
  // workflow ทำอยู่ 2 ตัว แต่ตั้งไว้ 1: Agent tool ยังสั่งได้
  expect((await $.agent.spawn(spawnArgs('Explore', 'ค้นไฟล์แรก'))).deny).toBeUndefined()

  for (const id of ['a1', 'a2', 'a3']) await done(id)
  expect(await shows('review:alpha parser')).toBe(true)
  // งานของ workflow ที่เพิ่งเสร็จไม่บล็อกงานชื่อเดียวกันจาก Agent tool
  expect((await $.agent.spawn(spawnArgs('general-purpose', 'review:alpha parser'))).deny).toBeUndefined()

  // รันนอกเครื่อง: engine ไม่บอกตอนจบ จึงไม่แสดงค้างว่ากำลังทำ
  await wf('remote:gamma', 3, true)
  expect(await shows('remote:gamma')).toBe(false)

  // agent ที่ engine ไม่ได้บอกตอนเริ่ม (เช่น workflow ลองใหม่เอง) ไม่ขึ้น ?
  await done('unseen')
  expect(await shows('ไม่ทราบชื่อ')).toBe(true)
  expect(await shows('?')).toBe(false)
  await ui.unmount()
})

test('ปุ่ม reload: ดึงโควตาทั้งบัญชีจากแอป และบอกเมื่อดึงไม่ได้', async ($, on) => {
  const now = Date.now()
  let isAppGone = false
  let asked = 0
  on('mcp.call', async (_, e) => {
    if (e.tool !== 'get_usage') return { value: { content: [{ type: 'text', text: '{}' }], isError: false } } as never
    asked++
    if (isAppGone) throw new Error('no app')
    await new Promise(r => setTimeout(r, 20))
    const plan = {
      status: 'ok',
      windows: [
        { label: '5-hour limit', percentUsed: 47, resetsAt: new Date(now + 3_600_000).toISOString() },
        { label: 'Weekly · all models', percentUsed: 81 },
        { label: 'Weekly · Opus', percentUsed: 99 },
      ],
    }
    return { value: { content: [{ type: 'text', text: JSON.stringify({ plan }) }], isError: false } } as never
  })
  on('session.usage', () => ({ value: { startedAt: now, rateLimits: [{ kind: 'five_hour', percentUsed: 12 }], context: { window: 200_000, tokens: 50_000, percent: 25 } } }) as never)
  on('clock.now', () => ({ value: now }))
  on('clock.sleep', () => ({ value: undefined }) as never)
  await started($, on, {})
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const has = async (text: RegExp) => (await ui.find({ type: 'Text', text })) !== undefined
  const label = async () => nameOf(await ui.find({ type: 'Button', key: 'reload' }))
  expect(await has(/^12%$/)).toBe(true)

  // กดซ้ำระหว่างโหลด: ไม่ถามแอปซ้ำ
  await Promise.all([ui.press({ key: 'reload' }), ui.press({ key: 'reload' })])
  expect(await label()).toBe('โหลดตัวเลขใหม่')
  expect(await has(/^47%$/)).toBe(true)
  expect(await has(/^81%$/)).toBe(true)
  expect(await has(/^25%$/)).toBe(true)
  expect(await has(/^99%$/)).toBe(false)
  expect(await has(/ดึงโควตาสดจากแอปไม่ได้/)).toBe(false)
  expect(asked).toBe(1)

  isAppGone = true
  await ui.press({ key: 'reload' })
  expect(await label()).toBe('โหลดตัวเลขใหม่')
  expect(await has(/^12%$/)).toBe(true)
  expect(await has(/ดึงโควตาสดจากแอปไม่ได้/)).toBe(true)
  await ui.unmount()
})

test('ดูการทำงานของ task: กดแถวแล้วเห็นคำสั่ง ข้อความ และเครื่องมือ ใหม่อยู่บน แล้วกดกลับได้', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  const asked: { agentId?: string; last?: number }[] = []
  const use = (id: string, tool: string, input: Record<string, unknown>, outcome: object = {}) => ({ tool_use_id: id, tool, input, ...outcome })
  on('session.messages', (_, e) => {
    asked.push(e as never)
    return {
      value: [
        { role: 'user', text: '<system-reminder>\nกฎลับของระบบ\n</system-reminder>\nอ่านไฟล์ parser', toolUses: [] },
        {
          role: 'assistant',
          text: 'กำลังไล่ดูโค้ด',
          toolUses: [
            use('t1', 'Read', { file_path: '/repo/app/src/parser.ts' }, { text: 'ok' }),
            use('t2', 'Grep', { pattern: 'parseLine' }, { text: 'boom', isError: true }),
            use('t3', 'Bash', { command: 'npm test' }),
          ],
        },
        { role: 'user', text: '<system-reminder>\nกฎลับอีกข้อ\n</system-reminder>', toolUses: [] },
      ],
    } as never
  })
  await started($, on, {})
  await $.agent.spawn(spawnArgs('general-purpose', 'alpha parser'))

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const has = async (text: string | RegExp, type = 'Text') => (await ui.find({ type, text })) !== undefined
    const all = async (text: RegExp) => (await ui.findAll({ type: 'Text', text })).map(x => x.text)
    // terminal ไม่มี Markdown
    const body = surface === 'desktop' ? 'Markdown' : 'Text'
    expect(await ui.find({ type: 'Button', key: 'back' })).toBeUndefined()

    await ui.press({ key: 'run:a1' })
    expect(asked.at(-1)).toMatchObject({ agentId: 'a1', last: 60 })
    expect(await has('alpha parser')).toBe(true)
    expect(await has('อ่านไฟล์ parser', body)).toBe(true)
    expect(await ui.find({ text: /กฎลับ|system-reminder/ })).toBeUndefined()
    expect(await has('src/parser.ts')).toBe(true)
    expect(await has('parseLine')).toBe(true)
    expect(await has('npm test')).toBe(true)
    expect(await has('ผิดพลาด')).toBe(true)
    expect(await has('กำลังทำ')).toBe(true)
    expect(await has('กำลังทำขั้นที่ 3')).toBe(true)
    // มีเลขขั้น เรียงจากบนลงล่างตามที่ทำจริง ตัวที่กำลังทำอยู่ล่างสุดและเป็นตัวหนา
    expect(await all(/^[123]$/)).toEqual(['1', '2', '3'])
    const tools = await ui.findAll({ type: 'Text', text: /^(อ่านไฟล์|ค้นหาในไฟล์|รันคำสั่ง)$/ })
    expect(tools.map(x => x.text)).toEqual(['อ่านไฟล์', 'ค้นหาในไฟล์', 'รันคำสั่ง'])
    expect(tools.map(x => Boolean(x.props.bold))).toEqual([false, false, true])
    // หน้าดู task ไม่มีรายการและปุ่มของหน้าหลัก
    expect(await ui.find({ type: 'Button', key: 'run:a1' })).toBeUndefined()
    expect(await ui.find({ type: 'Button', key: 'master' })).toBeUndefined()

    await ui.press({ key: 'back' })
    expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
    expect(await ui.find({ type: 'Button', key: 'run:a1' })).toBeDefined()
    expect(await has('src/parser.ts')).toBe(false)
    await ui.unmount()
  }
})

test('ดูการทำงานของ task จาก Workflow: อ่านบทสนทนาไม่ได้ ใช้ขั้นตอนที่จดไว้แทน', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  let denied = 0
  on('session.messages', () => {
    denied++
    return { value: { deny: 'workflow run' } } as never
  })
  on('turn.step', async function* (_, e) {
    const first = e.index === 0
    return {
      turnId: e.turnId,
      index: e.index,
      answer: first ? 'เริ่มตรวจไฟล์' : 'ตรวจเสร็จแล้ว',
      toolUses: first ? [{ name: 'Read', input: { file_path: '/repo/src/alpha.ts' } }] : [{ name: 'mcp__srv__lookup', input: { query: 'beta' } }],
      stopReason: 'tool_use',
      usage: null,
    } as never
  })
  await started($, on, {})
  await $.agent.spawn({
    ...(spawnArgs('workflow-subagent', 'review:alpha') as object),
    prompt: '<system-reminder>กฎลับ</system-reminder>ตรวจ alpha ให้ละเอียด',
    workflow: { runId: 'wf_1', agentIndex: 1 },
  } as never)
  const step = async (index: number) => {
    for await (const _ of $.turn.step({ turnId: 't', index, model: 'x', messageCount: 1, agentId: 'a1' } as never)) void _
  }
  await step(0)
  await step(1)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const has = async (text: string | RegExp, type = 'Text') => (await ui.find({ type, text })) !== undefined
  await ui.press({ key: 'run:a1' })
  expect(denied > 0).toBe(true)
  expect(await has('ตรวจ alpha ให้ละเอียด', 'Markdown')).toBe(true)
  expect(await ui.find({ text: /กฎลับ/ })).toBeUndefined()
  expect(await has('src/alpha.ts')).toBe(true)
  // ขั้นล่าสุดยังรันอยู่ ขั้นก่อนหน้าจบแล้ว; ชื่อ mcp เหลือแค่ชื่อ tool
  expect(await has('อ่านไฟล์')).toBe(true)
  expect(await has(/^lookup$/)).toBe(true)
  expect(await has('กำลังทำขั้นที่ 2')).toBe(true)
  expect(await has('คำตอบ')).toBe(false)

  // จบแล้วหน้าที่เปิดอยู่อัปเดตเอง
  await $.turn.complete({ agentId: 'a1', reason: 'answer', answer: 'ok', durationMs: 1000 } as never)
  expect(await has(/^lookup$/)).toBe(true)
  expect(await has(/กำลังทำ/)).toBe(false)
  expect(await has('ทำไป 2 ขั้น')).toBe(true)
  await ui.unmount()
})

test('task ที่จบแล้ว: หุบ/กาง และ clear ซ่อนจากรายการโดยยอดไม่เปลี่ยน แล้วกลับมาเมื่อทำต่อจนจบอีกรอบ', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage: null } as never
  })
  const other = { agentId: 'z1', sessionId: 's2', role: 'light', type: 'x', description: 'งานอีก session', model: 'claude-haiku-5-5', background: false, startedAt: now, status: 'done', input: 7, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1, durationMs: 1 }
  const { store } = await started($, on, {}, { 'runs-2': [other] })
  const done = (agentId: string) =>
    $.turn.complete({ agentId, reason: 'answer', answer: 'ok', durationMs: 1000, usage: { model: 'claude-sonnet-5-6', input_tokens: 10_000, output_tokens: 0 } } as never)
  const stored = (id: string) => (store.data['runs-2'] as Run[]).find(r => r.agentId === id)
  await $.agent.spawn(spawnArgs('general-purpose', 'alpha parser'))
  await $.agent.spawn(spawnArgs('general-purpose', 'beta docs'))
  await done('a1')

  // กางไว้ตั้งแต่แรก หุบได้ทั้งสอง surface
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const has = async (text: string | RegExp) => (await ui.find({ text })) !== undefined
    const row = () => ui.find({ type: 'Button', key: 'run:a1' })
    expect(await row()).toBeDefined()
    expect(await has('task ที่จบแล้ว (1)')).toBe(false)
    await ui.press({ key: 'ended' })
    expect(await row()).toBeUndefined()
    expect(await has('task ที่จบแล้ว (1)')).toBe(true)
    expect(await ui.find({ type: 'Button', key: 'run:a2' })).toBeDefined()
    await ui.press({ key: 'ended' })
    expect(await row()).toBeDefined()
    expect(await has('task ที่จบแล้ว (1)')).toBe(false)
    await ui.unmount()
  }

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const total = async () => (await ui.find({ type: 'Text', text: /^รวม .* tokens$/ }))?.text
  expect(await total()).toBe('รวม 10k tokens')
  const before = stored('a1')
  await ui.press({ key: 'clear' })
  expect(await ui.find({ type: 'Button', key: 'run:a1' })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'clear' })).toBeUndefined()
  expect(await ui.find({ text: /task ที่จบแล้ว/ })).toBeUndefined()
  expect(await ui.find({ type: 'Button', key: 'run:a2' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'กำลังทำ 1 task' })).toBeDefined()
  expect(await total()).toBe('รวม 10k tokens')
  // store: ซ่อนเฉพาะตัวที่จบของ session นี้ ยอดของมันและของ session อื่นอยู่ครบ
  expect(stored('a1')).toEqual({ ...before!, cleared: true })
  expect(stored('a2')?.cleared).toBeUndefined()
  expect(stored('z1')).toEqual(other as never)
  await ui.unmount()

  const again = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await again.find({ type: 'Button', key: 'run:a1' })).toBeUndefined()
  expect(await again.find({ type: 'Button', key: 'run:a2' })).toBeDefined()
  await again.unmount()

  // ถูกเรียกให้ทำต่อ: กลับมาในรายการกำลังทำ และจบแล้วอยู่ในรายการที่จบ
  const back = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for await (const _ of $.turn.step({ turnId: 't2', index: 0, model: 'x', messageCount: 1, agentId: 'a1' } as never)) void _
  expect(await back.find({ type: 'Text', text: 'กำลังทำ 2 task' })).toBeDefined()
  await done('a1')
  expect(await back.find({ type: 'Button', key: 'run:a1' })).toBeDefined()
  expect(await back.find({ type: 'Text', text: 'task ที่จบแล้ว' })).toBeDefined()
  expect(stored('a1')?.cleared).toBeUndefined()

  // clear แล้วโหลด mod ใหม่: ยังซ่อนอยู่เพราะจดไว้ใน store
  await back.press({ key: 'clear' })
  await $.session.start({ cwd: '/tmp', source: 'startup' } as never)
  await back.redraw()
  expect(await back.find({ type: 'Button', key: 'run:a1' })).toBeUndefined()
  expect(stored('a1')?.cleared).toBe(true)
  await back.unmount()
})

test('ดูการทำงานของ task: task จบระหว่างที่กำลังอ่าน หน้าไม่ค้างข้อมูลเก่า', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  let isDone = false
  on('session.messages', async (_, e) => {
    const rows = isDone
      ? [{ role: 'assistant', text: `คำตอบของ ${e.agentId}`, toolUses: [] }]
      : [{ role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Bash', input: { command: 'npm test' } }] }]
    await new Promise(r => setTimeout(r, 40))
    return { value: rows } as never
  })
  await started($, on, {})
  await $.agent.spawn(spawnArgs('general-purpose', 'alpha parser'))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const finish = async () => {
    await new Promise(r => setTimeout(r, 15))
    isDone = true
    await $.turn.complete({ agentId: 'a1', reason: 'answer', answer: 'ok', durationMs: 1000 } as never)
  }
  await Promise.all([ui.press({ key: 'run:a1' }), finish()])
  expect(await ui.find({ type: 'Markdown', text: 'คำตอบของ a1' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /กำลังทำ|กำลังรอ/ })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'กำลังโหลด' })).toBeUndefined()
  await ui.unmount()
})

test('ดูการทำงานของ task: ขั้นเยอะแสดงช่วงล่าสุดก่อน เลขขั้นไม่เริ่มใหม่ และเปิด Background tasks ของแอปได้', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  on('session.messages', () => ({
    value: Array.from({ length: 60 }, (_, i) => ({
      role: 'assistant',
      text: '',
      toolUses: i < 50 ? [] : [{ tool_use_id: `t${i}`, tool: 'Read', input: { file_path: `/r/f${i}.ts` }, text: 'ok' }],
    })),
  }) as never)
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: Array.from({ length: 30 }, () => ({ name: 'Read', input: {} })), stopReason: 'tool_use', usage: null } as never
  })
  const calls: unknown[] = []
  on('mcp.call', (_, e) => {
    if (e.tool === 'show_pane') calls.push([e.server, e.args])
    return { value: { content: [{ type: 'text', text: '{}' }], isError: false } } as never
  })
  await started($, on, {})
  await $.agent.spawn(spawnArgs('general-purpose', 'alpha parser'))
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'x', messageCount: 1, agentId: 'a1' } as never)) void _
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'run:a1' })
  const numbers = async () => (await ui.findAll({ type: 'Text', text: /^\d+$/ })).map(x => Number(x.text)).filter(n => n > 20)
  // อ่านได้ 10 ขั้นหลังจากทั้งหมด 30 แสดง 6 ขั้นล่าสุด
  expect(await numbers()).toEqual([25, 26, 27, 28, 29, 30])
  expect(await ui.find({ type: 'Text', text: 'ทำแล้ว 30 ขั้น' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'กำลังรอโมเดลตอบ' })).toBeDefined()
  await ui.press({ key: 'allSteps' })
  expect((await numbers())[0]).toBe(21)
  expect(await ui.find({ type: 'Text', text: /ขั้นที่ 1–20 เก่าเกินกว่าจะแสดง/ })).toBeDefined()
  await ui.press({ key: 'appTasks' })
  expect(calls).toEqual([['ccd_view', { pane: 'tasks' }]])
  await ui.unmount()
})
