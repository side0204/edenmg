'use server'

import { randomInt } from 'node:crypto'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

// 전화·메모로 옮겨 적을 때 헷갈리는 글자(0·o·1·l·i)는 뺀다.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz'
const DIGITS = '23456789'

function makeTempPassword(): string {
  const pick = (set: string, n: number) =>
    Array.from({ length: n }, () => set[randomInt(set.length)]).join('')
  return pick(LETTERS, 5) + pick(DIGITS, 5)
}

// 임시 비밀번호 발급 — 관리자만. 서비스 롤을 쓰므로 RLS 대신 여기서 권한을 모두 확인한다.
// 비밀번호는 URL·로그에 남기지 않고 반환값으로만 한 번 전달한다.
export async function issueTempPassword(
  employeeId: string,
): Promise<{ ok: true; email: string; password: string } | { ok: false; message: string }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, message: '다시 로그인해 주세요' }

  const { data: meRow } = await supabase
    .from('employees')
    .select('id, permission, company_id, is_active')
    .eq('auth_user_id', user.id)
    .maybeSingle()
  const me = meRow as {
    id: string
    permission: string
    company_id: string
    is_active: boolean
  } | null
  if (!me || me.permission !== 'admin' || !me.is_active) {
    return { ok: false, message: '권한이 없습니다' }
  }
  if (me.id === employeeId) {
    return { ok: false, message: '본인 비밀번호는 「내 프로필」 에서 바꿔 주세요' }
  }

  const { data: targetRow } = await supabase
    .from('employees')
    .select('auth_user_id, email, resigned_at')
    .eq('id', employeeId)
    .eq('company_id', me.company_id)
    .maybeSingle()
  const target = targetRow as {
    auth_user_id: string | null
    email: string
    resigned_at: string | null
  } | null
  if (!target) return { ok: false, message: '직원을 찾을 수 없습니다' }
  if (target.resigned_at) return { ok: false, message: '퇴사한 직원입니다' }
  if (!target.auth_user_id) return { ok: false, message: '로그인 계정이 없는 직원입니다' }

  const password = makeTempPassword()
  try {
    const admin = createAdminClient()
    const { error } = await admin.auth.admin.updateUserById(target.auth_user_id, {
      password,
      email_confirm: true, // 초대 메일을 확인하지 않은 계정도 바로 로그인되게
    })
    if (error) return { ok: false, message: '발급 실패: ' + error.message }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : '발급 실패' }
  }

  return { ok: true, email: target.email, password }
}
