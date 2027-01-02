// One controller per task socket. Never dismiss a system dialog or replay an upload.
export function chooserGuard(call, guard) {
  let active
  const opened = (event) => active?.push(event)
  async function protect(work) {
    if (active) throw Error('Overlapping media operations')
    await guard()
    await call('Page.enable')
    const events = []
    active = events
    try {
      await call('Page.setInterceptFileChooserDialog', { enabled: true })
      await guard()
      let sent = false
      await work(async (frameId, objectId, file) => {
        if (sent) throw Error('Repeated file assignment')
        const { node } = await call('DOM.describeNode', { objectId })
        if (!frameId || !node.backendNodeId || node.nodeName !== 'INPUT')
          throw Error('Unexpected upload control')
        await guard()
        const count = events.length
        if (
          count > 1
          || events.some(
            (e) =>
              e.frameId !== frameId
              || e.backendNodeId !== node.backendNodeId
              || !['selectSingle', 'selectMultiple'].includes(e.mode),
          )
        )
          throw Error('Unexpected file picker')
        sent = true
        await call('DOM.setFileInputFiles', { objectId, files: [file] })
        await guard()
        if (events.length !== count) throw Error('Late file picker')
      })
      if (!sent) throw Error('Missing upload')
      return events.length ? 'intercepted' : 'direct'
    } finally {
      try {
        await call('Page.setInterceptFileChooserDialog', { enabled: false })
      } finally {
        active = undefined
      }
    }
  }
  return { opened, protect }
}
