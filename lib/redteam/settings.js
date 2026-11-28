/**
 * 插件级设置（零依赖）：目前只有一项 —— **并发执行智能体上限**。
 *
 * 为什么不用环境变量：`REDTEAM_MAX_AGENTS` 只能启动前设，改完得重启 dsh web；
 * 而"同时派几个执行智能体"是使用中最常调的一项，面板上应该能直接改。
 * 所以落一份 JSON 到事实库根目录：`$DSH_HOME/redteam/settings.json`。
 *
 * 生效顺序：settings.json → 环境变量 `REDTEAM_MAX_AGENTS` → 默认 3。
 * 工具侧（redteam_agent_slot 闸门）与面板侧（「智能体」页）读的是同一份，避免两处口径漂移。
 */
import { lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWriteFileSync } from './atomic-write.js'

/** 默认并发上限（用户口径：整个项目默认 3 个执行智能体）。 */
export const DEFAULT_MAX_AGENTS = 3

/** 硬上限：再多也不会更快 —— 同一个 API Key 的并发/速率限制会先到，反而扰动测试。 */
export const MAX_AGENTS_LIMIT = 10

const MAX_SETTINGS_BYTES = 64 * 1024
const SETTING_KEYS = new Set(['maxAgents', 'knowledgeEnabled'])

/** 知识库 / 全局 POC 工具默认关闭，必须显式持久化 opt-in。 */
export const DEFAULT_KNOWLEDGE_ENABLED = false

/** 设置文件路径（跟事实库同一个根，随事实库一起备份/迁移）。 */
export function settingsPathOf(root) {
  const value = typeof root === 'string' ? root.trim() : ''
  if (value === '') throw new TypeError('redteam settings root is required')
  return join(value, 'settings.json')
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 读全部设置（读不到/坏了都当空对象，绝不抛）。 */
export function readSettings(root) {
  try {
    const file = settingsPathOf(root)
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > MAX_SETTINGS_BYTES) return {}
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!isPlainObject(parsed) || Object.keys(parsed).some((key) => !SETTING_KEYS.has(key))) return {}
    return parsed
  } catch { return {} }
}

/** 合并写入若干项设置，返回写入后的完整设置。 */
export function writeSettings(root, patch) {
  if (!isPlainObject(patch) || Object.keys(patch).some((key) => !SETTING_KEYS.has(key))) {
    throw new TypeError('invalid redteam settings patch')
  }
  const file = settingsPathOf(root)
  const next = Object.assign({}, readSettings(root), patch)
  const text = JSON.stringify(next, null, 2) + '\n'
  if (Buffer.byteLength(text, 'utf8') > MAX_SETTINGS_BYTES) throw new TypeError('redteam settings document is too large')
  mkdirSync(root, { recursive: true })
  atomicWriteFileSync(file, text)
  return next
}

/** 把任意输入收敛到 [1, MAX_AGENTS_LIMIT] 的整数。 */
export function clampMaxAgents(value) {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n)) return DEFAULT_MAX_AGENTS
  return Math.min(Math.max(n, 1), MAX_AGENTS_LIMIT)
}

/**
 * 当前生效的并发上限。
 * @param root - 事实库根目录（`ctx.redteam.root`）。
 * @param env - 环境变量表（便于测试注入）。
 * @returns 生效的整数上限。
 */
export function maxAgentsOf(root, env = process.env) {
  const fromFile = Number(readSettings(root).maxAgents)
  if (Number.isFinite(fromFile) && fromFile > 0) return clampMaxAgents(fromFile)
  const fromEnv = Number(env && env.REDTEAM_MAX_AGENTS)
  if (Number.isFinite(fromEnv) && fromEnv > 0) return clampMaxAgents(fromEnv)
  return DEFAULT_MAX_AGENTS
}

/** 保存并发上限，返回实际生效值。 */
export function saveMaxAgents(root, value) {
  const applied = clampMaxAgents(value)
  writeSettings(root, { maxAgents: applied })
  return applied
}

/** 规范设置值；只有 JSON 布尔值是显式 opt-in，其余一律按关闭处理。 */
function knowledgeSettingOf(value) {
  return typeof value === 'boolean' ? value : null
}

/**
 * 当前知识库 / 全局 POC 工具开关。每次调用现读 settings.json，关闭也立即生效。
 * env 参数保留给调用方统一注入；刻意不读取任何环境变量，避免隐式启用。
 */
export function knowledgeEnabledOf(root, env = process.env) {
  void env
  return knowledgeSettingOf(readSettings(root).knowledgeEnabled) === true
}

/** 与开关同源：有效显式设置（含 false）才是 settings，其余都是 default。 */
export function knowledgeEnabledSourceOf(root, env = process.env) {
  void env
  return knowledgeSettingOf(readSettings(root).knowledgeEnabled) === null ? 'default' : 'settings'
}

/** 显式启用/停用并原子持久化为规范布尔值；非法 truthy 输入按关闭处理。 */
export function saveKnowledgeEnabled(root, enabled) {
  const applied = knowledgeSettingOf(enabled) === true
  writeSettings(root, { knowledgeEnabled: applied })
  return applied
}

/** 当前设置是从哪来的（面板上要如实说明，避免"我改了没生效"的错觉）。 */
export function maxAgentsSourceOf(root, env = process.env) {
  const fromFile = Number(readSettings(root).maxAgents)
  if (Number.isFinite(fromFile) && fromFile > 0) return 'settings'
  const fromEnv = Number(env && env.REDTEAM_MAX_AGENTS)
  if (Number.isFinite(fromEnv) && fromEnv > 0) return 'env'
  return 'default'
}
