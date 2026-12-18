// Copyright 2026 Ecom Authors. MPL-2.0.
// Loaded only by the opt-in local Dev WebUI. All requests stay on this origin.
const page = location.pathname.split('/').pop() || 'index.html'
const pages = {
  'tasks.html': ['tasks.html', 'tasks.js', 'tasks.css'],
  'memory.html': ['memory.html', 'memory.js', 'memory.css'],
  'product-status.html': ['product-status.html', 'product-status.js'],
}
const files = pages[page] || [
  'index.html', 'routing.html', 'manager.js', 'model.js', 'routing.js',
  'routing-model.js', 'manager.css', 'routing.css',
]

let previous
let checking = false
let edited = false
let pending = false

// Never replace a page underneath an editor or a pending operation.
document.addEventListener('input', event => {
  if (!event.target.closest('dialog') && event.target.id !== 'search') edited = true
}, true)

function swapStyle(name, version) {
  const link = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
    .find(item => new URL(item.href).pathname === '/' + name)
  if (!link) return
  const next = link.cloneNode()
  next.href = name + '?dev=' + version
  next.onload = () => link.remove()
  next.onerror = () => {
    next.remove()
    previous[name] = null
  }
  link.after(next)
}

// Chromium WebUI serves chrome:// resources through its URL loader.
// Fetch does not support this scheme. Use an asynchronous same-origin XHR.
function readVersions() {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('GET', 'dev-live.json')
    request.responseType = 'json'
    request.timeout = 5000
    request.onload = () => resolve(request.status === 200 ? request.response : null)
    request.onerror = request.ontimeout = reject
    request.send()
  })
}

async function check() {
  if (checking || document.hidden) return
  checking = true
  try {
    const current = await readVersions()
    if (!current || !files.every(file => current[file])) return
    if (previous) {
      for (const file of files) {
        if (current[file] === previous[file]) continue
        if (file.endsWith('.css')) swapStyle(file, current[file])
        else pending = true
      }
    }
    previous = current
    if (pending && !edited && !document.querySelector('dialog[open], .busy, :popover-open') &&
        !document.querySelector('#search')?.value &&
        !document.activeElement?.matches('input, textarea, select, [contenteditable]')) {
      location.reload()
    }
  } catch {
    // Atomic saves and browser shutdown can briefly interrupt resource reads.
  } finally {
    checking = false
  }
}
document.addEventListener('visibilitychange', check)
setInterval(check, 1500)
void check()
