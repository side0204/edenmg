'use client'

// 브라우저 음성 인식·읽어주기 래퍼. 갤럭시 크롬은 webkitSpeechRecognition.

type Recognition = {
  lang: string
  interimResults: boolean
  maxAlternatives: number
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  abort: () => void
}

function recognitionCtor(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: new () => Recognition
    webkitSpeechRecognition?: new () => Recognition
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export const speechSupported = () => recognitionCtor() !== null

let current: Recognition | null = null

/** 한 번 듣기. 아무 말 없으면 '' */
export function listenOnce(): Promise<string> {
  return new Promise((resolve, reject) => {
    const Ctor = recognitionCtor()
    if (!Ctor) return reject(new Error('unsupported'))
    const rec = new Ctor()
    current = rec
    rec.lang = 'ko-KR'
    rec.interimResults = false
    rec.maxAlternatives = 1
    let heard = ''
    let failed = ''
    rec.onresult = (e) => {
      heard = e.results[0]?.[0]?.transcript?.trim() ?? ''
    }
    rec.onerror = (e) => {
      if (e.error !== 'no-speech' && e.error !== 'aborted') failed = e.error
    }
    rec.onend = () => {
      current = null
      if (failed) reject(new Error(failed))
      else resolve(heard)
    }
    rec.start()
  })
}

export function speak(text: string): Promise<void> {
  return new Promise((resolve) => {
    const synth = window.speechSynthesis
    if (!synth) return resolve()
    synth.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.lang = 'ko-KR'
    u.rate = 1.1
    // 일부 안드로이드는 onend 가 오지 않아 글자 수 기준 안전 시간
    const timer = setTimeout(resolve, 2000 + text.length * 220)
    u.onend = u.onerror = () => {
      clearTimeout(timer)
      resolve()
    }
    synth.speak(u)
  })
}

export function stopSpeech() {
  current?.abort()
  window.speechSynthesis?.cancel()
}
