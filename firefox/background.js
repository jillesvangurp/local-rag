browser.runtime.onMessage.addListener(async (batch, sender) => {
  if (sender.url !== 'http://127.0.0.1:6078/' || !Array.isArray(batch)) return []
  const matches = []
  for (const { id, url } of batch.slice(0, 100)) {
    if (!/^https?:\/\//.test(url)) continue
    if ((await browser.history.getVisits({ url })).length) matches.push(id)
  }
  return matches
})
