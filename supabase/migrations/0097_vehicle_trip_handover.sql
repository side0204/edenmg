-- =====================================================================
-- edenMG  외근 중 운전자 변경 (업무용 차량)
-- Migration 0097 — vehicle_trip_handover RPC
--
-- 실행 방법
--   Supabase Dashboard → SQL Editor → New query → 전체 복사·붙여넣기 → Run
--
-- 멱등(여러 번 실행 가능). 0095 · 0096 이 먼저 실행돼 있어야 한다.
--
-- 동작: 지금 외근을 현재 시각으로 끝내고, 같은 차량으로 새 운전자의 외근을 시작한다.
--   - 두 기록이 한 번에 저장되거나 전부 취소된다.
--   - 실행은 현재 운전자 OR admin. 새 운전자는 같은 회사의 활성 직원이며 진행 중 외근이 없어야 한다.
--   - vehicle_trips INSERT 는 본인 행만 허용(RLS)이라 security definer 로 처리.
-- =====================================================================

create or replace function public.vehicle_trip_handover(
  _trip_id        uuid,
  _new_driver_id  uuid,
  _place          text,
  _odometer_km    integer default null,
  _companion_ids  uuid[]  default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me          public.employees;
  v_trip        public.vehicle_trips;
  v_new_name    text;
  v_place       text := btrim(coalesce(_place, ''));
  v_companions  uuid[];
  v_now         timestamptz := now();
  v_new_id      uuid;
begin
  select * into v_me from public.current_employee();
  if v_me.id is null then
    raise exception '권한이 없습니다.' using errcode = '42501';
  end if;

  select * into v_trip from public.vehicle_trips
   where id = _trip_id and company_id = v_me.company_id
   for update;
  if not found then
    raise exception '외근 기록을 찾을 수 없습니다.';
  end if;
  if v_trip.driver_employee_id <> v_me.id and v_me.permission <> 'admin' then
    raise exception '현재 운전자만 운전자를 변경할 수 있습니다.' using errcode = '42501';
  end if;
  if v_trip.returned_at is not null then
    raise exception '이미 도착 처리된 외근입니다.';
  end if;
  if v_trip.transport <> '업무용' then
    raise exception '업무용 차량만 운전자를 변경할 수 있습니다.';
  end if;
  if v_trip.departed_at > v_now then
    raise exception '출발시간이 지금보다 늦게 기록되어 있습니다. 「도착 · 반납하기」에서 출발시간을 고쳐 반납한 뒤, 새 운전자가 외근을 시작해 주세요.';
  end if;

  if v_place = '' or length(v_place) > 200 then
    raise exception '갈 곳을 200자 이하로 입력하세요.';
  end if;
  if _odometer_km < 0 then
    raise exception '현재 km 는 0 이상이어야 합니다.';
  end if;
  if _odometer_km < v_trip.start_odometer_km then
    raise exception '현재 km 는 출발 km(%) 이상이어야 합니다.', v_trip.start_odometer_km;
  end if;

  if _new_driver_id = v_trip.driver_employee_id then
    raise exception '지금 운전자와 다른 사람을 고르세요.';
  end if;
  select name into v_new_name from public.employees
   where id = _new_driver_id and company_id = v_me.company_id
     and is_active and resigned_at is null;
  if not found then
    raise exception '새 운전자를 선택하세요.';
  end if;
  if exists (
    select 1 from public.vehicle_trips
     where driver_employee_id = _new_driver_id and returned_at is null
  ) then
    raise exception '% 님은 진행 중인 외근이 있습니다. 먼저 그 외근을 도착 처리해 주세요.', v_new_name;
  end if;

  select coalesce(array_agg(distinct c), '{}') into v_companions
    from unnest(coalesce(_companion_ids, '{}')) as c
   where c is not null and c <> _new_driver_id;
  if cardinality(v_companions) > 4 then
    raise exception '함께 타는 사람은 최대 4명까지입니다.';
  end if;
  if (select count(*) from public.employees
       where id = any (v_companions) and company_id = v_me.company_id
         and is_active and resigned_at is null) <> cardinality(v_companions) then
    raise exception '함께 타는 사람 중 선택할 수 없는 직원이 있습니다.';
  end if;

  update public.vehicle_trips
     set returned_at     = v_now,
         end_odometer_km = _odometer_km,
         return_location = v_trip.place,
         notes           = '운전자 변경: ' || v_new_name || ' 님이 이어서 운전'
   where id = v_trip.id;

  insert into public.vehicle_trips
    (company_id, vehicle_id, driver_employee_id, departed_at, start_odometer_km, purpose, place, transport)
  values
    (v_trip.company_id, v_trip.vehicle_id, _new_driver_id, v_now, _odometer_km, v_trip.purpose, v_place, '업무용')
  returning id into v_new_id;

  insert into public.vehicle_trip_companions (trip_id, employee_id, company_id)
  select v_new_id, c, v_trip.company_id from unnest(v_companions) as c;

  return v_new_id;
end;
$$;

revoke all on function public.vehicle_trip_handover(uuid, uuid, text, integer, uuid[]) from public, anon;
grant execute on function public.vehicle_trip_handover(uuid, uuid, text, integer, uuid[]) to authenticated;
