'use client'

import { useState, useTransition } from 'react'
import { Copy, KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import { issueTempPassword } from './password-actions'

export default function TempPasswordButton({ id, name }: { id: string; name: string }) {
  const [pending, startTransition] = useTransition()
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null)

  function issue() {
    if (
      !confirm(
        `${name} 님의 비밀번호를 임시 비밀번호로 바꿀까요?\n지금 쓰는 비밀번호는 더 이상 쓸 수 없습니다.`,
      )
    ) {
      return
    }
    startTransition(async () => {
      const result = await issueTempPassword(id)
      if (result.ok) setIssued({ email: result.email, password: result.password })
      else toast.error(result.message)
    })
  }

  async function copyNotice() {
    if (!issued) return
    const notice = [
      '비밀번호를 임시 번호로 바꿨습니다.',
      `이메일: ${issued.email}`,
      `임시 비밀번호: ${issued.password}`,
      '로그인한 뒤 홈 ⚙ 설정 > 내 프로필 > 비밀번호 변경에서 꼭 바꿔 주세요.',
    ].join('\n')
    try {
      await navigator.clipboard.writeText(notice)
      toast.success('안내 문구를 복사했습니다')
    } catch {
      toast.error('복사하지 못했습니다. 직접 적어 주세요')
    }
  }

  if (issued) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 space-y-2">
        <p className="text-xs font-medium text-amber-900">
          {name} 님 임시 비밀번호
          <span className="ml-1 font-normal">— 닫으면 다시 볼 수 없습니다</span>
        </p>
        <p className="select-all font-mono text-xl font-bold tracking-wider text-slate-900">
          {issued.password}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={copyNotice}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Copy className="h-3.5 w-3.5" />
            안내 문구 복사
          </button>
          <button
            type="button"
            onClick={() => setIssued(null)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            닫기
          </button>
        </div>
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={issue}
      disabled={pending}
      className="flex w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
    >
      <KeyRound className="h-3.5 w-3.5" />
      {pending ? '발급 중…' : '임시 비밀번호 발급'}
    </button>
  )
}
