// src/main/ipc/mcp.ts
import { ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { setSetting } from '../db/settings'
import { getIntegrations, installIntegrations } from '../integrations'
import type { McpManager } from '../mcp-manager'

export function registerMcpHandlers(
  db: Database.Database,
  mcpManager: McpManager,
  getMainWindow: () => BrowserWindow | null,
  updateTrayMenu: () => void
): void {
  ipcMain.handle('mcp:get-status', () => ({ running: mcpManager.running }))

  ipcMain.handle('mcp:toggle', () => {
    if (mcpManager.running) {
      mcpManager.stop()
      setSetting(db, 'mcp_enabled', 'false')
    } else {
      mcpManager.start()
      setSetting(db, 'mcp_enabled', 'true')
    }
    const running = mcpManager.running
    getMainWindow()?.webContents.send('mcp:status-changed', { running })
    updateTrayMenu()
    return { running }
  })

  ipcMain.handle('integrations:get', () => getIntegrations())
  ipcMain.handle('integrations:install', () => installIntegrations())
}
