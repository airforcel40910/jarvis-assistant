/**
 * Fetch the models for his fast voice (425 MB) into models/kokoro-coreml, at the
 * exact version that was tried, checking every file. Then: mac/build.sh --helper
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = 'mattmireles/kokoro-coreml'
const AT = 'f50e74cd9465e3cdcfbeba95a0df67530c312b34'
const TO = fileURLToPath(new URL('../models/kokoro-coreml/', import.meta.url))
const wanted = [
  'runtime/hnsf_weights.json',
  'coreml/kokoro_duration_ane_front_t128.', 'coreml/kokoro_duration_back_t128.',
  ...[[3, 120], [7, 280], [10, 400]].flatMap(([s, t]) => [
    `coreml/kokoro_f0ntrain_front_t${t}.`, `coreml/kokoro_f0ntrain_ane_back_t${t}.`,
    `coreml/kokoro_decoder_pre_${s}s.`, `coreml/kokoro_generator_fold_poly_${s}s.`,
  ]),
]

const right = (body, file) =>
  file.lfs
    ? createHash('sha256').update(body).digest('hex') === file.lfs.sha256
    : createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex') === file.blobId

const list = await (await fetch(`https://huggingface.co/api/models/${REPO}/revision/${AT}?blobs=true`)).json()
for (const file of list.siblings.filter((f) => wanted.some((w) => f.rfilename.startsWith(w)))) {
  const to = TO + file.rfilename.replace(/^(coreml|runtime)\//, '')
  if (existsSync(to) && right(readFileSync(to), file)) continue
  const res = await fetch(`https://huggingface.co/${REPO}/resolve/${AT}/${file.rfilename}`)
  const body = Buffer.from(await res.arrayBuffer())
  if (!res.ok || !right(body, file)) throw new Error(`${file.rfilename} did not arrive as published`)
  mkdirSync(dirname(to), { recursive: true })
  writeFileSync(to, body)
  console.log(`${file.rfilename} ${(body.length / 1e6).toFixed(1)} MB`)
}
console.log('his fast voice is in models/kokoro-coreml')
