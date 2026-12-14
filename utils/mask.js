export function maskWebhook(url) {
  if (!url || typeof url !== 'string') return ''
  const slash = url.lastIndexOf('/')
  if (slash < 0) return '****'
  const tail = url.slice(slash + 1)
  if (tail.length <= 8) return url.slice(0, slash + 1) + '****'
  return url.slice(0, slash + 1) + tail.slice(0, 4) + '…' + tail.slice(-4)
}
