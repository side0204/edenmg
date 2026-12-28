-- =====================================================================
-- edenMG  직원 계정 권한 구멍 막기
-- Migration 0096
--
-- 실행 방법
--   Supabase Dashboard → SQL Editor → New query → 전체 복사·붙여넣기 → Run
--   멱등(여러 번 실행 가능). 맨 끝에 전체 계정 목록이 나오니 확인.
--
-- 막는 것
--   1) 가입 요청에 permission 을 실어 보내면 그 권한으로 계정이 생기던 문제
--   2) 승인 전·퇴사·비활성 계정이 회사 데이터를 읽고 쓸 수 있던 문제
--   3) 직원이 자기 권한 토글·활성 여부 등을 스스로 바꿀 수 있던 문제
-- =====================================================================

begin;

-- 안전장치: 활성 관리자가 한 명도 없으면 아무것도 바꾸지 않는다.
do $$ begin
  if not exists (
    select 1 from public.employees
     where permission = 'admin' and is_active and auth_user_id is not null
  ) then
    raise exception '활성 상태인 관리자 계정이 없어 중단합니다';
  end if;
end $$;


-- ===== 1) 가입 트리거: 권한은 항상 작업자 ===============================
-- 0027 과 같되 permission·position·team 은 가입 요청 값을 믿지 않는다
-- (관리자가 승인하면서 지정). 기존 직원 row 연결은 로그인 계정이 없는 row 만.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  meta_company_id    uuid;
  meta_name          text;
  meta_phone         text;
  meta_work_type     public.employee_work_type;
  meta_vehicle_plate text;
  existing_id        uuid;
begin
  meta_company_id    := nullif(new.raw_user_meta_data ->> 'company_id', '')::uuid;
  meta_name          := nullif(new.raw_user_meta_data ->> 'name', '');
  meta_phone         := nullif(new.raw_user_meta_data ->> 'phone', '');
  meta_work_type     := nullif(new.raw_user_meta_data ->> 'work_type', '')::public.employee_work_type;
  meta_vehicle_plate := nullif(new.raw_user_meta_data ->> 'vehicle_plate', '');

  if meta_company_id is null then
    select id into meta_company_id from public.companies order by created_at limit 1;
  end if;

  select id into existing_id
  from public.employees
  where email = new.email
    and auth_user_id is null
    and (meta_company_id is null or company_id = meta_company_id)
  limit 1;

  if existing_id is not null then
    update public.employees
       set auth_user_id = new.id,
           accepted_at  = coalesce(accepted_at, now())
     where id = existing_id;

  elsif meta_company_id is not null then
    insert into public.employees
      (company_id, auth_user_id, name, email, phone, permission, work_type,
       vehicle_plate, is_active, invited_at, accepted_at)
    values
      (meta_company_id, new.id, coalesce(meta_name, new.email), new.email, meta_phone,
       'worker', meta_work_type, meta_vehicle_plate, false, now(), null);
  end if;

  return new;
end;
$$;


-- ===== 2) 활성 계정만 회사 데이터 접근 =================================
-- 거의 모든 RLS 정책이 이 함수를 거치므로, 비활성이면 전부 막힌다.
create or replace function public.current_employee()
returns public.employees
language sql
stable
security definer
set search_path = public
as $$
  select * from public.employees where auth_user_id = auth.uid() and is_active limit 1;
$$;

-- 단, 본인 row 읽기는 허용 — 「승인 대기」·「퇴사 처리」 안내 화면에 필요.
drop policy if exists employees_select_self on public.employees;
create policy employees_select_self
  on public.employees
  for select
  using (auth_user_id = auth.uid());


-- ===== 3) 본인이 바꿀 수 있는 항목 제한 ================================
-- 허용 목록 방식. 앞으로 직원이 직접 바꾸는 컬럼을 추가하면 여기에도 넣어야 한다.
create or replace function public.guard_employee_self_update()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  allowed text[] := array[
    'name', 'phone', 'hire_date', 'vehicle_plate',       -- 내 프로필
    'home_card_prefs', 'relocation_list_prefs',          -- 화면 설정
    'last_seen_at', 'updated_at'                         -- 접속 기록
  ];
begin
  -- 서비스 롤·SQL Editor·가입 트리거
  if auth.uid() is null then
    return new;
  end if;

  if (select permission = 'admin' from public.current_employee()) then
    return new;
  end if;

  -- 초대 링크로 첫 비밀번호를 설정할 때 한 번
  if old.accepted_at is null and old.is_active then
    allowed := array_append(allowed, 'accepted_at');
  end if;

  if (to_jsonb(new) - allowed) is distinct from (to_jsonb(old) - allowed) then
    raise exception '본인이 직접 바꿀 수 없는 항목입니다' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists employees_guard_self_update on public.employees;
create trigger employees_guard_self_update
  before update on public.employees
  for each row
  execute function public.guard_employee_self_update();

commit;


-- ===== 확인: 모르는 계정이나 이상한 권한이 있는지 =======================
select
  name                as "이름",
  email               as "이메일",
  permission          as "권한",
  is_active           as "활성",
  can_manage_works    as "작업관리",
  can_delete_works    as "작업삭제",
  can_view_stats      as "통계",
  can_manage_stock    as "자재",
  created_at          as "생성일"
from public.employees
order by created_at desc;
