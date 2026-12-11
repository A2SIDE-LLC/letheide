// 모드 소리: custom_sounds/Audio.json (Lethe 새 방식 — 이름으로 부른다: Modular playcustomsound(이름), 스토리 "voice": "custom:이름")
// 과 custom_sounds/Voice/<원작 코드>.wav (옛 방식 — 게임의 같은 이름 소리를 바꿔치기).
import { api } from './api'
import { parseLoose } from './importer'

export type SoundType = 'Voice' | 'Effect' | 'Music' | 'Unknown'
export interface SoundEntry {
  name: string
  file: string
  stream?: boolean
  volume?: number
  soundType?: SoundType
}

export const audioJson = (mod: string) => `${mod}/custom_sounds/Audio.json`

export async function readSounds(mod: string): Promise<SoundEntry[]> {
  try {
    const v = parseLoose(await api.read(audioJson(mod))) as { sounds?: SoundEntry[] }
    return Array.isArray(v?.sounds) ? v.sounds.filter((s) => s && s.name) : []
  } catch {
    return []
  }
}

async function writeSounds(mod: string, sounds: SoundEntry[]) {
  // 다른 칸(있다면)은 그대로 둔다
  let doc: Record<string, unknown> = {}
  try {
    doc = (parseLoose(await api.read(audioJson(mod))) as Record<string, unknown>) ?? {}
  } catch {
    /* 새 파일 */
  }
  doc.sounds = sounds
  await api.write(audioJson(mod), JSON.stringify(doc, null, 2) + '\n')
}

/** 이름 규칙: 영문·숫자·_- 만 (Modular 스크립트 안에 그대로 들어간다) */
export const safeName = (s: string) => s.trim().replace(/\.[a-z0-9]+$/i, '').replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+|_+$/g, '')

/** 아무 소리 파일 → 16비트 PCM wav (Lethe 는 wav 만 읽는다). 이미 wav 면 그대로 */
export async function toWav(file: Blob): Promise<Blob> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const tag = (o: number) => String.fromCharCode(...head.slice(o, o + 4))
  if (tag(0) === 'RIFF' && tag(8) === 'WAVE') return file
  const ctx = new OfflineAudioContext(1, 1, 44100)
  const buf = await ctx.decodeAudioData(await file.arrayBuffer())
  return encodeWav(buf)
}

function encodeWav(buf: AudioBuffer): Blob {
  const ch = Math.min(2, buf.numberOfChannels)
  const n = buf.length
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2))
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  out.setUint32(4, 36 + n * ch * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  out.setUint32(16, 16, true)
  out.setUint16(20, 1, true)
  out.setUint16(22, ch, true)
  out.setUint32(24, buf.sampleRate, true)
  out.setUint32(28, buf.sampleRate * ch * 2, true)
  out.setUint16(32, ch * 2, true)
  out.setUint16(34, 16, true)
  str(36, 'data')
  out.setUint32(40, n * ch * 2, true)
  const data = [...Array(ch)].map((_, c) => buf.getChannelData(c))
  let o = 44
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]))
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true)
      o += 2
    }
  return new Blob([out.buffer], { type: 'audio/wav' })
}

/** 소리 파일을 올리고 Audio.json 에 이름으로 등록 (같은 이름이면 바꿔 끼운다) */
export async function addSound(mod: string, name: string, file: Blob, soundType: SoundType = 'Voice'): Promise<SoundEntry> {
  const wav = await toWav(file)
  const rel = `Sounds/${name}.wav`
  await api.write(`${mod}/custom_sounds/${rel}`, wav)
  const list = (await readSounds(mod)).filter((s) => s.name !== name)
  const e: SoundEntry = { name, file: rel, stream: false, volume: 1, soundType }
  list.push(e)
  await writeSounds(mod, list)
  return e
}

export async function removeSound(mod: string, name: string) {
  const list = await readSounds(mod)
  const e = list.find((s) => s.name === name)
  await writeSounds(
    mod,
    list.filter((s) => s.name !== name),
  )
  if (e && !list.some((s) => s !== e && s.file === e.file)) await api.trash(`${mod}/custom_sounds/${e.file}`).catch(() => {})
}

/** 원작 음성 바꿔치기 파일 위치 (옛 방식: 경로가 곧 게임 소리 이름) */
export const replacePath = (mod: string, code: string) => `${mod}/custom_sounds/Voice/${code}.wav`

export async function addReplacement(mod: string, code: string, file: Blob) {
  await api.write(replacePath(mod, code), await toWav(file))
}

export const soundUrl = (mod: string, e: SoundEntry) => api.rawUrl(`${mod}/custom_sounds/${e.file}`, Date.now())
