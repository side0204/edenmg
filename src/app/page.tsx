import React from 'react'
import Link from 'next/link'
import {
  Bell,
  Clock,
  ClipboardCheck,
  Hammer,
  Settings,
  Settings2,
  FileText,
  CalendarDays,
  Package,
  BookOpen,
  MapPin,
  Plus,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/server'
import { LEAVE_TYPE_LABEL, formatPeriod, type LeaveType } from '@/lib/leave'
import {
  calcLeaveUsage,
  calcRemaining,
  currentPeriodSeq,
  formatLeaveDays,
  formatPeriodRange,
  legalGrantForYear,
  periodDates,
  periodLabel,
} from '@/lib/annual-leave'
import {
  isCardVisible,
  resolveHomeCardPrefs,
  type HomeCardId,
} from '@/lib/home-cards'
import { signOut } from './login/actions'
import TripHomeCard from './TripHomeCard'
import { vehicleParts } from '@/lib/trips'
import TodayWorksCard, {
  type ActiveCheckRow,
  type ClosedCheckRow,
  type PendingWorkRow,
} from './TodayWorksCard'

type Permission = 'worker' | 'team_member' | 'team_leader' | 'admin'

function todayInSeoul(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date())
}

function fmtHourMin(iso: string): string {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso))
}

export default async function Home() {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  // proxy.ts 가 비로그인 사용자를 /login 으로 보내지만 방어적으로 한 번 더.
  if (!user) {
    return null
  }

  const { data } = await supabase
    .from('employees')
    .select(
      'id, name, permission, position, team, work_type, can_manage_stock, workplace_type, hire_date, home_card_prefs, is_active, accepted_at, resigned_at, company_id, companies(name)',
    )
    .eq('auth_user_id', user.id)
    .maybeSingle()

  const employee = data as
    | {
        id: string
        name: string
        permission: Permission
        position: string | null
        team: string | null
        work_type: string | null
        can_manage_stock: boolean
        workplace_type: '본사' | '현장' | string | null
        hire_date: string | null
        home_card_prefs: unknown
        is_active: boolean
        accepted_at: string | null
        resigned_at: string | null
        company_id: string
        companies: { name: string } | null
      }
    | null

  if (!employee) {
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-8 text-center space-y-4">
          <h1 className="text-xl font-bold text-slate-900">계정이 회사에 연결되지 않았습니다</h1>
          <p className="text-sm text-slate-600">
            가입 처리가 끝나지 않았습니다. 관리자에게 문의해주세요.
          </p>
          <p className="text-xs text-slate-400 break-all">{user.email}</p>
          <form action={signOut}>
            <button className="w-full rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
              로그아웃
            </button>
          </form>
        </div>
      </main>
    )
  }

  if (!employee.is_active) {
    // 가입 직후엔 accepted_at = null. 관리자 승인 시 채워짐.
    // 퇴사 처리됐으면 resigned_at 에 날짜 — 메시지 분기.
    const isResigned = !!employee.resigned_at
    const isFirstApproval = !employee.accepted_at && !isResigned
    return (
      <main className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-8 text-center space-y-4">
          <h1 className="text-xl font-bold text-slate-900">
            {isResigned
              ? '퇴사 처리된 계정입니다'
              : isFirstApproval
                ? '관리자 승인 대기 중'
                : '비활성화된 계정입니다'}
          </h1>
          <p className="text-sm text-slate-600">
            {isResigned
              ? `퇴사일: ${employee.resigned_at}. 재입사 처리가 필요하면 관리자에게 문의해주세요.`
              : isFirstApproval
                ? '관리자가 가입 신청을 검토하고 권한을 부여하면 사용할 수 있습니다.'
                : '관리자에게 문의해주세요.'}
          </p>
          <form action={signOut}>
            <button className="w-full rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">
              로그아웃
            </button>
          </form>
        </div>
      </main>
    )
  }

  const isAdmin = employee.permission === 'admin'
  const isFieldWorker = employee.workplace_type === '현장'

  // ===== 거대 병렬 배치 — 홈 카드 데이터 13건 한꺼번에 ===================
  // 진입 페이지라 직렬 13 쿼리가 가장 큰 병목. 의존성 없는 것들을 모두 동시 발사.
  // 의존성 있는 2건(sites, leave employees) 만 뒤에 작은 2차 배치로 처리.
  const workDate = todayInSeoul()
  const isStockManager = isAdmin || employee.can_manage_stock
  const canApprove = employee.permission !== 'worker'
  const annualCurrentSeq = employee.hire_date ? currentPeriodSeq(employee.hire_date) : null
  const NEW_ASSIGNMENT_DAYS = 3
  const newCutoff = new Date(
    new Date().getTime() - NEW_ASSIGNMENT_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString()

  const [
    todayAttRes,
    vehiclesRes,
    activeTripsRes,
    myAssignsRes,
    todayChecksRes,
    myHoldingsCountRes,
    stockApprovalsCountRes,
    annualBalanceRes,
    annualPendingRes,
    approvalsCountRes,
    myPendingCountRes,
    todayLeavesRes,
    relocationRes,
  ] = await Promise.all([
    supabase
      .from('attendances')
      .select('check_in_at, check_out_at, site_id')
      .eq('employee_id', employee.id)
      .eq('work_date', workDate)
      .maybeSingle(),
    supabase
      .from('vehicles')
      .select('id, plate_number, name, is_active')
      .eq('company_id', employee.company_id)
      .is('retired_at', null)
      .order('is_active', { ascending: false })
      .order('plate_number'),
    supabase
      .from('vehicle_trips')
      .select(
        'id, vehicle_id, departed_at, expected_arrival_at, driver_employee_id, start_odometer_km, purpose, place, transport, personal_plate, other_note, employees!driver_employee_id(name)',
      )
      .eq('company_id', employee.company_id)
      .is('returned_at', null),
    supabase
      .from('work_assignments')
      .select(
        'work_id, created_at, works!inner(id, name, category, subcategory, status, order_id, company_id)',
      )
      .eq('employee_id', employee.id)
      .not('confirmed_at', 'is', null),
    supabase
      .from('work_daily_checks')
      .select('id, work_id, decision, created_at, closed_at')
      .eq('employee_id', employee.id)
      .eq('check_date', workDate),
    supabase
      .from('worker_holdings')
      .select('id', { count: 'exact', head: true })
      .eq('employee_id', employee.id)
      .gt('quantity_remaining', 0),
    isStockManager
      ? supabase
          .from('daily_report_materials')
          .select('id', { count: 'exact', head: true })
          .eq('approval_status', '대기')
      : Promise.resolve({ count: 0 as number | null }),
    annualCurrentSeq !== null
      ? supabase
          .from('annual_leave_balances')
          .select('granted, used, period_start, period_end, period_seq')
          .eq('employee_id', employee.id)
          .eq('period_seq', annualCurrentSeq)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    annualCurrentSeq !== null
      ? supabase
          .from('leave_requests')
          .select('type, start_date, end_date')
          .eq('employee_id', employee.id)
          .eq('status', '대기')
      : Promise.resolve({ data: [] as unknown[] }),
    canApprove
      ? isAdmin
        ? supabase
            .from('leave_requests')
            .select('*', { count: 'exact', head: true })
            .eq('company_id', employee.company_id)
            .eq('status', '대기')
            .not('pending_stage', 'is', null)
        : supabase
            .from('leave_requests')
            .select('*', { count: 'exact', head: true })
            .eq('assigned_foreman_id', employee.id)
            .eq('pending_stage', 'foreman')
            .eq('status', '대기')
      : Promise.resolve({ count: 0 as number | null }),
    supabase
      .from('leave_requests')
      .select('*', { count: 'exact', head: true })
      .eq('employee_id', employee.id)
      .eq('status', '대기'),
    supabase
      .from('leave_requests')
      .select(
        'id, employee_id, type, start_date, end_date, start_time, end_time, substitute_employee_id',
      )
      .eq('company_id', employee.company_id)
      .eq('status', '승인')
      .neq('type', '외근')
      .lte('start_date', workDate)
      .gte('end_date', workDate)
      .order('start_date', { ascending: true }),
    supabase
      .from('relocation_projects')
      .select('category')
      .eq('company_id', employee.company_id)
      .neq('status', '완료')
      .limit(2000),
  ])

  // === 오늘 근태 ===
  const today = todayAttRes.data as
    | { check_in_at: string | null; check_out_at: string | null; site_id: string | null }
    | null
  const checkedIn = !!today?.check_in_at
  const checkedOut = !!today?.check_out_at

  type VehicleRow = { id: string; plate_number: string; name: string; is_active: boolean }
  type EmbeddedEmployee = { name: string } | { name: string }[] | null
  type ActiveTrip = {
    id: string
    vehicle_id: string | null
    departed_at: string
    expected_arrival_at: string | null
    driver_employee_id: string
    start_odometer_km: number | null
    purpose: string | null
    place: string | null
    transport: '업무용' | '자차' | '기타'
    personal_plate: string | null
    other_note: string | null
    employees: EmbeddedEmployee
  }
  const pickEmbeddedName = (emp: EmbeddedEmployee): string | null => {
    if (!emp) return null
    if (Array.isArray(emp)) return emp[0]?.name ?? null
    return emp.name ?? null
  }
  const vehicles = (vehiclesRes.data ?? []) as VehicleRow[]
  const activeTrips = (activeTripsRes.data ?? []) as unknown as ActiveTrip[]
  const tripByVehicleId = new Map(activeTrips.filter((t) => t.vehicle_id).map((t) => [t.vehicle_id as string, t]))

  // ===== 내 작업 (배정자 알림용) =====
  type MyAssignJoined = {
    work_id: string
    created_at: string
    works: {
      id: string
      name: string
      category: string
      subcategory: string | null
      status: '예정' | '진행중' | '완료' | '취소' | string
      order_id: string | null
      company_id: string
    }
  }
  const myAssigns = ((myAssignsRes.data ?? []) as unknown) as MyAssignJoined[]
  const myAssignsByWork = new Map<string, MyAssignJoined>()
  for (const a of myAssigns) {
    const prev = myAssignsByWork.get(a.work_id)
    if (!prev || prev.created_at < a.created_at) myAssignsByWork.set(a.work_id, a)
  }
  const myWorkCount = myAssignsByWork.size
  const myNewAssignmentCount = Array.from(myAssignsByWork.values()).filter(
    (a) => a.created_at >= newCutoff,
  ).length

  // ===== 오늘 작업 체크 (work_daily_checks) =====
  type TodayCheck = {
    id: string
    work_id: string
    decision: '진행중' | '완료' | '이월'
    created_at: string
    closed_at: string | null
  }
  const todayChecks = (todayChecksRes.data ?? []) as TodayCheck[]
  const todayCheckByWork = new Map<string, TodayCheck>()
  for (const c of todayChecks) todayCheckByWork.set(c.work_id, c)

  const activeCheckRows: ActiveCheckRow[] = []
  const closedCheckRows: ClosedCheckRow[] = []
  const pendingWorkRows: PendingWorkRow[] = []

  for (const a of myAssignsByWork.values()) {
    const w = a.works
    if (w.company_id !== employee.company_id) continue
    const check = todayCheckByWork.get(w.id)
    if (check) {
      if (check.decision === '진행중') {
        activeCheckRows.push({
          checkId: check.id,
          workId: w.id,
          workName: w.name,
          workCategory: w.category,
          workSubcategory: w.subcategory,
          orderId: w.order_id,
          createdAt: check.created_at,
        })
      } else {
        closedCheckRows.push({
          checkId: check.id,
          workId: w.id,
          workName: w.name,
          decision: check.decision,
          closedAt: check.closed_at,
        })
      }
    } else if (w.status !== '완료' && w.status !== '취소') {
      pendingWorkRows.push({
        workId: w.id,
        name: w.name,
        category: w.category,
        subcategory: w.subcategory,
        status: w.status,
        orderId: w.order_id,
      })
    }
  }
  activeCheckRows.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  pendingWorkRows.sort((a, b) => a.name.localeCompare(b.name))

  // ===== 내 자재 / 자재 사용 승인 대기 ===
  const myHoldingsCount = myHoldingsCountRes.count ?? 0
  const stockApprovalsPendingCount = isStockManager
    ? (stockApprovalsCountRes.count ?? 0)
    : 0

  // ===== 일정 변경 요청 대기 (owner 2026-05-26) ===
  //   본인이 담당자(works.assignee_employee_id)인 작업의 pending 요청 수.
  let myPendingScheduleChanges = 0
  {
    const { data: myAssigneeWorks } = await supabase
      .from('works')
      .select('id')
      .eq('company_id', employee.company_id)
      .eq('assignee_employee_id', employee.id)
    const ids = ((myAssigneeWorks ?? []) as { id: string }[]).map((r) => r.id)
    if (ids.length > 0) {
      const { count } = await supabase
        .from('work_schedule_change_requests')
        .select('id', { count: 'exact', head: true })
        .in('work_id', ids)
        .eq('status', 'pending')
      myPendingScheduleChanges = count ?? 0
    }
  }

  // ===== 연차 잔여 (현재 회차) + 대기 신청 합계 + 다음 회차 미리보기 =====
  let annualBalance: {
    granted: number
    used: number
    remaining: number
    period_start: string
    period_end: string
    period_seq: number
  } | null = null
  if (annualCurrentSeq !== null && annualBalanceRes.data) {
    const b = annualBalanceRes.data as {
      granted: number
      used: number
      period_start: string
      period_end: string
      period_seq: number
    }
    annualBalance = {
      granted: b.granted,
      used: b.used,
      remaining: calcRemaining(b.granted, b.used),
      period_start: b.period_start,
      period_end: b.period_end,
      period_seq: b.period_seq,
    }
  }
  let annualPendingUsage = 0
  if (annualCurrentSeq !== null) {
    type PR = { type: LeaveType; start_date: string; end_date: string }
    for (const p of (annualPendingRes.data ?? []) as PR[]) {
      annualPendingUsage += calcLeaveUsage(p.type, p.start_date, p.end_date)
    }
  }
  let nextAnnualPeriod: { seq: number; start: string; end: string; granted: number } | null = null
  if (employee.hire_date && annualCurrentSeq !== null) {
    const nextSeq = annualCurrentSeq + 1
    const { start, end } = periodDates(employee.hire_date, nextSeq)
    nextAnnualPeriod = { seq: nextSeq, start, end, granted: legalGrantForYear(nextSeq) }
  }

  // ===== 결재 / 내 대기 신청 =====
  const approvalsPendingCount = canApprove ? (approvalsCountRes.count ?? 0) : 0
  const myPendingCount = myPendingCountRes.count ?? 0

  // ===== 휴가·외근 현황 =====
  type LeaveRow = {
    id: string
    employee_id: string
    type: LeaveType
    start_date: string
    end_date: string
    start_time: string | null
    end_time: string | null
    substitute_employee_id: string | null
  }
  const todayLeaves = (todayLeavesRes.data ?? []) as LeaveRow[]
  const leavePersonIds = Array.from(
    new Set(
      todayLeaves
        .flatMap((l) => [l.employee_id, l.substitute_employee_id])
        .filter((v): v is string => !!v),
    ),
  )

  // ===== 2차 배치 (1차 결과에 의존) — 현장명 + 휴가 인원명 + 외근 동행인 병렬 =====
  const [siteRes, leavePersonsRes, companionsRes] = await Promise.all([
    today?.site_id
      ? supabase.from('sites').select('name').eq('id', today.site_id).maybeSingle()
      : Promise.resolve({ data: null }),
    leavePersonIds.length > 0
      ? supabase.from('employees').select('id, name').in('id', leavePersonIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    activeTrips.length > 0
      ? supabase
          .from('vehicle_trip_companions')
          .select('trip_id, employee_id, employees(name)')
          .in(
            'trip_id',
            activeTrips.map((t) => t.id),
          )
      : Promise.resolve({ data: [] as unknown[] }),
  ])
  const todaySiteName: string | null =
    siteRes.data && typeof siteRes.data === 'object' && 'name' in siteRes.data
      ? ((siteRes.data as { name: string }).name ?? null)
      : null
  const leaveNameById = new Map<string, string>()
  for (const p of (leavePersonsRes.data ?? []) as { id: string; name: string }[]) {
    leaveNameById.set(p.id, p.name)
  }

  // 사용자 prefs 적용 — 카드 순서 + 표시 여부
  const prefs = resolveHomeCardPrefs(employee.home_card_prefs)

  // 각 카드를 한 곳에 등록. 조건(권한·데이터 없음 등)으로 null 인 카드는 자동 제외.
  const cards: Partial<Record<HomeCardId, React.ReactNode>> = {
    attendance: (
      <section className="rounded-2xl bg-white shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 p-6 space-y-4">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-700 tracking-tight dark:text-slate-300">
          <Clock className="h-5 w-5 text-slate-400" />
          오늘 근태
        </h2>
        {checkedIn && (
          <div className="text-base space-y-1">
            <p className="text-slate-900">
              <span className="font-semibold">{fmtHourMin(today!.check_in_at!)}</span> 출근
              {todaySiteName && <span className="text-slate-500"> · {todaySiteName}</span>}
            </p>
            {checkedOut && (
              <p className="text-slate-900">
                <span className="font-semibold">{fmtHourMin(today!.check_out_at!)}</span> 퇴근
              </p>
            )}
          </div>
        )}
        <Link
          href="/attendance"
          className={
            checkedOut
              ? 'block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-700 text-center'
              : checkedIn
                ? 'block rounded-xl bg-slate-900 hover:bg-slate-800 active:bg-slate-700 px-4 py-4 text-lg font-bold text-white text-center'
                : 'block rounded-xl bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 px-4 py-4 text-lg font-bold text-white text-center'
          }
        >
          {checkedOut ? '근무 마감 — 기록 보기' : checkedIn ? '퇴근하기 →' : '출근하기 →'}
        </Link>
      </section>
    ),

    today_works:
      pendingWorkRows.length + activeCheckRows.length + closedCheckRows.length > 0 ? (
        <TodayWorksCard
          pendingWorks={pendingWorkRows}
          activeChecks={activeCheckRows}
          closedChecks={closedCheckRows}
        />
      ) : undefined,

    vehicles: (() => {
      type CompanionRow = { trip_id: string; employee_id: string; employees: EmbeddedEmployee }
      const companionsByTrip = new Map<string, { id: string; name: string }[]>()
      for (const c of ((companionsRes.data ?? []) as unknown) as CompanionRow[]) {
        const arr = companionsByTrip.get(c.trip_id) ?? []
        arr.push({ id: c.employee_id, name: pickEmbeddedName(c.employees) ?? '?' })
        companionsByTrip.set(c.trip_id, arr)
      }
      const vehicleLabel = (id: string | null) => {
        const v = id ? vehicles.find((x) => x.id === id) ?? null : null
        return v ? `${v.plate_number} ${v.name}` : null
      }
      const toRow = (t: ActiveTrip) => ({
        id: t.id,
        driverId: t.driver_employee_id,
        driverName: pickEmbeddedName(t.employees) ?? '?',
        purpose: t.purpose,
        place: t.place,
        departedAt: t.departed_at,
        expectedArrivalAt: t.expected_arrival_at,
        transport: t.transport,
        transportLabel:
          t.transport === '업무용'
            ? vehicleLabel(t.vehicle_id) ?? '업무용'
            : t.transport === '자차'
              ? t.personal_plate ?? '자차'
              : t.other_note ?? '기타',
        vehicle: vehicleParts({ ...t, vehicle: vehicles.find((x) => x.id === t.vehicle_id) }),
        companions: (companionsByTrip.get(t.id) ?? []).map((c) => c.name),
        isMine: t.driver_employee_id === employee.id,
        isRiding: (companionsByTrip.get(t.id) ?? []).some((c) => c.id === employee.id),
      })
      const idleVehicles = vehicles.filter((v) => v.is_active && !tripByVehicleId.has(v.id))
      return (
        <TripHomeCard
          trips={activeTrips.map(toRow)}
          vehicleTotal={vehicles.filter((v) => v.is_active).length}
          vehicleInUse={vehicles.filter((v) => v.is_active && tripByVehicleId.has(v.id)).length}
          idleLabel={idleVehicles.map((v) => v.plate_number).slice(0, 2).join(' · ') || null}
        />
      )
    })(),

    my_materials:
      (myHoldingsCount ?? 0) > 0 ? (
        <section className="rounded-2xl bg-white shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 p-6 space-y-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-700 tracking-tight dark:text-slate-300">
            <Package className="h-5 w-5 text-slate-400" />
            내 자재
            <span className="ml-auto inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold px-2 py-0.5">
              {myHoldingsCount}건
            </span>
          </h2>
          <Link
            href="/stock/my"
            className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100 text-center"
          >
            보유 자재 보기 →
          </Link>
        </section>
      ) : undefined,

    stock_approvals:
      isStockManager && stockApprovalsPendingCount > 0 ? (
        <section className="rounded-2xl bg-amber-50 border border-amber-300 dark:bg-amber-900/20 dark:border-amber-800 p-6 space-y-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-amber-800 tracking-tight dark:text-amber-200">
            <Package className="h-5 w-5" />
            자재 사용 승인 대기
            <span className="ml-auto inline-flex items-center rounded-full bg-amber-200 text-amber-900 text-xs font-bold px-2 py-0.5">
              {stockApprovalsPendingCount}건
            </span>
          </h2>
          <Link
            href="/stock/approvals"
            className="block rounded-lg bg-amber-600 hover:bg-amber-700 px-4 py-3 text-base font-bold text-white text-center"
          >
            승인하러 가기 →
          </Link>
        </section>
      ) : undefined,

    my_works:
      myWorkCount > 0 ? (
        <section className="rounded-2xl bg-white shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 p-6 space-y-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-700 tracking-tight dark:text-slate-300">
            <Hammer className="h-5 w-5 text-slate-400" />
            내 작업 진행 목록
            {myNewAssignmentCount > 0 && (
              <span className="ml-auto inline-flex items-center gap-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-bold px-2 py-0.5">
                <Bell className="h-3 w-3" />
                신규 {myNewAssignmentCount}
              </span>
            )}
          </h2>
          <Link
            href="/works?mine=1"
            className="flex items-center justify-between rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
          >
            <span>
              배정된 작업 {myWorkCount}건
              {myNewAssignmentCount > 0 && (
                <span className="ml-1.5 text-xs font-normal text-amber-700">
                  (최근 {NEW_ASSIGNMENT_DAYS}일 신규 {myNewAssignmentCount}건)
                </span>
              )}
            </span>
            <span className="text-sm text-slate-400">→</span>
          </Link>
          <p className="text-[11px] text-slate-500">
            카드 탭 시 바로 일보 작성. 신규 배정은 호박색 「신규」 배지로 강조됩니다.
          </p>
        </section>
      ) : undefined,

    // 일정 변경 요청 대기 (owner 2026-05-26) — 본인이 담당자인 작업의 pending 요청.
    schedule_changes:
      myPendingScheduleChanges > 0 ? (
        <section className="rounded-2xl bg-amber-50 border border-amber-300 dark:bg-amber-900/20 dark:border-amber-800 p-6 space-y-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-amber-800 tracking-tight dark:text-amber-200">
            <Bell className="h-5 w-5" />
            일정 변경 요청 대기
            <span className="ml-auto inline-flex items-center rounded-full bg-amber-200 text-amber-900 text-xs font-bold px-2 py-0.5">
              {myPendingScheduleChanges}건
            </span>
          </h2>
          <Link
            href="/works/schedule"
            className="block rounded-lg bg-amber-600 hover:bg-amber-700 px-4 py-3 text-base font-bold text-white text-center"
          >
            작업 캘린더에서 확인하기 →
          </Link>
        </section>
      ) : undefined,

    approvals: !isFieldWorker ? (
      <section className="rounded-2xl bg-white shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 p-6 space-y-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-700 tracking-tight dark:text-slate-300">
          <ClipboardCheck className="h-5 w-5 text-slate-400" />
          결재
        </h2>
        <Link
          href="/requests"
          className="flex items-center justify-between rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          <span>내 신청 (휴가·외근 등)</span>
          {(myPendingCount ?? 0) > 0 && (
            <span className="rounded-full bg-amber-100 text-amber-800 text-xs font-bold px-2 py-0.5">
              대기 {myPendingCount}
            </span>
          )}
        </Link>
        {canApprove && (
          <Link
            href="/approvals"
            className="flex items-center justify-between rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
          >
            <span>결재함</span>
            {approvalsPendingCount > 0 && (
              <span className="rounded-full bg-red-600 text-white text-xs font-bold px-2 py-0.5">
                {approvalsPendingCount}
              </span>
            )}
          </Link>
        )}
      </section>
    ) : undefined,

    annual_leave: annualBalance ? (
      <section className="rounded-2xl bg-white shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 p-6 space-y-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-700 tracking-tight dark:text-slate-300">
          <CalendarDays className="h-5 w-5 text-slate-400" />
          내 연차 잔여
          <span
            className={
              'ml-auto inline-flex items-center rounded-full text-sm font-bold px-3 py-0.5 ' +
              (annualBalance.remaining < 0
                ? 'bg-rose-100 text-rose-700'
                : 'bg-emerald-100 text-emerald-800')
            }
          >
            {formatLeaveDays(annualBalance.remaining)}
          </span>
        </h2>
        <p className="text-xs text-slate-600">
          {periodLabel(annualBalance.period_seq)}{' '}
          <span className="tabular-nums text-slate-700">
            ({formatPeriodRange(annualBalance.period_start, annualBalance.period_end)})
          </span>
        </p>
        <p className="text-xs text-slate-500">
          부여 <span className="font-semibold text-slate-700">{formatLeaveDays(annualBalance.granted)}</span> · 사용{' '}
          <span className="font-semibold text-slate-700">{formatLeaveDays(annualBalance.used)}</span>
          {annualBalance.remaining < 0 && (
            <span className="ml-1.5 font-medium text-rose-600">· 한도 초과</span>
          )}
        </p>
        {annualPendingUsage > 0 && (
          <p className="rounded-md bg-amber-50 border border-amber-200 px-2 py-1.5 text-[11px] font-medium text-amber-800">
            대기 중 신청 {formatLeaveDays(annualPendingUsage)} · 승인 시{' '}
            <span
              className={
                'font-bold tabular-nums ' +
                (annualBalance.remaining - annualPendingUsage < 0
                  ? 'text-rose-700'
                  : 'text-amber-900')
              }
            >
              {formatLeaveDays(
                Number((annualBalance.remaining - annualPendingUsage).toFixed(2)),
              )}
            </span>
          </p>
        )}
        {nextAnnualPeriod && (
          <p className="rounded-md bg-blue-50 border border-blue-200 px-2 py-1.5 text-[11px] text-blue-800">
            <span className="font-semibold">{periodLabel(nextAnnualPeriod.seq)}</span> 시작 시{' '}
            <span className="font-bold tabular-nums">{formatLeaveDays(nextAnnualPeriod.granted)}</span> 부여 예정 ·{' '}
            <span className="tabular-nums">
              {formatPeriodRange(nextAnnualPeriod.start, nextAnnualPeriod.end)}
            </span>
          </p>
        )}
        <Link
          href="/my-leaves"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-2 text-sm font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100 text-center"
        >
          전체 이력 보기 →
        </Link>
      </section>
    ) : undefined,

    leaves: (
      <section className="rounded-2xl bg-white shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 p-6 space-y-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-700 tracking-tight dark:text-slate-300">
          <CalendarDays className="h-5 w-5 text-slate-400" />
          휴가 현황
          <span className="ml-auto text-xs font-normal text-slate-400">오늘</span>
        </h2>
        {todayLeaves.length === 0 ? (
          <p className="rounded-lg bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
            오늘 휴가 중인 직원이 없습니다.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {todayLeaves.map((l) => (
              <li key={l.id} className="px-3 py-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-slate-900">
                      <span className="font-semibold">
                        {leaveNameById.get(l.employee_id) ?? '?'}
                      </span>
                      <span className="ml-1.5 text-slate-500">
                        · {LEAVE_TYPE_LABEL[l.type]}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {formatPeriod(l.start_date, l.end_date, l.start_time, l.end_time)}
                    </p>
                    {l.substitute_employee_id && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        대무: {leaveNameById.get(l.substitute_employee_id) ?? '?'}
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold px-2 py-0.5">
                    진행 중
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Link
          href="/leaves"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100 text-center"
        >
          이번 달 전체 보기 →
        </Link>
      </section>
    ),

    relocation: (() => {
      const counts: Record<string, number> = { 청약: 0, 계획: 0, 지장이설: 0 }
      for (const r of (relocationRes.data ?? []) as { category: string }[]) {
        counts[r.category] = (counts[r.category] ?? 0) + 1
      }
      return (
        <section className="rounded-2xl bg-white shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 p-6 space-y-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-700 tracking-tight dark:text-slate-300">
            <MapPin className="h-5 w-5 text-slate-400" />
            공사 설계
            <span className="ml-auto text-xs font-normal text-slate-400">진행 중</span>
          </h2>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['청약', 'subscription'],
                ['계획', 'planning'],
                ['지장이설', 'relocation'],
              ] as const
            ).map(([label, slug]) => (
              <Link
                key={slug}
                href={`/relocation/category/${slug}`}
                className="rounded-xl bg-slate-50 px-3 py-2.5 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                <p className="text-[11px] text-slate-500">{label}</p>
                <p className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">{counts[label] ?? 0}</p>
              </Link>
            ))}
          </div>
          <Link
            href="/relocation/new?cat=subscription"
            className="flex items-center justify-center gap-1 rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
          >
            <Plus className="h-4 w-4" />
            프로젝트 생성
          </Link>
        </section>
      )
    })(),

    admin: isAdmin ? (
      <section className="rounded-2xl bg-white shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 p-6 space-y-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-700 tracking-tight dark:text-slate-300">
          <Settings className="h-5 w-5 text-slate-400" />
          관리
        </h2>
        <Link
          href="/admin/employees"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          직원 관리 →
        </Link>
        <Link
          href="/admin/activity"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          접속 현황 · 로그 →
        </Link>
        <Link
          href="/admin/sites"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          현장 관리 →
        </Link>
        <Link
          href="/admin/materials"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          자재 마스터 →
        </Link>
        <Link
          href="/admin/cables"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          케이블 마스터 →
        </Link>
        <Link
          href="/admin/facilities"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          함체·국사 마스터 →
        </Link>
        <Link
          href="/stock"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          자재 입출고 →
        </Link>
        <Link
          href="/admin/annual-leaves"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          연차 관리 →
        </Link>
        <Link
          href="/admin/reports"
          className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
        >
          월별 리포트 →
        </Link>
      </section>
    ) : undefined,

    reports:
      !isAdmin && employee.permission === 'team_leader' ? (
        <section className="rounded-2xl bg-white shadow-sm border border-slate-200 dark:bg-slate-900 dark:border-slate-800 p-6 space-y-3">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-700 tracking-tight dark:text-slate-300">
            <FileText className="h-5 w-5 text-slate-400" />
            리포트
          </h2>
          <Link
            href="/admin/reports"
            className="block rounded-lg border border-slate-200 hover:border-slate-900 px-4 py-3 text-base font-medium text-slate-900 dark:border-slate-800 dark:hover:border-slate-100 dark:text-slate-100"
          >
            내 현장 월별 리포트 →
          </Link>
        </section>
      ) : undefined,

  }

  const visibleCardIds = prefs.order.filter(
    (id) => isCardVisible(prefs, id) && cards[id] != null,
  )

  return (
    <main className="min-h-screen p-4 sm:p-6">
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm text-slate-600 dark:text-slate-400">{employee.companies?.name ?? '회사 미지정'}</p>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight dark:text-slate-100">
              {employee.name}님 반갑습니다.
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/settings"
              aria-label="설정"
              className="inline-flex items-center rounded-lg border border-slate-300 px-2.5 py-2 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Settings2 className="h-4 w-4" />
            </Link>
            <Link
              href="/help"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <BookOpen className="h-4 w-4" />
              사용법
            </Link>
            <form action={signOut}>
              <button className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800">
                로그아웃
              </button>
            </form>
          </div>
        </header>

        {visibleCardIds.length === 0 ? (
          <section className="rounded-2xl bg-amber-50 border border-amber-200 p-6 text-center space-y-3">
            <p className="text-sm font-medium text-amber-800">
              표시할 카드가 없습니다. 홈 화면 설정에서 카드를 켜주세요.
            </p>
            <Link
              href="/settings/home"
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700"
            >
              <Settings2 className="h-4 w-4" />홈 화면 설정 →
            </Link>
          </section>
        ) : (
          visibleCardIds.map((id) => (
            <React.Fragment key={id}>{cards[id]}</React.Fragment>
          ))
        )}

        <p className="text-center text-xs text-slate-400">
          v0.1 · 사내 베타
          <span className="mx-1.5">·</span>
          © {new Date().getFullYear()} 최경열
        </p>
      </div>
    </main>
  )
}
