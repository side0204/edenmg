'use client'

import { useState } from 'react'
import { MAX_COMPANIONS } from '@/lib/trips'
import { handoverTrip } from '../../actions'
import { CompanionPicker, type CompanionCandidate } from '../../new/CompanionPicker'

const INPUT =
  'w-full rounded-xl bg-slate-50 px-3.5 py-3 text-base text-slate-900 shadow-[inset_0_0_0_1px_#e2e8f0] placeholder:text-slate-400 focus:outline-none focus:shadow-[inset_0_0_0_1.5px_#0f172a] dark:bg-slate-800 dark:text-slate-100'
const LABEL = 'block text-[13px] font-semibold tracking-tight text-slate-700 dark:text-slate-300'
const HINT = 'ml-1.5 font-medium text-slate-500'

export function HandoverForm({
  tripId,
  driverId,
  startKm,
  employees,
  companionIds,
  busyIds,
}: {
  tripId: string
  driverId: string
  startKm: number | null
  employees: CompanionCandidate[]
  companionIds: string[]
  busyIds: string[]
}) {
  const [newDriver, setNewDriver] = useState('')
  const [place, setPlace] = useState('회사 복귀')
  const [km, setKm] = useState('')
  // 지금 운전자와 동행인이 모두 같이 타는 것을 기본으로
  const [riders, setRiders] = useState<string[]>([driverId, ...companionIds])

  const riderIds = riders.filter((id) => id !== newDriver && employees.some((e) => e.id === id))
  const tooMany = riderIds.length > MAX_COMPANIONS

  return (
    <form
      action={handoverTrip}
      className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5 dark:bg-slate-900 dark:ring-slate-800"
    >
      <input type="hidden" name="trip_id" value={tripId} />

      <label className="block space-y-1.5">
        <span className={LABEL}>
          새 운전자 <span className="text-rose-600">*</span>
        </span>
        <select
          name="new_driver_id"
          required
          value={newDriver}
          onChange={(e) => setNewDriver(e.currentTarget.value)}
          className={INPUT}
        >
          <option value="">선택하세요</option>
          {employees
            .filter((e) => e.id !== driverId)
            .map((e) => {
              const busy = busyIds.includes(e.id)
              return (
                <option key={e.id} value={e.id} disabled={busy}>
                  {[e.name, e.position].filter(Boolean).join(' ')}
                  {busy ? ' (외근 중)' : ''}
                </option>
              )
            })}
        </select>
        <p className="text-xs text-slate-500">「외근 중」인 사람은 본인 외근을 먼저 도착 처리해야 고를 수 있습니다.</p>
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className={LABEL}>
            갈 곳 <span className="text-rose-600">*</span>
          </span>
          <input
            name="place"
            required
            maxLength={200}
            value={place}
            onChange={(e) => setPlace(e.currentTarget.value)}
            className={INPUT}
          />
        </label>
        <label className="block space-y-1.5">
          <span className={LABEL}>
            현재 km<span className={HINT}>선택</span>
          </span>
          <input
            name="odometer_km"
            type="number"
            min={startKm ?? 0}
            step={1}
            inputMode="numeric"
            value={km}
            onChange={(e) => setKm(e.currentTarget.value)}
            placeholder={startKm !== null ? `${startKm.toLocaleString()} 이상` : '계기판 누적 km'}
            className={INPUT}
          />
        </label>
      </div>

      <div className="space-y-1.5">
        <span className={LABEL}>함께 타는 사람</span>
        <p className="text-xs text-slate-500">현장에 남거나 따로 가는 사람은 이름을 눌러 빼세요.</p>
        <CompanionPicker candidates={employees.filter((e) => e.id !== newDriver)} value={riderIds} onChange={setRiders} />
        {tooMany && (
          <p role="alert" className="text-[13px] font-semibold text-rose-600">
            운전자를 빼고 최대 {MAX_COMPANIONS}명까지입니다. 이름을 눌러 빼 주세요.
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={tooMany}
        className="w-full rounded-[14px] bg-slate-900 px-4 py-[15px] text-base font-bold text-white hover:bg-slate-800 active:bg-slate-700 disabled:opacity-40"
      >
        운전자 변경하기
      </button>
    </form>
  )
}
