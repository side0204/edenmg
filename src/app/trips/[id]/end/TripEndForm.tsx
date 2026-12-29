'use client'

import { useRef, useState } from 'react'
import { dateKST, hmInputKST, kstDateTimeToIso, todayKST, type TransportKind } from '@/lib/trips'
import { isSkip, isYes, parseKoreanNumber, parseStartKm } from '@/lib/voice'
import { endTrip } from '../../actions'
import { VoiceGuide, type VoiceStep } from '../../VoiceGuide'

const INPUT =
  'w-full rounded-xl bg-slate-50 px-3.5 py-3 text-base text-slate-900 shadow-[inset_0_0_0_1px_#e2e8f0] placeholder:text-slate-400 focus:outline-none focus:shadow-[inset_0_0_0_1.5px_#0f172a] dark:bg-slate-800 dark:text-slate-100'
const LABEL = 'block text-[13px] font-semibold tracking-tight text-slate-700 dark:text-slate-300'
const HINT = 'ml-1.5 font-medium text-slate-500'

export function TripEndForm({
  tripId,
  transport,
  departedAt,
  startKm,
}: {
  tripId: string
  transport: TransportKind
  departedAt: string
  startKm: number | null
}) {
  const [arrived, setArrived] = useState<string>(() => hmInputKST(new Date().toISOString()))
  const [departed, setDeparted] = useState<string>(() => hmInputKST(departedAt))
  const departedDate = dateKST(departedAt)
  const departedIso = kstDateTimeToIso(departedDate, departed)
  const arrivedIso = kstDateTimeToIso(todayKST(), arrived)
  const timeReversed = departedIso !== null && arrivedIso !== null && arrivedIso < departedIso
  const [endKm, setEndKm] = useState('')
  const [refueled, setRefueled] = useState(false)

  const [fuel, setFuel] = useState('')
  const [returnLocation, setReturnLocation] = useState('')
  const formRef = useRef<HTMLFormElement>(null)
  // 음성으로 고친 출발 km (null = 고치지 않음). ref 는 다음 질문의 검증용
  const [fixedStartKm, setFixedStartKm] = useState<number | null>(null)
  const startRef = useRef(startKm)
  const effectiveStart = fixedStartKm ?? startKm

  const endNum = endKm.trim() ? Number(endKm.replace(/,/g, '')) : NaN
  const dist = Number.isFinite(endNum) && effectiveStart !== null && endNum >= effectiveStart ? endNum - effectiveStart : null
  const hasVehicle = transport !== '기타'

  const kmSteps: VoiceStep[] = [
      {
        aliases: ['출발킬로'],
        question: () =>
          startRef.current !== null
            ? `출발 킬로수는 ${startRef.current}이에요. 맞으면 네, 다르면 숫자를 말씀해 주세요.`
            : '출발 킬로수가 비어 있어요. 숫자를 말씀하거나 건너뛰어라고 하세요.',
        apply: (text) => {
          const r = parseStartKm(text, startRef.current)
          if (!r) return { ok: false, message: '숫자를 알아듣지 못했어요.' }
          if (r.kind !== 'number') return { ok: true, echo: '' }
          startRef.current = r.value
          setFixedStartKm(r.value)
          return { ok: true, echo: `출발 ${r.value} 킬로로 수정` }
        },
      },
      {
        aliases: ['킬로', '킬로수'],
        question: '도착 킬로수는요? 모르면 건너뛰어라고 하세요.',
        apply: (text) => {
          if (isSkip(text)) {
            setEndKm('')
            return { ok: true, echo: '킬로수 없음' }
          }
          const n = parseKoreanNumber(text)
          if (n === null) return { ok: false, message: '숫자를 알아듣지 못했어요.' }
          const start = startRef.current
          if (start !== null && n < start) {
            return { ok: false, message: `${n}은 출발 킬로수 ${start}보다 작아요. 출발이 틀렸으면 출발 킬로 수정이라고 하세요.` }
          }
          setEndKm(String(n))
          return { ok: true, echo: `${n} 킬로` }
        },
      },
      {
        aliases: ['주유'],
        question: '주유했으면 금액을, 안 했으면 아니요라고 하세요.',
        apply: (text) => {
          if (isSkip(text)) {
            setRefueled(false)
            setFuel('')
            return { ok: true, echo: '주유 안 함' }
          }
          const n = parseKoreanNumber(text)
          if (n === null || n < 1000) {
            if (isYes(text)) setRefueled(true)
            return { ok: false, message: '주유 금액을 원 단위로 말씀해 주세요.' }
          }
          setRefueled(true)
          setFuel(String(n))
          return { ok: true, echo: `주유 ${n}원` }
        },
      },
  ]
  const locationSteps: VoiceStep[] = [
    {
      aliases: ['위치'],
      question: '차는 어디에 두셨어요? 없으면 건너뛰어라고 하세요.',
      apply: (text) => {
        const v = isSkip(text) ? '' : text.slice(0, 200)
        setReturnLocation(v)
        return { ok: true, echo: v || '반납 위치 없음' }
      },
    },
  ]
  const voiceSteps: VoiceStep[] = [
    ...(hasVehicle ? kmSteps : []),
    ...(transport === '업무용' ? locationSteps : []),
  ]

  return (
    <form
      ref={formRef}
      action={endTrip}
      className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5 dark:bg-slate-900 dark:ring-slate-800"
    >
      <input type="hidden" name="trip_id" value={tripId} />
      {fixedStartKm !== null && <input type="hidden" name="start_odometer_km" value={fixedStartKm} />}

      <VoiceGuide
        steps={voiceSteps}
        confirmQuestion="도착 처리할까요?"
        onConfirm={() => formRef.current?.requestSubmit()}
      />

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className={LABEL}>
            출발시간
            <span className={HINT}>
              {departedDate === todayKST() ? '틀리면 수정' : `${Number(departedDate.slice(5, 7))}월 ${Number(departedDate.slice(8))}일`}
            </span>
          </span>
          <input name="departed_time" type="time" required value={departed} onChange={(e) => setDeparted(e.currentTarget.value)} className={INPUT} />
        </label>
        <label className="block space-y-1.5">
          <span className={LABEL}>
            도착시간 <span className="text-rose-600">*</span>
          </span>
          <input name="arrived_time" type="time" required value={arrived} onChange={(e) => setArrived(e.currentTarget.value)} className={INPUT} />
        </label>
        {timeReversed && (
          <p role="alert" className="col-span-2 text-[13px] font-semibold text-rose-600">
            도착시간이 출발시간보다 빠릅니다. 출발시간을 실제 시간으로 고쳐 주세요.
          </p>
        )}
        {hasVehicle && (
          <label className="col-span-2 block space-y-1.5">
            <span className={LABEL}>
              도착 km<span className={HINT}>선택</span>
            </span>
            <input
              name="end_odometer_km"
              type="number"
              min={effectiveStart ?? 0}
              step={1}
              inputMode="numeric"
              value={endKm}
              onChange={(e) => setEndKm(e.currentTarget.value)}
              placeholder={effectiveStart !== null ? `${effectiveStart.toLocaleString()} 이상` : '계기판 누적 km'}
              className={INPUT}
            />
          </label>
        )}
      </div>

      {fixedStartKm !== null && (
        <p className="text-[13px] font-semibold text-blue-700">
          출발 km {startKm?.toLocaleString() ?? '미입력'} 에서 {fixedStartKm.toLocaleString()} 로 수정됩니다.
        </p>
      )}

      {hasVehicle && dist !== null && (
        <div className="flex items-center justify-between rounded-xl bg-emerald-50 px-3.5 py-2.5">
          <span className="text-xs font-medium text-emerald-700">이번 운행 주행거리</span>
          <span className="text-lg font-extrabold tracking-tight text-emerald-700">{dist.toLocaleString()} km</span>
        </div>
      )}

      {hasVehicle && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className={LABEL}>주유함</span>
            <button
              type="button"
              role="switch"
              aria-checked={refueled}
              onClick={() => setRefueled((v) => !v)}
              className={'relative h-[26px] w-11 rounded-full transition-colors ' + (refueled ? 'bg-slate-900' : 'bg-slate-300')}
            >
              <span
                className={
                  'absolute top-[3px] h-5 w-5 rounded-full bg-white transition-all ' + (refueled ? 'left-[21px]' : 'left-[3px]')
                }
              />
            </button>
            <input type="checkbox" name="refueled" checked={refueled} readOnly className="hidden" />
          </div>
          {refueled && (
            <div className="relative">
              <input name="refuel_amount_krw" type="number" min={0} step={1} inputMode="numeric" value={fuel} onChange={(e) => setFuel(e.currentTarget.value)} placeholder="주유 금액" className={INPUT + ' pr-10'} />
              <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-[13px] font-medium text-slate-400">원</span>
            </div>
          )}
        </div>
      )}

      {transport === '업무용' && (
        <label className="block space-y-1.5">
          <span className={LABEL}>
            반납 위치<span className={HINT}>선택</span>
          </span>
          <input name="return_location" maxLength={200} value={returnLocation} onChange={(e) => setReturnLocation(e.currentTarget.value)} placeholder="예: 본사 주차장 B2-3" className={INPUT} />
          <p className="text-xs text-slate-500">다음 운전자가 차량을 찾는 힌트입니다.</p>
        </label>
      )}

      <label className="block space-y-1.5">
        <span className={LABEL}>
          메모<span className={HINT}>선택</span>
        </span>
        <textarea name="notes" rows={3} maxLength={300} placeholder="현장 특이사항, 다음 사용자 참고 등" className={INPUT + ' resize-none'} />
      </label>

      <button
        type="submit"
        className="w-full rounded-[14px] bg-emerald-600 px-4 py-[15px] text-base font-bold text-white hover:bg-emerald-700 active:bg-emerald-800"
      >
        {transport === '업무용' ? '도착 기록 · 반납하기' : '도착 기록'}
      </button>
    </form>
  )
}
