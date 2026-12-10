import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import App from '../App'
import { useStore } from '../store'
import { installMockApi } from './helpers/mock-api'
import type { Repository } from '../../../shared/types'

const repo: Repository = {
  id: 'r1',
  path: '/work/sample-repo',
  name: 'sample-repo',
  created_at: '2026-04-08T09:00:00Z',
  last_visited_at: '2026-04-08T10:00:00Z',
}

describe('App deep links', () => {
  beforeEach(() => {
    useStore.setState({ repos: [], selectedRepo: null })
  })

  afterEach(() => {
    window.location.hash = ''
  })

  it('renders a repo route directly after a reload, without visiting Home first', async () => {
    // A reload deep in the app: the hash points at a repo screen and the
    // in-memory repo list starts empty
    window.location.hash = '#/repo/r1'
    installMockApi({
      getSetting: vi
        .fn()
        .mockImplementation((key: string) =>
          Promise.resolve(key === 'setup_complete' ? 'true' : null)
        ),
      listRepos: vi.fn().mockResolvedValue([repo]),
      listPrs: vi.fn().mockResolvedValue([]),
    })

    render(<App />)

    // The repo resolves once App's own repo load lands — no Home visit involved
    expect(await screen.findByText('Pull Requests')).toBeInTheDocument()
  })
})

describe('theme resolution', () => {
  const mqListeners: Array<(e: Event) => void> = []
  let osPrefersDark = false

  async function renderApp(): Promise<void> {
    installMockApi({
      getSetting: vi.fn().mockResolvedValue('true'),
      listRepos: vi.fn().mockResolvedValue([]),
    })
    render(<App />)
    // App mounts ThemeApplier only once setupComplete resolves
    await act(async () => {})
  }

  beforeEach(() => {
    window.localStorage.removeItem('theme')
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        // live getter, as in a real browser: the listener effect holds this
        // MediaQueryList across OS-flips, so `matches` must reflect the
        // current preference, not the value at creation time
        get matches() {
          return osPrefersDark
        },
        media: query,
        onchange: null,
        addEventListener: (_: string, l: (e: Event) => void) => mqListeners.push(l),
        removeEventListener: (_: string, l: (e: Event) => void) => {
          const i = mqListeners.indexOf(l)
          if (i >= 0) mqListeners.splice(i, 1)
        },
        dispatchEvent: () => false,
      }),
    })
  })

  afterEach(() => {
    mqListeners.length = 0
    osPrefersDark = false
    useStore.setState({ theme: 'system', selectedRepo: null })
  })

  it("resolves 'system' to the OS appearance at boot", async () => {
    osPrefersDark = true
    useStore.setState({ theme: 'system' })
    await renderApp()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it("follows an OS appearance flip while the app is open in 'system'", async () => {
    useStore.setState({ theme: 'system' })
    await renderApp()
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')

    await act(async () => {
      osPrefersDark = true
      mqListeners.forEach((l) => l(new Event('change')))
    })
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('keeps an explicit theme when the OS flips', async () => {
    useStore.setState({ theme: 'dark' })
    await renderApp()

    await act(async () => {
      osPrefersDark = true
      mqListeners.forEach((l) => l(new Event('change')))
    })
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })
})
