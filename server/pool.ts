type Lane = {
  active: boolean
  next: number
  pausedUntil: number
  gap: number
  queue: Array<(granted: boolean) => void>
}

// Shared by scheduled checks, UI and MCP. A host that's waiting for its
// next slot never occupies a global connection.
export class FeedPool {
  private active = 0
  private lanes = new Map<string, Lane>()
  private timer?: ReturnType<typeof setTimeout>
  private readonly limit: number
  constructor(limit = 24) {
    this.limit = limit
  }

  // Stop queued requests immediately if a publisher asks us to back off.
  pause(host: string, until: number) {
    const lane = this.lanes.get(host)
    if (!lane) return
    lane.pausedUntil = Math.max(lane.pausedUntil, until)
    for (const grant of lane.queue.splice(0)) grant(false)
    this.pump()
  }

  async run<T>(host: string, mastodon: boolean, fetch: () => Promise<T>): Promise<T | null> {
    const lane: Lane = this.lanes.get(host) ?? {
      active: false,
      next: 0,
      pausedUntil: 0,
      queue: [],
      gap: 350,
    }
    if (lane.pausedUntil > Date.now()) return null
    if (mastodon) lane.gap = 1500
    this.lanes.set(host, lane)
    const granted = await new Promise<boolean>((resolve) => {
      lane.queue.push(resolve)
      this.pump()
    })
    if (!granted) return null
    try {
      return await fetch()
    } finally {
      lane.active = false
      this.active--
      this.pump()
    }
  }

  private pump() {
    clearTimeout(this.timer)
    let wake = Infinity
    const now = Date.now()
    for (const [host, lane] of this.lanes) {
      if (this.active >= this.limit) return
      if (!lane.queue.length) {
        if (!lane.active && lane.next <= now && lane.pausedUntil <= now) this.lanes.delete(host)
        continue
      }
      if (lane.active) continue
      if (lane.next <= now) {
        lane.active = true
        this.active++
        lane.next = now + lane.gap
        lane.queue.shift()!(true)
      } else wake = Math.min(wake, lane.next)
    }
    if (wake < Infinity) this.timer = setTimeout(() => this.pump(), Math.max(1, wake - Date.now()))
  }
}
