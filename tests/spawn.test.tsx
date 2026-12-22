import { expect, mock, test as rawTest } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { findDuplicate, taskKey } from '../hooks/dedupe'
import { claudeSvg, inkFor } from '../hooks/svg'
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
    if (surface === 'terminal') expect((await ui.find({ type: 'Text', text: /ใช้งานอยู่/ }))?.text).toContain('● ใช้งานอยู่')
    expect(nameOf(await ui.find({ type: 'Button', key: 'master' }))).toContain('ปิด sub-agents')

    await ui.press({ key: 'master' })
    if (surface === 'terminal') expect((await ui.find({ type: 'Text', text: /ปิดอยู่/ }))?.text).toContain('○ ปิดอยู่')
    expect(nameOf(await ui.find({ type: 'Button', key: 'master' }))).toContain('เปิด sub-agents')

    const res = await $.agent.spawn(spawnArgs('Explore', 'ค้นไฟล์'))
    expect(res.deny).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /ถูกบล็อก/ })).toBeUndefined()
    expect(spawned).toBe(0)

    await ui.press({ key: 'master' })
    await ui.unmount()
  }
})

test('ระดับกำหนด model: Plan→ละเอียด, general-purpose→ทั่วไป, Explore→เบา ไม่ดูประเภทงาน', async ($, on) => {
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
  await $.agent.spawn(spawnArgs('subagent-control:hardest', 'ออกแบบหน้า checkout'))
  expect(models).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'])
  expect((await ui.find({ type: 'Text', text: /ออกแบบ API/ }))?.text).toContain('ออกแบบ API')

  // ปุ่ม icon: กดกาง เลือก แล้วหุบเอง
  await ui.press({ key: 'settings' })
  if (await ui.find({ type: 'Button', key: 'model:standard' })) {
    expect(await ui.find({ type: 'Button', key: 'pick:model:claude-opus-5-5' })).toBeUndefined()
    await ui.press({ key: 'model:standard' })
    await ui.press({ key: 'pick:model:claude-opus-5-5' })
    expect(await ui.find({ type: 'Button', key: 'pick:model:claude-opus-5-5' })).toBeUndefined()
  } else {
    // Claude Code รุ่นที่ไม่รับ Svg ในปุ่ม
    await ui.select({ key: 'model:standard', value: 'claude-opus-5-5' })
  }
  await $.agent.spawn(spawnArgs('general-purpose', 'translate the landing page'))
  expect(models[4]).toBe('claude-opus-5-5')
  await ui.press({ key: 'back' })
  expect(await ui.find({ type: 'Button', key: 'master' })).toBeDefined()
  await ui.unmount()

  // terminal ไม่มี Svg: ยังใช้ Select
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

test('วงแหวน: ลำดับ 7 วัน / 5 ชม. / context และไม่มีข้อมูลไม่แสดงเป็น 0%', async ($, on) => {
  on('session.measure', () => ({ changed: [] }))
  on('clock.now', () => ({ value: Date.now() }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const rings = async () => (await ui.findAll({ type: 'Svg' })).find(x => String(x.props.alt).startsWith('7 วัน'))
  expect((await rings())?.props.alt).toBe('7 วัน –, 5 ชั่วโมง –, Context –')
  await $.session.measure({
    rateLimits: [
      { kind: 'five_hour', percentUsed: 42.4 },
      { kind: 'seven_day', percentUsed: 100 },
    ],
    context: { percent: 0, tokens: 0, window: 200000 },
  } as never)
  const svg = await rings()
  expect(svg?.props.alt).toBe('7 วัน 100%, 5 ชั่วโมง 42%, Context 0%')
  expect(String(svg?.props.source)).toContain('>42%</text>')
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
  expect((await ui.find({ type: 'Text', text: /เปิดไม่ได้/ }))?.text).toContain('not logged in')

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

test('Remote control: อยู่บนแถบเป็นปุ่ม icon (ปิด = มีขีดทับ) และไม่อยู่ในหน้าตั้งค่าแล้ว', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  const band = await $.ui.mount({ ...BAND, surface: 'desktop' } as never)
  const icon = await band.find({ type: 'Svg', alt: 'เปิด Remote control' } as never)
  expect(String(icon?.props.source)).toContain('M4 4l16 16')
  await band.unmount()

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'settings' })
  expect(await pane.find({ type: 'Button', key: 'remote' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: /Remote control/ })).toBeUndefined()
  await pane.unmount()
})

test('เลื่อนแผง: ใช้ภาพเดิม ไม่วาดใหม่จนกว่าข้อมูลหรือความกว้างเปลี่ยน และปุ่มยังกดได้', async ($, on) => {
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  let draws = 0 // แผงอ่านนาฬิกาหนึ่งครั้งทุกครั้งที่วาดจริง
  on('clock.now', () => {
    draws++
    return { value: Date.now() }
  })
  on('agent.spawn', (_, e) => ({ model: e.model ?? 'x', agentId: 'a1' }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await $.agent.spawn(spawnArgs('Explore', 'ค้นไฟล์แรก'))
  await ui.redraw()
  const at = (offset: number, bodyColumns = 48) => ui.redraw({ ...PANE.props, bodyColumns, scroll: { offset, bodyRows: 60 } })

  const first = draws
  for (const offset of [6, 18, 27, 0]) await at(offset)
  expect(draws).toBe(first)

  await at(0, 60)
  expect(draws).toBe(first + 1)

  await ui.press({ key: 'master' })
  expect(nameOf(await ui.find({ type: 'Button', key: 'master' }))).toContain('เปิด sub-agents')
  // ค่าที่เคยถูกเขียนแล้วก็ต้องเทียบได้ว่าไม่เปลี่ยน
  await at(3, 60)
  const settled = draws
  for (const offset of [9, 20]) await at(offset, 60)
  expect(draws).toBe(settled)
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

test('หน้าตั้งค่าแยก token ตาม model (thread หลัก + sub-agents)', async ($, on) => {
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.now() }))
  on('turn.complete', () => ({ text: 'ok' }) as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'settings' })
  await ui.select({ key: 'range', value: 'all' })

  const turn = (model: string, input: number, output: number) =>
    $.turn.complete({
      reason: 'answer',
      answer: 'ok',
      durationMs: 10,
      usage: { model, input_tokens: input, output_tokens: output },
    } as never)
  await turn('claude-opus-5-5', 1000, 500)
  await turn('claude-opus-5-5', 500, 0)
  await turn('claude-haiku-5-5', 200, 100)

  const opus = await ui.find({ type: 'Text', text: /main 2k/ })
  expect(opus?.text).toContain('main 2k')
  expect(await ui.find({ type: 'Text', text: /Opus 5\.5/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Haiku 5\.5/ })).toBeDefined()
  await ui.unmount()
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

test('แถบเหนือช่องพิมพ์: เส้นเดียวแบ่งตาม model นับเฉพาะ session นี้', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  on('session.usage', () => ({ value: { startedAt: now - 1000, rateLimits: [], context: { window: 0 } } }) as never)
  const old = { agentId: 'old', role: 'light', type: 'x', description: 'งานเก่า', model: 'claude-haiku-5-5', status: 'done', startedAt: now - 60_000, input: 9_000_000, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1, durationMs: 1 }
  await started($, on, {}, { 'runs-2': [old] })
  const turn = (model: string, input_tokens: number, agentId?: string) =>
    $.turn.complete({ agentId, reason: 'answer', answer: 'ok', durationMs: 1, usage: { model, input_tokens, output_tokens: 0 } } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface } as never)
    if (surface === 'terminal') {
      // ยังไม่มี token = ไม่มีเส้นเปล่า
      expect(await ui.find({ type: 'Text', text: /session นี้/ })).toBeUndefined()
      await turn('claude-opus-5-5', 990_000)
      await $.agent.spawn(spawnArgs('subagent-control:standard', 'alpha parser'))
      await turn('claude-sonnet-5-5', 10_000, 'a1')
      const cells = (await ui.findAll({ type: 'Text', text: /^█+$/ })).map(t => t.text.length)
      expect(cells.reduce((a, b) => a + b, 0)).toBe(80)
      expect(cells.at(-1)).toBeGreaterThan(0)
    } else {
      expect((await ui.findAll({ type: 'Svg' })).some(s => String(s.props.alt).includes('Opus 5.5 990k, Sonnet 5.5 10k'))).toBe(true)
    }
    expect((await ui.find({ type: 'Text', text: /session นี้/ }))?.text).toContain('1.0M')
    expect(await ui.find({ type: 'Text', text: /Opus 5\.5 990k/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Sonnet 5\.5 10k/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Haiku/ })).toBeUndefined()
    await ui.unmount()
  }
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
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' } as never)
  expect((await band.find({ type: 'Text', text: /session นี้/ }))?.text).toContain('25k')
  expect(await band.find({ type: 'Text', text: /Haiku/ })).toBeUndefined()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'settings' })
  await pane.select({ key: 'range', value: 'session' })
  expect(await pane.find({ type: 'Text', text: /9\.0M/ })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: /20k/ })).toBeDefined()
  await pane.select({ key: 'range', value: 'all' })
  expect(await pane.find({ type: 'Text', text: /9\.0M/ })).toBeDefined()
  await pane.unmount()

  await $.session.end({ reason: 'clear', sessionId: 's1', resume: {} } as never)
  expect(await band.find({ type: 'Text', text: /Opus/ })).toBeUndefined()
  await band.unmount()
})

test('แถบเหนือช่องพิมพ์: ค่าซ่อนจากปุ่ม ✕ รุ่นเก่าถูกทิ้ง แถบกลับมาแสดง', async ($, on) => {
  on('clock.now', () => ({ value: Date.now() }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  const { store } = await started($, on, { bandHidden: true } as never)
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' } as never)
  expect(await band.find({ type: 'Text', text: /ใช้งานอยู่/ })).toBeDefined()
  await $.command.run({ command: 'subagents', args: 'band' } as never)
  expect(await band.find({ type: 'Text', text: /ใช้งานอยู่/ })).toBeUndefined()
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
  const status = () => band.find({ type: 'Text', text: /ใช้งานอยู่/ })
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
  const other = await $.agent.spawn({ prompt: 'Review src/xray/index.ts', subagentType: 'subagent-control:complex', description: 'รีวิว xray' } as never)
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

test('ประวัติเก่าที่เป็น role เดิมยังแสดงชื่อได้ และค่าที่ตั้งไว้เดิมไม่ทำให้แผงพัง', async ($, on) => {
  const now = Date.now()
  const old = { agentId: 'o1', role: 'advisor', type: 'Plan', description: 'งานเก่า', model: 'claude-opus-5-5', background: false, startedAt: now, status: 'done', input: 1, output: 1, cacheRead: 0, cacheWrite: 0, turns: 1, durationMs: 10 }
  const stored: Record<string, unknown> = { 'runs-2': [old], 'config-2': { enabled: true, saverAt: 80, roles: { advisor: { enabled: false, model: 'inherit', effort: 'low' } } } }
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  mock.store(on, stored)
  on('agent.register', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.panes', () => ({ value: [{ id: 'subagent-control' }] }) as never)
  on('clock.now', () => ({ value: now }))
  on('clock.every', () => ({ value: undefined }) as never)
  await $.session.start({ cwd: '/tmp', source: 'startup' } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'settings' })
  expect(await ui.find({ type: 'Text', text: /วางแผน \/ รีวิว/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'en:light' })).toBeDefined()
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
  expect(await row(/tokens$/)).toBe('Sonnet 5.5 · 2 นาที 11 วิ · 20k tokens')
  expect(await row(/กำลังทำ 1/)).toContain('session นี้ 1')
  expect(String((await pose('กำลังทำ'))?.props.source)).toContain('class="dance"')

  await complete('a1', 'answer', { ...usage, input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: 16000, cache_creation_input_tokens: 1000 })
  expect(await row(/tokens$/)).toBe('Sonnet 5.5 · 1 นาที 15 วิ · 20k tokens')
  expect(String((await pose('เสร็จ'))?.props.source)).not.toContain('class="dance"')

  // ถูกหยุดกลางทางและไม่มียอดรวม: ยอดที่นับสดไว้ต้องไม่หาย
  await $.agent.spawn(spawnArgs('general-purpose', 'แปลหน้าเว็บ'))
  await step('a2', 0)
  await complete('a2', 'aborted')
  expect(await row(/10k tokens$/)).toBeDefined()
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
    expect(await ui.find({ type: 'Text', text: /งานของเรา/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /เขียนคู่มือ/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /งานอีก session|งานก่อนอัปเดต/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /session นี้ 2/ })).toBeDefined()
    await ui.unmount()
  }
  // ประวัติของ session อื่นยังอยู่ครบ
  expect((store.data['runs-2'] as Run[]).map(r => r.sessionId)).toEqual(['s1', 's2', undefined, 's1'])
})

test('ปิดระดับงานจาก checkbox: ซ่อนตัวเลือก และ spawn ระดับนั้นถูกปฏิเสธ', async ($, on) => {
  on('agent.spawn', (_, e) => ({ model: e.model ?? 'x', agentId: 'a1' }))
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: Date.now() }))
  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'settings' })
    expect(await ui.find({ key: 'model:light' })).toBeDefined()
    await ui.press({ key: 'en:light' })
    expect(await ui.find({ key: 'model:light' })).toBeUndefined()
    expect((await $.agent.spawn(spawnArgs('subagent-control:light', 'ค้นไฟล์'))).deny).toBeDefined()
    await ui.press({ key: 'en:light' })
    await ui.press({ key: 'back' })
    await ui.unmount()
  }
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
async function started($: Engine, on: On, config: Partial<Config>, data: Record<string, unknown> = {}) {
  const models: (string | undefined)[] = []
  const store = sharedStore(on, { 'config-2': config, ...data })
  on('session.start', (_, e) => ({ cwd: e.cwd }) as never)
  on('agent.register', () => ({ value: undefined }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.panes', () => ({ value: [{ id: 'subagent-control' }] }) as never)
  on('clock.every', () => ({ value: undefined }) as never)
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
  expect(await ui.find({ type: 'Text', text: /· 15 วิ · 5k tokens/ })).toBeDefined()
  await ui.unmount()
  const two = await Promise.all(['epsilon api', 'zeta chart'].map(spawn))
  expect(two.filter(r => r.deny === undefined).length).toBe(1)
})

test('โหมดประหยัด: เลยเวลารีเซ็ต 5 ชม. แล้วไม่ใช้ตัวเลขเก่า', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  const { models } = await started($, on, { saverAt: 80 })
  const measure = (resetsAt: number) =>
    $.session.measure({
      rateLimits: [{ kind: 'five_hour', percentUsed: 95, resetsAt: new Date(resetsAt).toISOString() }],
      context: { percent: 0, tokens: 0, window: 200000 },
    } as never)
  await measure(now + 60_000)
  await $.agent.spawn(spawnArgs('Plan', 'alpha parser'))
  await measure(now - 60_000)
  await $.agent.spawn(spawnArgs('Plan', 'beta docs'))
  expect(models).toEqual(['claude-haiku-5-5', 'claude-opus-5-5'])
})

test('หลาย session: เขียนแล้วไม่ทับประวัติ ยอด และค่าตั้งของ session อื่น', async ($, on) => {
  const now = Date.now()
  on('clock.now', () => ({ value: now }))
  const { store } = await started($, on, {})
  store.data['config-2'] = { saverAt: 80, roles: { light: { enabled: false, model: 'claude-haiku-5-5', effort: 'low' } } }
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
  expect([cfg.enabled, cfg.saverAt, cfg.roles.light.enabled]).toEqual([false, 80, false])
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

test('Tasks: Claude โตตามระดับที่ spawn, type อื่นเป็นระดับทั่วไป และแสดง model · effort', async ($, on) => {
  let n = 0
  on('agent.spawn', (_, e) => ({ model: e.model ?? 'x', agentId: `a${++n}` }))
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: 1_000_000 }))
  on('turn.step', async function* (_, e) {
    const usage = { model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage } as never
  })
  await $.agent.spawn(spawnArgs('subagent-control:hardest', 'ออกแบบสถาปัตยกรรม'))
  await $.agent.spawn(spawnArgs('Explore', 'ค้นไฟล์ทั้งหมด'))
  await $.agent.spawn(spawnArgs('subagent-control:complex', 'สืบหาสาเหตุ'))

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const poses = (await ui.findAll({ type: 'Svg' })).filter(x => x.props.alt === 'กำลังทำ').map(x => plain(x.props.source))
  // ใหม่สุดก่อน: complex, Explore (= standard), hardest
  expect(poses).toEqual([claudeSvg('running', 'complex'), claudeSvg('running', 'standard'), claudeSvg('running', 'hardest')])
  await ui.unmount()

  for (const surface of ['desktop', 'terminal'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    const texts = (await pane.findAll({ type: 'Text', text: /tokens$/ })).map(t => t.text)
    // ยังไม่มี turn.step: ใช้ effort ที่ตั้งไว้ของระดับ, Explore ไม่รู้ effort จึงไม่แสดง
    expect(texts).toEqual(['Opus 5.5 · xhigh · 0 วิ · 0 tokens', 'Haiku 5.5 · 0 วิ · 0 tokens', 'Opus 5.5 · max · 0 วิ · 0 tokens'])
    await pane.unmount()
  }

  // engine รายงาน effort จริงของ request: ใช้ค่านั้นแทน
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'x', effort: 'high', messageCount: 1, agentId: 'a3' } as never)) void _
  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await term.find({ type: 'Text', text: /สืบหาสาเหตุ/ }))?.text).toBe('สืบหาสาเหตุ')
  expect((await term.findAll({ type: 'Text', text: /tokens$/ }))[0]?.text).toBe('Opus 5.5 · high · 0 วิ · 1k tokens')
  await term.unmount()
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
  await ui.select({ key: 'mode', value: 'economy' })
  const economy = await describe()
  expect(economy).toContain('Delegation mode: economy')
  expect(economy).toContain('Never use hardest unless the user asks for it.')
  expect(economy).not.toContain('Delegation mode: normal')
  expect((store.data['config-2'] as Config).mode).toBe('economy')

  expect((await $.command.run({ command: 'subagents', args: 'mode max' } as never)).text).toContain('เค้นสมอง')
  const max = await describe()
  expect(max).toContain('Delegation mode: max')
  expect(max).toContain('independent careful-tier review')
  expect(max).toContain('name the exact skill in the brief')
  expect((await ui.find({ type: 'Select', key: 'mode' }))?.props.value).toBe('max')

  // ค่าที่ไม่รู้จักไม่เปลี่ยนโหมด
  expect((await $.command.run({ command: 'subagents', args: 'mode turbo' } as never)).text).toContain('เค้นสมอง')
  expect(await describe()).toBe(max)
  expect(new Set([normal, economy, max]).size).toBe(3)
  await ui.unmount()
})

test('สีวงแหวน: เลือกสีแล้ววงเปลี่ยน ตัวเลขอ่านออกบนสีนั้น และคืนค่าเริ่มต้นได้', async ($, on) => {
  expect(inkFor('#e5344b')).toBe('#ffffff')
  expect(inkFor('#38bdf8')).toBe('#0f172a')
  expect(inkFor('#4ade80')).toBe('#0f172a')
  // สีใน store ที่ไม่ใช่ #rrggbb ไม่ถูกใส่ลงใน svg
  on('clock.now', () => ({ value: Date.now() }))
  const { store } = await started($, on, { ringColors: { week: '"/><script>' } })
  await $.session.measure({
    rateLimits: [
      { kind: 'five_hour', percentUsed: 40 },
      { kind: 'seven_day', percentUsed: 60 },
    ],
    context: { percent: 20, tokens: 1, window: 200000 },
  } as never)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const rings = async () => String((await ui.findAll({ type: 'Svg' })).find(x => String(x.props.alt).startsWith('7 วัน'))?.props.source)
  const before = await rings()
  expect(before).toContain('stroke="#e5344b"')
  expect(before).not.toContain('<script')

  await ui.press({ key: 'settings' })
  await ui.press({ key: 'ring:five:#f59e0b' })
  await ui.press({ key: 'ring:week:#6366f1' })
  await ui.press({ key: 'back' })
  const after = await rings()
  expect(after).not.toBe(before)
  expect(after).toContain('stroke="#f59e0b"')
  expect(after).not.toContain('stroke="#38bdf8"')
  expect(after).toContain('stroke="#6366f1"')
  // อำพันสว่าง = ตัวเลขสีเข้ม, คราม = ตัวเลขขาว
  expect(after).toContain('fill="#ffffff">60%<')
  expect(after).toContain('fill="#0f172a">40%<')
  expect((store.data['config-2'] as Config).ringColors).toEqual({ week: '#6366f1', five: '#f59e0b' })

  await ui.press({ key: 'settings' })
  expect(nameOf(await ui.find({ type: 'Button', key: 'ring:five:#f59e0b' }))).toContain('ใช้อยู่')
  await ui.press({ key: 'ring:five:reset' })
  await ui.press({ key: 'back' })
  expect(await rings()).toContain('stroke="#38bdf8"')
  expect((store.data['config-2'] as Config).ringColors).toEqual({ week: '#6366f1' })
  await ui.unmount()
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
  expect(a.size > 10).toBe(true)
  await ui.press({ key: 'bandToggle' })
  const b = await sources()
  expect(overlap(a, b)).toEqual([])
  await ui.press({ key: 'ring:week:#ec4899' })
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

test('ตัวเลือก model/effort ลอยทับหน้า: กาง สลับ หุบ แล้วความสูงแผงไม่เปลี่ยน (scroll ไม่กระตุก)', async ($, on) => {
  mock.store(on)
  on('agent.register', () => ({ value: undefined }) as never)
  on('clock.now', () => ({ value: 1_000_000 }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'settings' })
  if (!(await ui.find({ type: 'Button', key: 'model:standard' }))) return ui.unmount() // รุ่นที่ไม่รับ Svg ในปุ่มใช้ Select
  for (const key of ['model:hardest', 'effort:light']) {
    await ui.press({ key })
    // ที่ยึดสูง 0 ในแถว + กล่องลอย: ไม่กินที่ในหน้า
    expect((await ui.find({ type: 'Box', key: `options:${key.split(':')[1]}` }))?.props.height).toBe(0)
    const float = await ui.find({ type: 'Box', key: `float:${key.split(':')[1]}` })
    expect(float?.props.position).toBe('absolute')
    expect(float?.props.backgroundColor).toBeDefined()
  }
  expect(await ui.find({ type: 'Box', key: 'options:hardest' })).toBeUndefined()
  await ui.unmount()
})
