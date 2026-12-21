async function checkHistory() {
  if (location.href !== 'http://127.0.0.1:4317/' || !document.querySelector('meta[name=daybook]')) return
  const items = await (await window.fetch(location.origin + '/api/candidates')).json()
  let count = 0
  while (items.length) {
    const ids = await browser.runtime.sendMessage(items.splice(0, 100))
    if (ids.length) {
      await window.fetch(location.origin + '/api/visited', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      })
      count += ids.length
    }
  }
  document.documentElement.dataset.firefoxMatches = String(count)
  if (count) document.dispatchEvent(new Event('daybook-history'))
}
checkHistory().catch((e) => {
  document.documentElement.dataset.firefoxMatches = 'error ' + e.message
})
