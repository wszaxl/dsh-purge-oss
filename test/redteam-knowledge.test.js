import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { createRequire } from 'node:module'
import { saveKnowledgeEnabled } from '../lib/redteam/settings.js'
import { writeDrillGrant } from '../lib/drill-grant.js'

let HAS_SQLITE_RUNTIME = false
try {
  createRequire(import.meta.url)('node:sqlite')
  HAS_SQLITE_RUNTIME = true
} catch { /* Node 18 and SQLite-less runtimes skip the runtime lane cleanly. */ }
const POC_OPS = ['pocSearch', 'pocList', 'pocGet', 'pocSave', 'pocUpdate', 'pocDelete', 'pocUse', 'pocStats']
const POC_TOOLS = ['redteam_poc_search', 'redteam_poc_get', 'redteam_poc_add', 'redteam_poc_list', 'redteam_poc_update', 'redteam_poc_use']
const KB_DISABLED = { ok: false, error: '开源版已下架知识库', disabled: true }
const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')

function withTemp(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-purge-knowledge-'))
  try { return fn(root) } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
  }
}

async function withTempAsync(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-purge-knowledge-'))
  try { return await fn(root) } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
  }
}

function fakeStore(root) {
  const calls = []
  const row = { id: 7, code: 'controlled-lab', title: 'Controlled lab POC', verified: 1, verified_note: 'isolated lab' }
  const call = (name, args) => { calls.push({ name, args }); return row }
  return {
    root,
    calls,
    listEngagements: () => [],
    activeEngagementId: () => 'lab',
    searchPocs: (filter) => { calls.push({ name: 'searchPocs', args: [filter] }); return [row] },
    getPoc: (key) => call('getPoc', [key]),
    savePoc: (poc) => { calls.push({ name: 'savePoc', args: [poc] }); return { created: true, path: 'pocs/lab/poc.py', poc: row } },
    updatePoc: (key, patch) => call('updatePoc', [key, patch]),
    deletePoc: (key) => ({ ok: true, id: row.id, code: row.code, deleted: true }),
    markPocUsed: (key, usedOn) => { call('markPocUsed', [key, usedOn]); return { ok: true, id: row.id, code: row.code, hit_count: 1 } },
    pocStats: () => {
      calls.push({ name: 'pocStats', args: [] })
      return { total: 1, verified: 1, reused: 0, byKind: [], bySource: [], byCategory: [], byEngagement: [], dbPath: path.join(root, 'knowledge.sqlite') }
    },
    templateStats: () => { calls.push({ name: 'templateStats', args: [] }); return { dir: null, total: 0, cve: 0 } },
    searchTemplates: (...args) => { calls.push({ name: 'searchTemplates', args }); return { dir: null, total: 0, items: [] } },
    attackFileTree: () => [{ target: '127.0.0.1', files: [] }],
    addAttackFile: () => ({ id: 1, name: 'lab.txt' }),
  }
}

function responseCapture() {
  return {
    status: 0,
    body: '',
    writeHead(status) { this.status = status },
    end(body = '') { this.body = body },
    json() { return JSON.parse(this.body) },
  }
}

function post(body, headers = {}) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body))])
  stream.method = 'POST'
  stream.socket = { remoteAddress: '127.0.0.1' }
  stream.headers = { host: 'localhost:3080', 'content-type': 'application/json', ...headers }
  return stream
}

function defineToolForHost() {
  const hostRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-purge-tools-host-'))
  const moduleDir = path.join(hostRoot, 'node_modules', '@deepseek-ai', 'dsh-tools')
  fs.mkdirSync(moduleDir, { recursive: true })
  fs.writeFileSync(path.join(hostRoot, 'package.json'), JSON.stringify({ name: 'dsh-purge-tools-test-host', private: true }))
  fs.writeFileSync(path.join(moduleDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-tools', type: 'module', exports: './index.js' }))
  fs.writeFileSync(path.join(moduleDir, 'index.js'), 'export function defineTool(spec) { return spec }\n')
  return hostRoot
}

test('knowledge browser source gates tabs, routing, fallback, toggle, and bootstrap', () => {
  const client = fs.readFileSync(path.join(repoRoot, 'lib/redteam/client.js'), 'utf8')
  const embedded = fs.readFileSync(path.join(repoRoot, 'client.js'), 'utf8')
  const ui = fs.readFileSync(path.join(repoRoot, 'lib/redteam/ui.js'), 'utf8')
  const core = fs.readFileSync(path.join(repoRoot, 'lib/redteam/store-core.js'), 'utf8')
  assert.match(client, /if \(knowledgeEnabled\) tabs\.push\(\['knowledge', '知识库'\]\)/)
  assert.match(client, /st\.tab === 'knowledge' && knowledgeEnabled\) body = h\(KnowledgeTab/)
  assert.match(client, /st\.tab === 'knowledge' \|\| st\.tab === 'skills'\) body = h\(EnvTab/)
  assert.match(client, /op: 'setKnowledgeEnabled'/)
  assert.match(client, /props\.onKnowledgeEnabledChange\(r\.enabled === true\)/)
  assert.match(client, /props\.onKnowledgeEnabledChange/)
  const envStart = client.indexOf('function EnvTab(')
  const envEnd = client.indexOf('/* ---------------------------------------------------------- 得分目标 */', envStart)
  const envBody = client.slice(envStart, envEnd)
  assert.doesNotMatch(envBody, /setKnowledgeEnabledState/, 'EnvTab must not reference the Panel-owned setter')
  assert.match(client, /受控本地实验/)
  assert.ok(/knowledgeEnabled:\s*knowledgeEnabledOf\(store\.root\)/.test(core), 'bootstrap policy missing')
  assert.ok(ui.includes("'knowledgeStatus'"), 'knowledgeStatus operation missing')
  assert.ok(ui.includes("'setKnowledgeEnabled'"), 'setKnowledgeEnabled operation missing')
  assert.match(ui, /ctx\.redteam\.root/)
  assert.match(ui, /controlled local lab/i)
  assert.ok(embedded.includes("if (knowledgeEnabled) tabs.push(['knowledge', '知识库'])"), 'embedded client was not rebuilt')
})

test('all six POC tool registrations retain per-call policy gates; attack-file tools do not', () => {
  const tools = fs.readFileSync(path.join(repoRoot, 'lib/redteam/tools.js'), 'utf8')
  for (const name of POC_TOOLS) {
    const start = tools.indexOf(`name: '${name}'`)
    assert.ok(start >= 0, name)
    const executeAt = tools.indexOf('async execute(', start)
    const body = tools.slice(executeAt, tools.indexOf('\n  })))', executeAt))
    assert.match(body, /if \(!knowledgeEnabledNow\(ctx\)\) return KB_DISABLED/, name)
  }
  assert.match(tools, /templateOffset:\s*\{\s*type:\s*'number'/, 'templateOffset must be declared in the tool schema')
  for (const name of ['redteam_attack_file_add', 'redteam_attack_file_list']) {
    const start = tools.indexOf(`name: '${name}'`)
    const executeAt = tools.indexOf('async execute(', start)
    const body = tools.slice(executeAt, tools.indexOf('\n  })))', executeAt))
    assert.doesNotMatch(body, /KB_DISABLED|knowledgeEnabledNow/, name)
  }
})

test('SQLite-backed knowledge dispatch, tools, and HTTP policy work per call', { skip: !HAS_SQLITE_RUNTIME }, async (t) => {
  await withTempAsync(async (root) => {
    const { dispatch } = await import('../lib/redteam/store-core.js')
    const store = fakeStore(root)
    for (const op of POC_OPS) {
      const result = dispatch(store, { op, id: 7, title: 'lab', q: 'lab' })
      assert.deepEqual(result, KB_DISABLED, op)
      assert.equal(JSON.stringify(result).includes(root), false, 'disabled response leaked root')
    }
    assert.equal(store.calls.length, 0, 'disabled dispatch reached the store')
    const bootstrap = dispatch(store, { op: 'bootstrap' })
    assert.equal(bootstrap.knowledgeEnabled, false)
    assert.equal(Object.hasOwn(bootstrap, 'root'), false)
    assert.equal(JSON.stringify(bootstrap).includes(root), false)

    saveKnowledgeEnabled(root, true)
    assert.equal(dispatch(store, { op: 'bootstrap' }).knowledgeEnabled, true)
    const search = dispatch(store, { op: 'pocSearch', q: 'lab', templateLimit: 3 })
    assert.equal(search.ok, true)
    assert.equal(search.items[0].code, 'controlled-lab')
    assert.ok(store.calls.some((c) => c.name === 'searchPocs' && c.args[0].q === 'lab'))
    assert.ok(store.calls.some((c) => c.name === 'searchTemplates'))

    const expectations = [
      ['pocList', 'searchPocs'], ['pocGet', 'getPoc'], ['pocSave', 'savePoc'],
      ['pocUpdate', 'updatePoc'], ['pocUse', 'markPocUsed'], ['pocStats', 'pocStats'],
    ]
    for (const [op, method] of expectations) {
      const before = store.calls.filter((c) => c.name === method).length
      const result = dispatch(store, { op, id: 7, code: 'controlled-lab', poc: { title: 'lab' }, patch: { verified: true }, used_on: 'lab' })
      assert.equal(result.ok, true, op)
      assert.ok(store.calls.filter((c) => c.name === method).length > before, `${op} did not call ${method}`)
    }
    const deleted = dispatch(store, { op: 'pocDelete', id: 7 })
    assert.equal(deleted.deleted, true)

    saveKnowledgeEnabled(root, false)
    const before = store.calls.length
    assert.deepEqual(dispatch(store, { op: 'pocStats' }), KB_DISABLED)
    assert.equal(store.calls.length, before, 'disable did not take effect immediately')

    const hostRoot = defineToolForHost()
    const previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = hostRoot
    try {
      const { apply } = await import('../lib/redteam/tools.js')
      const registered = []
      const disposers = []
      const toolStore = fakeStore(root)
      const ctx = {
        redteam: toolStore,
        tools: { register: (tool) => registered.push(tool) },
        effect: (fn) => { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
        on: () => () => {},
        logger: { warn() {} },
      }
      apply(ctx)
      const tools = new Map(registered.map((tool) => [tool.name, tool]))
      for (const name of POC_TOOLS) assert.ok(tools.has(name), `missing registration ${name}`)
      const args = {
        id: 7, code: 'controlled-lab', title: 'lab', q: 'lab', verified: true,
        verified_note: 'isolated lab', patch: { verified: true }, used_on: 'lab',
      }
      for (const name of POC_TOOLS) {
        assert.deepEqual(JSON.parse(await tools.get(name).execute(args)), KB_DISABLED, name)
      }
      assert.equal(toolStore.calls.length, 0, 'disabled tool reached the store')
      assert.equal(JSON.parse(await tools.get('redteam_attack_file_list').execute({ engagement: 'lab' })).ok, true)

      saveKnowledgeEnabled(root, true)
      for (const name of POC_TOOLS) {
        const result = JSON.parse(await tools.get(name).execute(args))
        assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`)
      }
      for (const method of ['searchPocs', 'getPoc', 'savePoc', 'updatePoc', 'markPocUsed']) {
        assert.ok(toolStore.calls.some((c) => c.name === method), `${method} was not reached`)
      }
      saveKnowledgeEnabled(root, false)
      const callsBeforeDisable = toolStore.calls.length
      for (const name of POC_TOOLS) {
        assert.deepEqual(JSON.parse(await tools.get(name).execute(args)), KB_DISABLED, name)
      }
      assert.equal(toolStore.calls.length, callsBeforeDisable, 'registered tools cached enabled policy')
      for (const dispose of disposers) dispose()
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      fs.rmSync(hostRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
    }

    fs.rmSync(path.join(root, 'settings.json'), { force: true })
    writeDrillGrant(root)
    const previousUiHome = process.env.DSH_HOME
    process.env.DSH_HOME = root
    t.after(() => {
      if (previousUiHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousUiHome
    })
    const { apply: applyUi } = await import('../lib/redteam/ui.js')
    let route
    const disposers = []
    const ctx = {
      redteam: store,
      webServer: { register: (spec) => { route = spec } },
      effect: (fn) => { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose) },
      on: () => () => {},
    }
    applyUi(ctx)
    const request = async (body, headers = {}) => {
      const response = responseCapture()
      await route.handler(post(body, headers), response)
      return response.json()
    }
    const initial = await request({ op: 'knowledgeStatus' })
    assert.equal(initial.ok, true)
    const publicBootstrap = await request({ op: 'bootstrap' })
    assert.equal(Object.hasOwn(publicBootstrap, 'root'), false)
    assert.equal(JSON.stringify(publicBootstrap).includes(root), false)
    assert.equal(initial.enabled, false)
    assert.equal(initial.source, 'default')
    assert.equal(initial.default, false)
    assert.match(initial.warning, /controlled local lab/i)
    assert.equal(JSON.stringify(initial).includes(root), false)
    const rebound = await request({ op: 'setKnowledgeEnabled', enabled: true }, {
      host: 'attacker.example', origin: 'http://attacker.example', 'sec-fetch-site': 'same-origin',
    })
    assert.equal(rebound.ok, false)
    assert.match(rebound.error, /cross-origin|loopback|local/i)
    assert.equal((await request({ op: 'knowledgeStatus' })).enabled, false)
    const crossSite = await request({ op: 'setKnowledgeEnabled', enabled: true }, { 'sec-fetch-site': 'cross-site' })
    assert.equal(crossSite.ok, false)
    assert.equal((await request({ op: 'knowledgeStatus' })).enabled, false)
    const reboundData = await request({ op: 'pocStats' }, {
      host: 'attacker.example', origin: 'http://attacker.example', 'sec-fetch-site': 'same-origin',
    })
    assert.equal(reboundData.ok, false)
    assert.match(reboundData.error, /cross-origin|loopback|local/i)
    const otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-purge-other-root-'))
    try { saveKnowledgeEnabled(otherRoot, true) } finally { fs.rmSync(otherRoot, { recursive: true, force: true }) }
    assert.equal((await request({ op: 'knowledgeStatus' })).enabled, false, 'status did not use ctx.redteam.root')

    const enabled = await request({ op: 'setKnowledgeEnabled', enabled: true })
    assert.equal(enabled.enabled, true)
    assert.equal(enabled.source, 'settings')
    const paddedRebound = await request({ op: ' pocStats ' }, {
      host: 'attacker.example', origin: 'http://attacker.example', 'sec-fetch-site': 'same-origin',
    })
    assert.equal(paddedRebound.ok, false)
    assert.match(paddedRebound.error, /cross-origin|loopback|local/i)
    assert.equal(dispatch(store, { op: 'pocStats' }).ok, true)
    const disabled = await request({ op: 'setKnowledgeEnabled', enabled: false })
    assert.equal(disabled.enabled, false)
    assert.equal(disabled.source, 'settings')
    assert.deepEqual(dispatch(store, { op: 'pocStats' }), KB_DISABLED)
    for (const dispose of disposers) dispose()
  })
})

test('real SQLite store honors knowledge policy, missing rows, template paging, and path-free HTTP data', { skip: !HAS_SQLITE_RUNTIME }, async () => {
  await withTempAsync(async (root) => {
    const { RedteamStore, dispatch } = await import('../lib/redteam/store-core.js')
    const store = new RedteamStore(root)
    try {
      saveKnowledgeEnabled(root, true)
      const missing = dispatch(store, { op: 'pocGet', id: 999 })
      assert.equal(missing.ok, false)
      assert.match(missing.error, /not found|没有/i)

      const saved = store.savePoc({
        title: 'Lab RCE', kind: 'poc', category: 'rce', content: 'print("lab")',
        verified: true, verified_note: 'isolated lab',
      })
      const detail = dispatch(store, { op: 'pocGet', code: saved.poc.code })
      assert.equal(detail.ok, true)
      assert.equal(detail.content, 'print("lab")')
      assert.equal(JSON.stringify(detail).includes(root), false, 'poc detail leaked an absolute path')

      const templates = path.join(root, 'toolkit', 'nuclei-templates')
      fs.mkdirSync(templates, { recursive: true })
      for (const name of ['lab-one.yaml', 'lab-two.yaml', 'lab-three.yaml']) {
        fs.writeFileSync(path.join(templates, name), 'id: lab\ninfo:\n  name: lab template\n  severity: high\n  tags: rce,lab\n')
      }
      fs.writeFileSync(path.join(templates, 'lab-sqli.yaml'), 'id: lab-sqli\ninfo:\n  name: lab sqli template\n  severity: high\n  tags: sqli,lab\n')
      fs.writeFileSync(path.join(templates, 'lab-upload.yaml'), 'id: lab-upload\ninfo:\n  name: lab upload template\n  severity: high\n  tags: file-upload,lab\n')
      assert.equal(store.searchTemplates('   ', 10).matched, 0)
      assert.equal(store.searchTemplates('   ', 10).items.length, 0)
      const pageOne = dispatch(store, { op: 'pocSearch', q: 'lab', category: 'rce', templateLimit: 1, templateOffset: 0 })
      assert.equal(pageOne.ok, true)
      assert.equal(pageOne.templates.matched, 3)
      assert.equal(pageOne.templates.offset, 0)
      assert.equal(pageOne.templates.items.length, 1)
      const pageTwo = dispatch(store, { op: 'pocSearch', q: 'lab', category: 'rce', templateLimit: 1, templateOffset: 1 })
      assert.equal(pageTwo.templates.matched, 3)
      assert.equal(pageTwo.templates.offset, 1)
      assert.equal(pageTwo.templates.items.length, 1)
      assert.notEqual(pageOne.templates.items[0].path, pageTwo.templates.items[0].path)
      const multiCategory = dispatch(store, { op: 'pocSearch', q: 'lab', category: 'rce,sqli', templateLimit: 10 })
      assert.equal(multiCategory.templates.matched, 4)
      const hyphenated = dispatch(store, { op: 'pocSearch', q: 'lab', category: 'file-upload', templateLimit: 10 })
      assert.equal(hyphenated.templates.matched, 1)
      assert.equal(JSON.stringify(pageTwo).includes(root), false, 'knowledge search leaked an absolute path')

      const other = dispatch(store, { op: 'pocSearch', category: 'other', templateLimit: 10 })
      assert.equal(other.items.length, 0)
      assert.equal(other.templates.matched, 0)
    } finally {
      store.close()
    }
  })
})
