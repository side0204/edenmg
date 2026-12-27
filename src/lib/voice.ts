// 음성 입력 — 알아들은 문장을 값으로 바꾸는 순수 함수. AI 호출 없음.

import type { TransportKind } from './trips'

const squash = (s: string) => s.replace(/[\s,.·]/g, '')

const DIGITS: Record<string, number> = {
  영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 륙: 6, 칠: 7, 팔: 8, 구: 9,
}
const UNITS: Record<string, number> = { 십: 10, 백: 100, 천: 1000 }

/** "45,162" · "4만 5천" · "사만오천백육십이 킬로" → 숫자. 못 읽으면 null */
export function parseKoreanNumber(text: string): number | null {
  const cleaned = text.replace(/(킬로미터|킬로수|킬로|키로|km|입니다|이에요|예요|이요|원|요)/gi, ' ')
  const runs = (cleaned.match(/[\d영공일이삼사오육륙칠팔구십백천만][\d영공일이삼사오육륙칠팔구십백천만,\s]*/g) ?? []).map(squash)
  if (runs.length === 0) return null
  const run = runs.find((r) => /\d/.test(r)) ?? runs.sort((a, b) => b.length - a.length)[0]

  let total = 0
  let section = 0
  let num: number | null = null
  for (const tok of run.match(/\d+|./g) ?? []) {
    if (/^\d+$/.test(tok)) num = Number(tok)
    else if (tok in DIGITS) num = (num ?? 0) * 10 + DIGITS[tok]
    else if (tok in UNITS) {
      section += (num ?? 1) * UNITS[tok]
      num = null
    } else if (tok === '만') {
      total += (section + (num ?? 0) || 1) * 10000
      section = 0
      num = null
    }
  }
  return total + section + (num ?? 0)
}

export const isNo = (t: string) => /(아니|아뇨|취소|하지\s*마|안\s*해|안\s*돼)/.test(t)
export const isYes = (t: string) => !isNo(t) && /^(네|넵|예|응|그래|맞아|맞습니다|좋아|출발|저장|해\s*줘)/.test(t.trim())
export const isSkip = (t: string) => /^(없|건너|패스|넘어|몰라|모르|아니|아뇨|안\s*(했|넣|갔))/.test(t.trim())
export const isStop = (t: string) => /^(그만|중지|취소|종료)(해|해\s*줘)?$/.test(t.trim())

// 화면의 항목 이름을 어떻게 불러도 같은 항목으로
const REDO_WORDS: Record<string, string> = {
  업무목적: '목적', 목적: '목적', 업무: '목적',
  외근장소: '장소', 장소: '장소',
  차량: '차량', 차: '차',
  동행인: '동행인', 동행: '동행',
  도착킬로수: '킬로수', 도착킬로: '킬로', 킬로수: '킬로수', 킬로: '킬로',
  주유금액: '주유', 주유: '주유',
  출발킬로수: '출발킬로', 출발킬로: '출발킬로', 출발km: '출발킬로',
  반납위치: '위치', 위치: '위치',
}

/** "다시" → '' (직전 항목), "업무 목적 수정" → '목적', 해당 없음 → null */
export function parseRedo(t: string): string | null {
  const m = squash(t).match(/^(.*?)(은|는|을|를)?(다시|수정|고쳐|바꿔)(할게|해)?(줘)?요?$/)
  if (!m) return null
  return m[1] === '' ? '' : (REDO_WORDS[m[1]] ?? null)
}

/** 출발 km 확인 대답. keep=안내한 값 그대로, clear=비움, number=바꿀 값, null=못 알아들음 */
export function parseStartKm(
  text: string,
  known: number | null,
): { kind: 'keep' } | { kind: 'clear' } | { kind: 'number'; value: number } | null {
  if (known !== null && !/\d/.test(text) && (isYes(text) || /(맞아|맞습|맞음|그대로)/.test(text))) return { kind: 'keep' }
  if (/^\s*(없|건너|패스|넘어|몰라|모르)/.test(text)) return { kind: 'clear' }
  const value = parseKoreanNumber(text.replace(/^\s*(아니요|아니야|아니|아뇨)/, ''))
  // "이"·"사" 같은 한 글자 오인식은 버림
  return value !== null && value >= 10 ? { kind: 'number', value } : null
}

export type VoiceVehicle = { id: string; label: string; inUseBy: string | null }

export type TransportResult =
  | { ok: true; transport: TransportKind; vehicleId?: string; otherNote?: string; echo: string }
  | { ok: false; message: string }

export function parseTransport(text: string, vehicles: VoiceVehicle[], myPlate: string | null): TransportResult {
  const s = squash(text)
  if (/(자차|내차|개인차)/.test(s)) {
    return myPlate
      ? { ok: true, transport: '자차', echo: `자차 ${myPlate}` }
      : { ok: false, message: '프로필에 차량번호가 없어요. 그만이라고 하신 뒤 화면에서 입력해 주세요.' }
  }
  if (/(대중교통|버스|지하철)/.test(s)) return { ok: true, transport: '기타', otherNote: '대중교통', echo: '대중교통' }
  if (/(도보|걸어)/.test(s)) return { ok: true, transport: '기타', otherNote: '도보', echo: '도보' }
  if (/(동승|얻어)/.test(s)) return { ok: true, transport: '기타', otherNote: '동승', echo: '동승' }

  const spokenDigits = s.match(/\d{4}/g) ?? []
  const byPlate: VoiceVehicle[] = []
  const byName: VoiceVehicle[] = []
  for (const v of vehicles) {
    const [plate = '', ...rest] = v.label.split('·')
    const name = squash(rest.join(''))
    if (spokenDigits.some((d) => squash(plate).endsWith(d))) byPlate.push(v)
    else if (name && s.includes(name)) byName.push(v)
  }
  let matches = byPlate.length > 0 ? byPlate : byName
  if (matches.length === 0 && /(업무|회사)/.test(s)) matches = vehicles.filter((v) => !v.inUseBy)
  if (matches.length === 0) return { ok: false, message: '차 이름, 번호 뒤 네 자리, 또는 자차라고 말씀해 주세요.' }

  const free = matches.filter((v) => !v.inUseBy)
  if (free.length === 0) return { ok: false, message: '그 차는 사용 중이에요. 다른 차를 말씀해 주세요.' }
  if (free.length > 1) return { ok: false, message: '차가 여러 대예요. 번호 뒤 네 자리를 말씀해 주세요.' }
  return { ok: true, transport: '업무용', vehicleId: free[0].id, echo: free[0].label.replace(' · ', ' ') }
}

export type CompanionResult = { ok: true; ids: string[]; echo: string } | { ok: false; message: string }

export function parseCompanions(text: string, candidates: { id: string; name: string }[], max: number): CompanionResult {
  if (/(없|혼자|건너|패스)/.test(text)) return { ok: true, ids: [], echo: '동행 없음' }
  const s = squash(text)
  const hit = candidates.filter((c) => s.includes(squash(c.name)))
  // "김수" 와 "김수현" 이 같이 걸리면 긴 이름만
  const found = hit.filter((c) => !hit.some((o) => o.name !== c.name && o.name.includes(c.name)))
  if (found.length === 0) return { ok: false, message: '직원 이름을 찾지 못했어요. 다시 말씀하시거나 없어라고 해 주세요.' }
  if (new Set(found.map((c) => c.name)).size !== found.length) {
    return { ok: false, message: '같은 이름이 있어요. 없어라고 하신 뒤 화면에서 골라 주세요.' }
  }
  if (found.length > max) return { ok: false, message: `동행인은 최대 ${max}명이에요.` }
  return { ok: true, ids: found.map((c) => c.id), echo: found.map((c) => c.name).join(', ') }
}
