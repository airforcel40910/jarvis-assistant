import { execFileSync } from 'node:child_process'

/**
 * ONNX options for this machine: one thread per fast core. By default it uses
 * every core, and on Apple silicon the few slow ones hold the rest up; leaving
 * them out made both the voice and the ears 10-18% quicker.
 */
export function sessionOptions() {
  try {
    const n = Number(execFileSync('/usr/sbin/sysctl', ['-n', 'hw.perflevel0.physicalcpu'], { encoding: 'utf8' }))
    return n > 0 ? { intraOpNumThreads: n } : {}
  } catch {
    return {}
  }
}
