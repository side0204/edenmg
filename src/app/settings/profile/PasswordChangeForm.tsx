'use client'

import { useActionState } from 'react'
import { KeyRound } from 'lucide-react'
import { changeMyPassword } from './password-actions'

const FIELDS = [
  { name: 'current', label: '지금 비밀번호', autoComplete: 'current-password' },
  { name: 'password', label: '새 비밀번호 (8자 이상)', autoComplete: 'new-password' },
  { name: 'confirm', label: '새 비밀번호 확인', autoComplete: 'new-password' },
]

export default function PasswordChangeForm() {
  const [state, formAction, pending] = useActionState(changeMyPassword, null)

  return (
    <form action={formAction} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
      <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-700 tracking-tight">
        <KeyRound className="h-4 w-4 text-slate-500" />
        비밀번호 변경
      </h2>

      {FIELDS.map((field) => (
        <label key={field.name} className="block">
          <span className="block text-sm font-medium text-slate-700">{field.label}</span>
          <input
            type="password"
            name={field.name}
            required
            minLength={field.name === 'current' ? undefined : 8}
            autoComplete={field.autoComplete}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base focus:border-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
          />
        </label>
      ))}

      {state && (
        <p
          role="status"
          className={`rounded-lg border px-3 py-2 text-sm ${
            state.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {state.message}
        </p>
      )}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-xl bg-slate-900 px-4 py-3 text-base font-bold text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {pending ? '바꾸는 중…' : '비밀번호 바꾸기'}
      </button>
    </form>
  )
}
