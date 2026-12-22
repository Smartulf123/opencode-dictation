// Only one OpenCode window should listen for the wake word, or every open
// window would start dictating at once. The first one to turn hands-free on
// writes its process id here; others see the lock and stay quiet.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cacheDir } from './models'

export function lockPath(root = cacheDir()): string {
  return join(root, 'handsfree.lock')
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means it exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The process holding the lock, if it is still running. */
export function lockHolder(root = cacheDir()): number | undefined {
  const path = lockPath(root)
  if (!existsSync(path)) return undefined
  const pid = Number(readFileSync(path, 'utf8').trim())
  return Number.isInteger(pid) && pid > 0 && isAlive(pid) ? pid : undefined
}

/**
 * Takes the lock for this process. With `onlyIfFree`, it is not taken from
 * another running window; turning hands-free on by hand always takes it.
 */
export function holdLock(options: { onlyIfFree?: boolean } = {}, root = cacheDir(), pid = process.pid): boolean {
  mkdirSync(root, { recursive: true })
  if (!options.onlyIfFree) {
    writeFileSync(lockPath(root), String(pid))
    return true
  }
  // Create it only if nobody else has it: two windows starting at once can't both win.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(lockPath(root), String(pid), { flag: 'wx' })
      return true
    } catch {
      const holder = lockHolder(root)
      if (holder === pid) return true
      if (holder !== undefined) return false
      // Left by a window that has closed.
      rmSync(lockPath(root), { force: true })
    }
  }
  return false
}

export function releaseLock(root = cacheDir(), pid = process.pid): void {
  if (lockHolder(root) === pid) rmSync(lockPath(root), { force: true })
}
