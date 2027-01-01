export function openInNewTab(url: URL): Window | null {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null

  let tab: Window | null = null
  try {
    tab = window.open('about:blank', '_blank')
    if (!tab) return null
    tab.opener = null
    tab.location.replace(url.href)
    return tab
  } catch {
    tab?.close()
    return null
  }
}
