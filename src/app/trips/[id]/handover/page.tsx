import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { hmKST, type TransportKind } from '@/lib/trips'
import type { CompanionCandidate } from '../../new/CompanionPicker'
import { HandoverForm } from './HandoverForm'

export default async function HandoverPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: meRow } = await supabase
    .from('employees')
    .select('id, company_id, permission, is_active')
    .eq('auth_user_id', user.id)
    .maybeSingle()
  const me = meRow as { id: string; company_id: string; permission: string; is_active: boolean } | null
  if (!me || !me.is_active) redirect('/?err=' + encodeURIComponent('계정이 활성 상태가 아닙니다'))

  const { data: tRow } = await supabase
    .from('vehicle_trips')
    .select('id, driver_employee_id, departed_at, returned_at, start_odometer_km, purpose, place, transport, vehicles(plate_number, name)')
    .eq('id', id)
    .maybeSingle()
  const trip = tRow as unknown as {
    id: string
    driver_employee_id: string
    departed_at: string
    returned_at: string | null
    start_odometer_km: number | null
    purpose: string | null
    place: string | null
    transport: TransportKind
    vehicles: { plate_number: string; name: string } | null
  } | null
  if (!trip) redirect('/trips?err=' + encodeURIComponent('외근 기록을 찾을 수 없습니다'))
  if (trip.returned_at) redirect('/trips?err=' + encodeURIComponent('이미 도착 처리된 외근입니다'))
  if (trip.transport !== '업무용') redirect('/trips?err=' + encodeURIComponent('업무용 차량만 운전자를 변경할 수 있습니다'))
  if (trip.driver_employee_id !== me.id && me.permission !== 'admin') {
    redirect('/trips?err=' + encodeURIComponent('현재 운전자만 운전자를 변경할 수 있습니다'))
  }

  const [employeesRes, companionsRes, busyRes] = await Promise.all([
    supabase
      .from('employees')
      .select('id, name, position, team, work_type')
      .eq('company_id', me.company_id)
      .eq('is_active', true)
      .is('resigned_at', null)
      .order('name'),
    supabase.from('vehicle_trip_companions').select('employee_id').eq('trip_id', trip.id),
    supabase.from('vehicle_trips').select('driver_employee_id').eq('company_id', me.company_id).is('returned_at', null),
  ])
  const employees = (employeesRes.data ?? []) as CompanionCandidate[]
  const companionIds = ((companionsRes.data ?? []) as { employee_id: string }[]).map((c) => c.employee_id)
  const busyIds = ((busyRes.data ?? []) as { driver_employee_id: string }[]).map((b) => b.driver_employee_id)
  const driverName = employees.find((e) => e.id === trip.driver_employee_id)?.name ?? '?'

  return (
    <main className="min-h-screen p-4 sm:p-6">
      <div className="mx-auto max-w-2xl space-y-4">
        <header>
          <Link href="/trips" className="inline-flex items-center gap-0.5 text-[13px] font-medium text-slate-500 hover:text-slate-900">
            <ChevronLeft className="h-4 w-4" />
            외근·차량
          </Link>
          <h1 className="mt-0.5 text-2xl font-bold tracking-[-0.03em] text-slate-900 dark:text-slate-100">운전자 변경</h1>
          <p className="mt-0.5 text-[13px] text-slate-500">
            지금까지의 외근은 끝나고, 같은 차량으로 새 운전자의 외근이 바로 시작됩니다.
          </p>
        </header>

        <section className="space-y-1 rounded-2xl bg-white p-[18px] shadow-sm ring-1 ring-slate-900/5 dark:bg-slate-900 dark:ring-slate-800">
          <p className="text-[17px] font-bold tracking-tight text-slate-900 dark:text-slate-100">
            {trip.vehicles ? `${trip.vehicles.plate_number} ${trip.vehicles.name}` : '업무용 차량'}
          </p>
          <p className="text-[13px] text-slate-600 dark:text-slate-400">
            지금 운전자 {driverName} · {hmKST(trip.departed_at)} 출발 · {trip.place ?? '—'}
          </p>
        </section>

        <HandoverForm
          tripId={trip.id}
          driverId={trip.driver_employee_id}
          startKm={trip.start_odometer_km}
          employees={employees}
          companionIds={companionIds}
          busyIds={busyIds}
        />
      </div>
    </main>
  )
}
