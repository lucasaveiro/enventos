// ── Indicadores por espaço: regras de cálculo ──────────────────────────────
// Funções puras, sem banco. Rodam no navegador, então "mês" e "dia" são os do
// fuso de quem está olhando, como no resto da v2.
//
// Cada indicador usa UMA de duas datas, e isso é proposital:
//   • valor contratado → data da ASSINATURA do contrato, pelo valor total
//   • todo o resto     → data do EVENTO
// Por isso "valor ÷ eventos" não dá o valor médio: o médio é por contrato.

import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  eachDayOfInterval,
  endOfDay,
  endOfMonth,
  getDaysInMonth,
  isSameDay,
  max as maxDate,
  min as minDate,
  startOfDay,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns'

const DAYS_PER_MONTH = 30.44

export type Range = { start: Date; end: Date }

export type PaymentPlan =
  | { kind: 'cash' }
  | { kind: 'installments'; months: number; count: number }
  | { kind: 'unknown' }

export type IndicatorEvent = {
  id: number
  spaceId: number
  start: Date
  value: number
  signed: boolean
  /** Data usada para o valor contratado. Null quando não há contrato assinado. */
  signedAt: Date | null
  /** A data veio de uma aproximação, não do contrato. */
  signedAtEstimated: boolean
  /** Dias entre a assinatura e o evento. Null quando não dá para saber. */
  leadDays: number | null
  plan: PaymentPlan
}

// ── Tradução de um evento ──────────────────────────────────────────────────

/**
 * O banco não tem um campo "assinado em". Em ordem de confiança:
 *   1. o registro da Clicksign; 2. a data impressa no contrato;
 *   3. aproximação: o primeiro registro que prova que o negócio existia.
 * Data posterior ao evento (cadastro retroativo) não serve para medir
 * antecedência; aí o valor cai na data do evento e a antecedência fica nula.
 */
export function resolveSignedAt(input: {
  start: Date
  signedAt: Date | null
  contractDate: Date | null
  fallbacks: (Date | null)[]
}): { date: Date; estimated: boolean; reliableLead: boolean } {
  const beforeEvent = (d: Date | null): d is Date => !!d && startOfDay(d) <= startOfDay(input.start)

  for (const d of [input.signedAt, input.contractDate]) {
    if (beforeEvent(d)) return { date: d, estimated: false, reliableLead: true }
  }
  const candidates = input.fallbacks.filter(beforeEvent)
  if (candidates.length) return { date: minDate(candidates), estimated: true, reliableLead: true }
  return { date: input.start, estimated: true, reliableLead: false }
}

/**
 * À vista = um único dia de pagamento cobrindo o total. Parcelado = dois ou
 * mais dias (sinal + saldo já conta). Um pagamento só que não cobre o total é
 * plano incompleto, não pagamento à vista.
 */
export function resolvePlan(input: {
  value: number
  deposit: number
  paid: boolean
  installments: { dueDate: Date; amount: number }[]
  payments: Date[]
}): PaymentPlan {
  const { value, deposit, paid, installments, payments } = input
  const planned = installments.length > 0
  const dates = (planned ? installments.map((i) => i.dueDate) : payments).map((d) => startOfDay(d))

  // Sem parcelas cadastradas, só um evento quitado diz como foi pago.
  if (dates.length === 0 || (!planned && !paid)) return { kind: 'unknown' }

  const first = minDate(dates)
  const last = maxDate(dates)
  if (!isSameDay(first, last)) {
    return {
      kind: 'installments',
      months: differenceInCalendarDays(last, first) / DAYS_PER_MONTH,
      count: dates.length,
    }
  }
  const covered = planned
    ? installments.reduce((s, i) => s + i.amount, 0) >= value - 1
    : deposit <= 0 || deposit >= value - 1
  return covered ? { kind: 'cash' } : { kind: 'unknown' }
}

// ── Períodos ───────────────────────────────────────────────────────────────

/** Últimos N meses terminando hoje. */
export function lastMonths(n: number, now = new Date()): Range {
  return { start: startOfDay(addDays(subMonths(now, n), 1)), end: endOfDay(now) }
}

export const wholeMonth = (d: Date): Range => ({ start: startOfMonth(d), end: endOfMonth(d) })

export const isWholeMonth = (r: Range) =>
  isSameDay(r.start, startOfMonth(r.start)) && isSameDay(r.end, endOfMonth(r.start))

/** Do registro mais antigo (evento ou assinatura) até hoje. */
export function allTime(events: IndicatorEvent[], now = new Date()): Range {
  const dates = events.flatMap((e) => (e.signedAt ? [e.start, e.signedAt] : [e.start]))
  return { start: startOfDay(minDate([...dates, now])), end: endOfDay(now) }
}

/** Período anterior equivalente. Null se começar antes do primeiro registro. */
export function previousRange(range: Range, months: number | null, firstRecord: Date): Range | null {
  let prev: Range
  if (months) {
    prev = { start: subMonths(range.start, months), end: endOfDay(subDays(range.start, 1)) }
  } else if (isWholeMonth(range)) {
    prev = wholeMonth(addMonths(range.start, -1))
  } else {
    const days = differenceInCalendarDays(range.end, range.start) + 1
    prev = { start: subDays(range.start, days), end: endOfDay(subDays(range.start, 1)) }
  }
  return prev.start < firstRecord ? null : prev
}

const within = (d: Date, r: Range) => d >= r.start && d <= r.end

/**
 * Corta o começo do período no mês do primeiro evento. Contratos são assinados
 * antes de haver evento, e contar esses meses como vazios rebaixaria a ocupação
 * e a procura.
 */
function sinceFirstEvent(range: Range, events: IndicatorEvent[]): Range {
  if (!events.length) return range
  const first = startOfMonth(minDate(events.map((e) => e.start)))
  return { start: maxDate([range.start, first]), end: range.end }
}

const average = (list: number[]) => (list.length ? list.reduce((s, n) => s + n, 0) / list.length : null)

// ── Fins de semana ─────────────────────────────────────────────────────────

/** Sábado que identifica o fim de semana (sexta a domingo) de uma data. */
function weekendKey(d: Date): number | null {
  const offset = { 5: 1, 6: 0, 0: -1 }[d.getDay()]
  return offset === undefined ? null : +startOfDay(addDays(d, offset))
}

function saturdays(range: Range): Date[] {
  if (range.start > range.end) return []
  return eachDayOfInterval(range).filter((d) => d.getDay() === 6)
}

function weekendOccupancy(events: IndicatorEvent[], sats: Date[], spaces: number) {
  const keys = new Set(sats.map((d) => +startOfDay(d)))
  const busy = new Set<string>()
  for (const e of events) {
    const key = weekendKey(e.start)
    if (key !== null && keys.has(key)) busy.add(`${e.spaceId}:${key}`)
  }
  return { busy: busy.size, total: keys.size * spaces }
}

// ── Resumo (um espaço ou todos) ────────────────────────────────────────────

export type Summary = {
  events: number
  contracts: number
  contracted: number
  ticket: number | null
  cash: number
  installments: number
  unknownPlan: number
  avgMonths: number | null
  avgInstallments: number | null
  leadDays: number | null
  weekends: { busy: number; total: number }
  /** Eventos do período ainda sem contrato assinado, e quanto valem. */
  unsigned: { count: number; value: number }
  estimatedDates: number
}

export function summarize(events: IndicatorEvent[], range: Range, spaceIds: number[]): Summary {
  const mine = events.filter((e) => spaceIds.includes(e.spaceId))
  const held = mine.filter((e) => within(e.start, range))
  const sold = mine.filter((e) => e.signedAt && within(e.signedAt, range))
  const contracted = sold.reduce((s, e) => s + e.value, 0)
  const plans = held.flatMap((e) => (e.plan.kind === 'installments' ? [e.plan] : []))
  const unsigned = held.filter((e) => !e.signed)
  const used = new Set([...held, ...sold])

  return {
    events: held.length,
    contracts: sold.length,
    contracted,
    ticket: sold.length ? contracted / sold.length : null,
    cash: held.filter((e) => e.plan.kind === 'cash').length,
    installments: plans.length,
    unknownPlan: held.filter((e) => e.plan.kind === 'unknown').length,
    avgMonths: average(plans.map((p) => p.months)),
    avgInstallments: average(plans.map((p) => p.count)),
    leadDays: average(held.flatMap((e) => (e.leadDays === null ? [] : [e.leadDays]))),
    weekends: weekendOccupancy(held, saturdays(sinceFirstEvent(range, events)), spaceIds.length),
    unsigned: { count: unsigned.length, value: unsigned.reduce((s, e) => s + e.value, 0) },
    estimatedDates: [...used].filter((e) => e.signedAtEstimated).length,
  }
}

// ── Demanda por mês do evento ──────────────────────────────────────────────

export type DemandLevel = 'high' | 'normal' | 'low'

export type DemandMonth = {
  /** 0 = janeiro */
  month: number
  events: number
  /** Eventos por mês típico: divide pelos anos quando o mês se repete. */
  perMonth: number
  leadDays: number | null
  avgValue: number | null
  weekends: { busy: number; total: number }
  /** Null quando ainda não dá para julgar (mês futuro ou quase sem dias). */
  level: DemandLevel | null
}

/** Abaixo disso, chamar um mês de "alta" ou "baixa" seria ler ruído. */
const MIN_EVENTS_TO_RANK = 12
const MIN_MONTHS_TO_RANK = 6

/**
 * Junta os meses de mesmo nome (dez/2025 e dez/2026 viram "dezembro"), que é o
 * que responde "em que época do ano". O nível compara o ritmo de eventos do mês
 * com a média do período, contando só dias que já passaram: um mês futuro
 * parece vazio só porque ainda está à venda.
 */
export function demandByMonth(
  events: IndicatorEvent[],
  period: Range,
  spaceIds: number[],
  now = new Date(),
): DemandMonth[] {
  const range = sinceFirstEvent(period, events)
  const held = events.filter((e) => spaceIds.includes(e.spaceId) && within(e.start, range))
  const today = endOfDay(now)

  const months = new Map<number, { coverage: number; past: number; sats: Date[] }>()
  for (let m = startOfMonth(range.start); m <= range.end; m = addMonths(m, 1)) {
    const slice = { start: maxDate([m, range.start]), end: minDate([endOfMonth(m), range.end]) }
    const pastEnd = minDate([slice.end, today])
    const share = (end: Date) =>
      Math.max(0, differenceInCalendarDays(end, slice.start) + 1) / getDaysInMonth(m)
    const acc = months.get(m.getMonth()) ?? { coverage: 0, past: 0, sats: [] }
    acc.coverage += share(slice.end)
    acc.past += share(pastEnd)
    acc.sats.push(...saturdays(slice))
    months.set(m.getMonth(), acc)
  }

  const pastEvents = held.filter((e) => e.start <= today)
  const totalPast = [...months.values()].reduce((s, m) => s + m.past, 0)
  const canRank = pastEvents.length >= MIN_EVENTS_TO_RANK && months.size >= MIN_MONTHS_TO_RANK
  const mean = totalPast > 0 ? pastEvents.length / totalPast : 0

  return [...months].map(([month, m]) => {
    const list = held.filter((e) => e.start.getMonth() === month)
    let level: DemandLevel | null = null
    if (canRank && m.past >= 0.5) {
      const count = pastEvents.filter((e) => e.start.getMonth() === month).length
      // Num mês pela metade, "alta" exige eventos que já aconteceram: projetar
      // um único evento para o mês inteiro inventaria procura.
      if (count / Math.max(1, m.past) >= mean * 1.25) level = 'high'
      else level = count / m.past <= mean * 0.75 ? 'low' : 'normal'
    }
    return {
      month,
      events: list.length,
      perMonth: list.length / Math.max(1, m.coverage),
      leadDays: average(list.flatMap((e) => (e.leadDays === null ? [] : [e.leadDays]))),
      avgValue: average(list.filter((e) => e.value > 0).map((e) => e.value)),
      weekends: weekendOccupancy(list, m.sats, spaceIds.length),
      level,
    }
  })
}
