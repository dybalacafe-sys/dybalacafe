export class SeedProgress {
  private current = 0
  private readonly total: number
  private readonly start = Date.now()

  constructor(total: number) {
    this.total = total
    this.render('Starting...')
  }

  tick(label: string) {
    this.current = Math.min(this.current + 1, this.total)
    this.render(label)
  }

  private render(label: string) {
    const pct = Math.round((this.current / this.total) * 100)
    const width = 24
    const filled = Math.round((this.current / this.total) * width)
    const bar = '█'.repeat(filled) + '░'.repeat(width - filled)
    const elapsed = ((Date.now() - this.start) / 1000).toFixed(1)

    process.stdout.write(
      `\r[${bar}] ${this.current}/${this.total} (${pct}%) | ${elapsed}s | ${label}\x1b[K`
    )

    if (this.current >= this.total) {
      process.stdout.write('\n')
    }
  }
}
