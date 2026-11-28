import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  DEFAULT_KNOWLEDGE_ENABLED,
  knowledgeEnabledOf,
  knowledgeEnabledSourceOf,
  saveKnowledgeEnabled,
  saveMaxAgents,
  settingsPathOf,
} from '../lib/redteam/settings.js'

function withRoot(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-purge-redteam-settings-'))
  try { return fn(root) } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
  }
}

function writeRaw(root, value) {
  fs.writeFileSync(path.join(root, 'settings.json'), value)
}

test('knowledge is disabled by default without creating settings', () => {
  withRoot((root) => {
    assert.equal(DEFAULT_KNOWLEDGE_ENABLED, false)
    assert.equal(knowledgeEnabledOf(root), false)
    assert.equal(knowledgeEnabledSourceOf(root), 'default')
    assert.equal(fs.existsSync(path.join(root, 'settings.json')), false)
  })
})

test("only literal booleans are accepted as persisted knowledge settings", () => {
  withRoot((root) => {
    for (const value of [true, false]) {
      writeRaw(root, JSON.stringify({ knowledgeEnabled: value }))
      assert.equal(knowledgeEnabledOf(root), value, JSON.stringify(value))
      assert.equal(knowledgeEnabledSourceOf(root), 'settings')
    }
    for (const value of ['true', ' TRUE ', 'yes', 'on', '1', 'false', ' OFF ', 'no', '0', 1, 0, null, '', 'maybe', {}, []]) {
      writeRaw(root, JSON.stringify({ knowledgeEnabled: value }))
      assert.equal(knowledgeEnabledOf(root), false, JSON.stringify(value))
      assert.equal(knowledgeEnabledSourceOf(root), 'default')
    }
  })
})

test('environment never implicitly enables knowledge', () => {
  withRoot((root) => {
    for (const value of ['true', '1', 'yes', 'on']) {
      assert.equal(knowledgeEnabledOf(root, { REDTEAM_KNOWLEDGE_ENABLED: value }), false)
      assert.equal(knowledgeEnabledSourceOf(root, { REDTEAM_KNOWLEDGE_ENABLED: value }), 'default')
    }
  })
})

test('explicit enable and disable persist canonical booleans and preserve other settings', () => {
  withRoot((root) => {
    saveMaxAgents(root, 5)
    assert.equal(saveKnowledgeEnabled(root, true), true)
    assert.equal(knowledgeEnabledOf(root), true)
    assert.equal(saveKnowledgeEnabled(root, false), false)
    assert.equal(knowledgeEnabledOf(root), false)
    assert.equal(saveKnowledgeEnabled(root, true), true)
    assert.equal(knowledgeEnabledOf(root), true)
    assert.equal(saveKnowledgeEnabled(root, ' YES '), false)
    assert.equal(knowledgeEnabledOf(root), false)
    assert.equal(saveKnowledgeEnabled(root, { truthy: true }), false)
    const stored = JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'))
    assert.equal(stored.knowledgeEnabled, false)
    assert.equal(typeof stored.knowledgeEnabled, 'boolean')
    assert.equal(stored.maxAgents, 5)
  })
})

test('corrupt or non-object settings fail closed and can be repaired', () => {
  withRoot((root) => {
    for (const raw of ['{broken', 'null', '[]', '"true"']) {
      writeRaw(root, raw)
      assert.equal(knowledgeEnabledOf(root), false, raw)
      assert.equal(knowledgeEnabledSourceOf(root), 'default')
    }
    assert.equal(saveKnowledgeEnabled(root, true), true)
    assert.equal(knowledgeEnabledOf(root), true)
  })
})

test('missing or invalid roots never fall back to the process working directory', () => {
  assert.throws(() => settingsPathOf(undefined), /root/i)
  assert.throws(() => settingsPathOf(''), /root/i)
  assert.equal(knowledgeEnabledOf(undefined), false)
  assert.equal(knowledgeEnabledSourceOf(undefined), 'default')
})

test('oversized and unknown-key settings fail closed and are not preserved on repair', () => {
  withRoot((root) => {
    writeRaw(root, JSON.stringify({ knowledgeEnabled: true, padding: 'x'.repeat(70 * 1024) }))
    assert.equal(knowledgeEnabledOf(root), false)
    writeRaw(root, JSON.stringify({ knowledgeEnabled: true, secretPath: '/private' }))
    assert.equal(knowledgeEnabledOf(root), false)
    assert.equal(saveKnowledgeEnabled(root, true), true)
    const stored = JSON.parse(fs.readFileSync(path.join(root, 'settings.json'), 'utf8'))
    assert.deepEqual(stored, { knowledgeEnabled: true })
  })
})
