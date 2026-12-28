'use server'

import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'

// 본인 비밀번호 변경. 결과는 폼 아래에 바로 표시한다 (URL 에 남기지 않음).
export async function changeMyPassword(
  _prev: { ok: boolean; message: string } | null,
  formData: FormData,
): Promise<{ ok: boolean; message: string }> {
  const current = String(formData.get('current') ?? '')
  const next = String(formData.get('password') ?? '')
  const confirm = String(formData.get('confirm') ?? '')

  if (next.length < 8) return { ok: false, message: '새 비밀번호는 8자 이상이어야 합니다' }
  if (next !== confirm) return { ok: false, message: '새 비밀번호가 서로 다릅니다' }
  if (next === current) {
    return { ok: false, message: '지금 비밀번호와 다른 것을 입력하세요' }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user?.email) return { ok: false, message: '다시 로그인해 주세요' }

  // 현재 비밀번호 확인 — 켜 둔 채 자리를 비운 휴대폰으로 남이 바꾸지 못하게.
  // 지금 로그인 세션을 건드리지 않도록 저장 안 하는 별도 클라이언트를 쓴다.
  const verifier = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )
  const { error: verifyError } = await verifier.auth.signInWithPassword({
    email: user.email,
    password: current,
  })
  if (verifyError) return { ok: false, message: '지금 비밀번호가 맞지 않습니다' }
  await verifier.auth.signOut({ scope: 'local' })

  const { error } = await supabase.auth.updateUser({ password: next })
  if (error) {
    if (error.code === 'reauthentication_needed') {
      return { ok: false, message: '로그아웃 후 다시 로그인해서 바꿔 주세요' }
    }
    return { ok: false, message: '변경 실패: ' + error.message }
  }

  return { ok: true, message: '비밀번호를 바꿨습니다' }
}
