// src/main/integrations.ts
import fs from 'fs'
import path from 'path'
import os from 'os'
import { execSync } from 'child_process'
import { app } from 'electron'
import { stateDir } from '../shared/agent-bridge'
import type { IntegrationStatus } from '../shared/types'

const home = os.homedir()
const appdata = process.env['APPDATA'] ?? home
const platform = process.platform

function xdgConfig(): string {
  return process.env['XDG_CONFIG_HOME'] ?? path.join(home, '.config')
}

interface ToolConfig {
  id: IntegrationStatus['id']
  name: string
  configPath: string
  keyPath: string[]
}

function resolveConfigs(): ToolConfig[] {
  return [
    {
      id: 'claudeCode',
      name: 'Claude Code',
      configPath: path.join(home, '.claude.json'),
      keyPath: ['mcpServers'],
    },
    {
      id: 'claudeDesktop',
      name: 'Claude Desktop',
      configPath:
        platform === 'win32'
          ? path.join(appdata, 'Claude', 'claude_desktop_config.json')
          : platform === 'darwin'
            ? path.join(
                home,
                'Library',
                'Application Support',
                'Claude',
                'claude_desktop_config.json'
              )
            : path.join(xdgConfig(), 'Claude', 'claude_desktop_config.json'),
      keyPath: ['mcpServers'],
    },
    {
      id: 'copilotCli',
      name: 'Copilot CLI',
      // The CLI keeps its config under ~/.copilot on every platform
      configPath: path.join(home, '.copilot', 'mcp-config.json'),
      keyPath: ['mcpServers'],
    },
    {
      id: 'vscode',
      name: 'VS Code',
      configPath:
        platform === 'win32'
          ? path.join(appdata, 'Code', 'User', 'mcp.json')
          : platform === 'darwin'
            ? path.join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json')
            : path.join(xdgConfig(), 'Code', 'User', 'mcp.json'),
      keyPath: ['servers'],
    },
    {
      id: 'cursor',
      name: 'Cursor',
      configPath:
        platform === 'win32'
          ? path.join(appdata, 'Cursor', 'User', 'settings.json')
          : platform === 'darwin'
            ? path.join(home, 'Library', 'Application Support', 'Cursor', 'User', 'settings.json')
            : path.join(xdgConfig(), 'Cursor', 'User', 'settings.json'),
      keyPath: ['mcp', 'servers'],
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      configPath:
        platform === 'win32'
          ? path.join(appdata, 'Windsurf', 'User', 'settings.json')
          : platform === 'darwin'
            ? path.join(home, 'Library', 'Application Support', 'Windsurf', 'User', 'settings.json')
            : path.join(xdgConfig(), 'Windsurf', 'User', 'settings.json'),
      keyPath: ['mcp', 'servers'],
    },
  ]
}

function mcpBinaryPath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'mcp-server', 'index.js')
  }
  return path.join(app.getAppPath(), 'dist', 'mcp-server', 'index.js')
}

/**
 * Absolute path to node, so the config works whatever PATH the agent's tool
 * runs with. A launch from Finder gets a minimal PATH and may find nothing,
 * so a path resolved by an earlier launch is kept in preference to the bare
 * name.
 */
function resolveNodePath(existing?: string): string {
  try {
    const resolved = execSync('which node', { encoding: 'utf8' }).trim()
    if (resolved) return resolved
  } catch {
    // Not on this PATH — fall through
  }
  return existing ?? 'node'
}

const TOOL_IDENTITY: Record<IntegrationStatus['id'], string> = {
  claudeCode: 'Claude Code',
  claudeDesktop: 'Claude Desktop',
  copilotCli: 'Copilot CLI',
  vscode: 'Copilot',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
}

function buildEntry(id: IntegrationStatus['id'], existingCommand?: string) {
  const command = resolveNodePath(existingCommand)
  const args = [mcpBinaryPath()]
  // The state directory tells the agent's own MCP server where to reach this
  // app. It matches the built-in default in production, and follows a dev
  // instance to its own directory.
  const env = {
    LOCAL_REVIEW_IDENTITY: TOOL_IDENTITY[id],
    LOCAL_REVIEW_STATE_DIR: stateDir(),
  }
  if (id === 'copilotCli') {
    // Copilot CLI entries use type "local" plus an explicit tools allowlist;
    // "*" enables every tool the server exposes.
    return { type: 'local', command, args, env, tools: ['*'] }
  }
  return { type: 'stdio', command, args, env }
}

function readJson(filePath: string): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>
  } catch {
    return {}
  }
}

function deepGet(obj: Record<string, unknown>, keyPath: string[]): Record<string, unknown> {
  let cur: unknown = obj
  for (const key of keyPath) {
    if (typeof cur !== 'object' || cur === null) return {}
    cur = (cur as Record<string, unknown>)[key]
  }
  return (typeof cur === 'object' && cur !== null ? cur : {}) as Record<string, unknown>
}

function deepSet(obj: Record<string, unknown>, keyPath: string[], value: unknown): void {
  let cur = obj
  for (let i = 0; i < keyPath.length - 1; i++) {
    const key = keyPath[i]
    if (typeof cur[key] !== 'object' || cur[key] === null) cur[key] = {}
    cur = cur[key] as Record<string, unknown>
  }
  cur[keyPath[keyPath.length - 1]] = value
}

function isInstalled(config: ToolConfig): boolean {
  const obj = readJson(config.configPath)
  const servers = deepGet(obj, config.keyPath)
  return 'local-code-review' in servers
}

export function getIntegrations(): IntegrationStatus[] {
  return resolveConfigs().map((config) => ({
    id: config.id,
    name: config.name,
    detected: fs.existsSync(path.dirname(config.configPath)),
    installed: fs.existsSync(config.configPath) && isInstalled(config),
  }))
}

/**
 * Writes our entry into a tool's config, leaving the rest of the file as it
 * was. An entry that already matches is left alone: these files hold the
 * user's own settings and may be open in the tool itself, so a rewrite that
 * changes nothing is a risk with no upside.
 */
function writeEntry(config: ToolConfig): void {
  const obj = readJson(config.configPath)
  const servers = deepGet(obj, config.keyPath)
  const current = servers['local-code-review'] as { command?: string } | undefined
  const entry = buildEntry(config.id, current?.command)
  if (JSON.stringify(current) === JSON.stringify(entry)) return

  servers['local-code-review'] = entry
  deepSet(obj, config.keyPath, servers)

  fs.mkdirSync(path.dirname(config.configPath), { recursive: true })
  const tmp = config.configPath + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8')
  fs.renameSync(tmp, config.configPath)
}

export function installIntegrations(): void {
  for (const config of resolveConfigs()) {
    if (!fs.existsSync(path.dirname(config.configPath))) continue
    writeEntry(config)
  }
}

/**
 * Rewrites server entries that are already installed, so an updated app
 * reaches agents on launch rather than on the next visit to Settings.
 * Tools the user never connected stay untouched.
 */
export function refreshInstalledIntegrations(): void {
  for (const config of resolveConfigs()) {
    if (!fs.existsSync(config.configPath) || !isInstalled(config)) continue
    writeEntry(config)
  }
}
