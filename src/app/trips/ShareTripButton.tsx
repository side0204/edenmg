'use client'

import { MessageCircle } from 'lucide-react'
import { toast } from 'sonner'

/** 외근 내용을 카톡으로 보내기. 휴대폰은 공유창(카카오톡 선택), PC 는 복사 후 붙여넣기 */
export default function ShareTripButton({ text, label }: { text: string; label: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('내용을 복사했습니다. 카카오톡 채팅방에 붙여넣으세요.')
    } catch {
      toast.error('내용을 복사하지 못했습니다.')
    }
  }

  const share = async () => {
    if (!('share' in navigator) || !window.matchMedia('(pointer: coarse)').matches) return copy()
    try {
      await navigator.share({ text })
    } catch (e) {
      // 사용자가 공유창을 닫은 경우는 그대로 둔다
      if (e instanceof DOMException && e.name === 'AbortError') return
      await copy()
    }
  }

  return (
    <button
      type="button"
      onClick={() => void share()}
      className="flex w-full items-center justify-center gap-1.5 rounded-[14px] bg-[#FEE500] px-4 py-3 text-base font-bold text-slate-900 hover:bg-[#f5dc00]"
    >
      <MessageCircle className="h-5 w-5" />
      {label}
    </button>
  )
}
