'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Mic, Square } from 'lucide-react'
import { isStop, isYes, parseRedo } from '@/lib/voice'
import { listenOnce, speak, speechSupported, stopSpeech } from './speech'

export type VoiceStep = {
  /** "장소 다시" 의 '장소' 와 맞추는 말 */
  aliases: string[]
  /** 앞 답에 따라 달라지면 함수 */
  question: string | (() => string)
  /** true 면 묻지 않고 넘어감 (예: 대중교통이면 출발 km) */
  skip?: () => boolean
  /** 알아들은 말을 폼에 반영. echo 는 확인용으로 읽어주는 값 */
  apply: (text: string) => { ok: true; echo: string } | { ok: false; message: string }
}

/** 질문 → 대답을 차례로 진행하고 마지막에 "네" 면 저장. */
export function VoiceGuide({
  steps,
  confirmQuestion,
  onConfirm,
  autoStart = false,
}: {
  steps: VoiceStep[]
  confirmQuestion: string
  onConfirm: () => void
  autoStart?: boolean
}) {
  const supported = useSyncExternalStore(
    () => () => {},
    speechSupported,
    () => false,
  )
  const [running, setRunning] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [heard, setHeard] = useState('')
  const runId = useRef(0)

  const stop = (message = '') => {
    runId.current += 1
    stopSpeech()
    setRunning(false)
    setPrompt(message)
  }

  const start = async () => {
    const id = ++runId.current
    const alive = () => runId.current === id
    const echoes: string[] = []
    setRunning(true)
    setHeard('')

    let i = 0
    // "장소 다시" 로 되돌아간 경우, 고친 뒤 돌아올 자리
    let returnTo: number | null = null
    let notice = ''
    let silent = 0
    try {
      while (alive()) {
        const step = steps[i]
        if (step?.skip?.()) {
          echoes[i] = ''
          i = returnTo ?? i + 1
          returnTo = null
          continue
        }
        const question = !step
          ? `${echoes.filter(Boolean).join('. ')}. ${confirmQuestion}`
          : typeof step.question === 'function'
            ? step.question()
            : step.question
        const say = notice ? `${notice} ${question}` : question
        setPrompt(say)
        await speak(say)
        if (!alive()) return
        const text = await listenOnce()
        if (!alive()) return
        setHeard(text)
        notice = ''

        if (!text) {
          silent += 1
          if (silent >= 3) return stop('말씀이 들리지 않아 멈췄어요. 버튼을 눌러 다시 시작하세요.')
          continue
        }
        silent = 0
        if (isStop(text)) return stop('음성 입력을 멈췄어요. 채운 내용은 화면에 남아 있어요.')

        const redo = parseRedo(text)
        if (redo !== null) {
          let target = redo ? steps.findIndex((s) => s.aliases.includes(redo)) : i - 1
          while (!redo && target >= 0 && steps[target].skip?.()) target -= 1
          if (target >= 0 && target < i) {
            returnTo = Math.max(returnTo ?? i, i)
            i = target
          }
          continue
        }

        if (!step) {
          if (isYes(text)) {
            stop('저장합니다.')
            onConfirm()
            return
          }
          notice = '저장하려면 네, 고치려면 목적 다시, 장소 다시처럼 말씀해 주세요.'
          continue
        }

        const result = step.apply(text)
        if (!result.ok) {
          notice = result.message
          continue
        }
        echoes[i] = result.echo
        notice = result.echo ? `${result.echo}.` : ''
        i = returnTo ?? i + 1
        returnTo = null
      }
    } catch (e) {
      if (!alive()) return
      const code = e instanceof Error ? e.message : ''
      stop(
        code === 'not-allowed' || code === 'service-not-allowed'
          ? '마이크 사용이 차단됐어요. 브라우저에서 마이크를 허용한 뒤 버튼을 눌러 주세요.'
          : '음성 인식을 시작하지 못했어요. 버튼을 다시 눌러 주세요.',
      )
    }
  }

  useEffect(() => {
    const t = autoStart && supported ? setTimeout(() => void start(), 300) : undefined
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 진입 시 1회만
  }, [autoStart, supported])

  useEffect(
    () => () => {
      runId.current += 1
      stopSpeech()
    },
    [],
  )

  if (!supported) return null

  return (
    <div className="space-y-2 rounded-xl bg-slate-50 p-3 shadow-[inset_0_0_0_1px_#e2e8f0] dark:bg-slate-800">
      <button
        type="button"
        onClick={() => (running ? stop('음성 입력을 멈췄어요.') : void start())}
        className={
          'flex w-full items-center justify-center gap-2 rounded-[14px] px-4 py-3 text-base font-bold text-white ' +
          (running ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-700 hover:bg-blue-800')
        }
      >
        {running ? <Square className="h-4 w-4" /> : <Mic className="h-5 w-5" />}
        {running ? '그만 듣기' : '말로 입력'}
      </button>
      <div aria-live="polite">
        {prompt && <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{prompt}</p>}
        {heard && <p className="text-xs text-slate-500">들은 말: {heard}</p>}
      </div>
      <p className="text-[11px] text-slate-500">
        &quot;다시&quot;, &quot;목적 다시&quot;, &quot;장소 다시&quot;, &quot;그만&quot; 이라고 말할 수 있어요.
      </p>
    </div>
  )
}
