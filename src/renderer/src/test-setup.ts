import '@testing-library/jest-dom'

// jsdom has no matchMedia; ThemeApplier reads it when the theme is 'system'
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => null,
    removeListener: () => null,
    addEventListener: () => null,
    removeEventListener: () => null,
    dispatchEvent: () => false,
  }),
})
