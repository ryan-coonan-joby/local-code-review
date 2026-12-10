import { useEffect, useState } from 'react'
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import { useStore } from './store'
import Home from './screens/Home'
import Repo from './screens/Repo'
import OpenPR from './screens/OpenPR'
import PR from './screens/PR'
import Settings from './screens/Settings'
import Setup from './screens/Setup'
import Demo from './screens/Demo'
import './App.css'

function ThemeApplier(): null {
  const { theme } = useStore()

  const resolved = theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : theme === 'system' ? 'light' : theme

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved)
  }, [resolved])

  // A 'system' theme must follow OS appearance flip for as long as the app is
  // open, including while it is parked in the tray; the listener cost is nil.
  useEffect(() => {
    if (theme !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (): void => {
      document.documentElement.setAttribute('data-theme', mq.matches ? 'dark' : 'light')
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [theme])

  return null
}

export default function App(): JSX.Element {
  const [setupComplete, setSetupComplete] = useState<boolean | null>(null)
  const { setRepos } = useStore()

  useEffect(() => {
    window.api
      .getSetting('setup_complete')
      .then((val) => setSetupComplete(val === 'true'))
      .catch(() => setSetupComplete(false))
  }, [])

  // Load repositories up front so every route can resolve its repo — a reload
  // or deep link straight into a repo/PR screen renders without visiting Home.
  useEffect(() => {
    window.api
      .listRepos()
      .then(setRepos)
      .catch(() => {})
  }, [])

  if (setupComplete === null) return <></>

  return (
    <HashRouter>
      <ThemeApplier />
      <Routes>
        <Route path="/setup" element={<Setup onComplete={() => setSetupComplete(true)} />} />
        {!setupComplete ? (
          <Route path="*" element={<Navigate to="/setup" replace />} />
        ) : (
          <>
            <Route path="/demo" element={<Demo />} />
            <Route path="/" element={<Home />} />
            <Route path="/repo/:repoId" element={<Repo />} />
            <Route path="/repo/:repoId/open-pr" element={<OpenPR />} />
            <Route path="/repo/:repoId/pr/:prId" element={<PR />} />
            <Route path="/settings" element={<Settings />} />
          </>
        )}
      </Routes>
    </HashRouter>
  )
}
