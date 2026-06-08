import { customAlphabet } from 'nanoid'

const alpha = '0123456789abcdefghijklmnopqrstuvwxyz'
const make = customAlphabet(alpha, 12)

export function newId(prefix: string): string {
  return `${prefix}_${make()}`
}

export const ids = {
  project: () => newId('prj'),
  video: () => newId('vid'),
  asset: () => newId('ast'),
  run: () => newId('run'),
  event: () => newId('evt'),
  clip: () => newId('clp'),
  export: () => newId('exp'),
  job: () => newId('job'),
  profile: () => newId('prf'),
  feedback: () => newId('fbk'),
  golden: () => newId('gld')
}
