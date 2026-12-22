'use client'

// ── Indicadores por espaço ─────────────────────────────────────────────────
// Responde às perguntas de quem tem mais de um espaço: qual vende mais, como os
// clientes pagam, com quanta antecedência fecham e em que época do ano. As
// regras de cálculo estão em src/lib/v2/indicators.ts; aqui é só apresentação.

import { useMemo, useState } from 'react'
import { addMonths, endOfDay, format, parseISO, startOfDay } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { ChevronLeft, ChevronRight, TrendingDown, TrendingUp } from 'lucide-react'
import {
  allTime,
  demandByMonth,
  isWholeMonth,
  lastMonths,
  previousRange,
  summarize,
  wholeMonth,
  type DemandLevel,
  type DemandMonth,
  type IndicatorEvent,
  type Range,
  type Summary,
} from '@/lib/v2/indicators'
import { brl } from '@/lib/v2/format'
import type { V2Space } from '@/lib/v2/types'
import { FinanceiroTabs } from '@/components/v2/FinanceiroTabs'
import { FilterChip, SectionHeader, SpaceDot } from '@/components/v2/ui'

type Preset = '1' | '6' | '12' | 'all' | 'custom'

const PRESETS: { key: Preset; label: string }[] = [
  { key: '1', label: '1 mês' },
  { key: '6', label: '6 meses' },
  { key: '12', label: '1 ano' },
  { key: 'all', label: 'Todo período' },
  { key: 'custom', label: 'Personalizado' },
]

// ── Texto ──────────────────────────────────────────────────────────────────
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const decimal = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const percent = (part: number, total: number) => (total ? `${Math.round((part / total) * 100)}%` : '–')
const monthsText = (n: number) => `${decimal(n)} ${n >= 1.95 ? 'meses' : 'mês'}`

function leadText(days: number | null) {
  if (days === null) return '–'
  return days < 60 ? plural(Math.round(days), 'dia', 'dias') : monthsText(days / 30.44)
}

const monthName = (month: number) => format(new Date(2024, month, 1), 'MMMM', { locale: ptBR })
const joinNames = (list: string[]) => new Intl.ListFormat('pt-BR').format(list)

// ── Peças ──────────────────────────────────────────────────────────────────
function Delta({ now, before }: { now: number; before?: number }) {
  if (before === undefined) return null
  if (before === 0 || now === before) {
    return <>{now === before ? 'igual ao período anterior' : 'nenhum no período anterior'}</>
  }
  const up = now > before
  const Icon = up ? TrendingUp : TrendingDown
  return (
    <span className="inline-flex items-center gap-1">
      <Icon className="h-3.5 w-3.5" style={{ color: up ? 'var(--v2-green)' : 'var(--v2-red)' }} />
      {Math.abs(Math.round((now / before - 1) * 100))}% {up ? 'acima' : 'abaixo'} do período anterior
    </span>
  )
}

function Stat({ label, value, detail }: { label: string; value: string; detail: React.ReactNode }) {
  return (
    <div className="flex-1 p-4">
      <p className="text-[12.5px] font-medium" style={{ color: 'var(--v2-text-2)' }}>
        {label}
      </p>
      <p className="v2-num mt-1">{value}</p>
      <p className="mt-1 text-[12px]" style={{ color: 'var(--v2-text-2)' }}>
        {detail}
      </p>
    </div>
  )
}

function Row({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-[13px]" style={{ color: 'var(--v2-text-2)' }}>
        {label}
      </dt>
      <dd className="v2-tabnum text-right text-[13.5px] font-semibold">
        {value}
        {detail && (
          <span className="block text-[12px] font-normal" style={{ color: 'var(--v2-text-2)' }}>
            {detail}
          </span>
        )}
      </dd>
    </div>
  )
}

function SpaceCard({ space, data, total }: { space: V2Space; data: Summary; total: number }) {
  return (
    <section className="v2-card p-5" aria-label={space.name}>
      <h3 className="flex items-center gap-2 text-[14px] font-semibold">
        <SpaceDot space={space} />
        {space.name}
      </h3>
      <p className="v2-num mt-3">{brl(data.contracted)}</p>
      <p className="mt-1 text-[12.5px]" style={{ color: 'var(--v2-text-2)' }}>
        em {plural(data.contracts, 'contrato assinado', 'contratos assinados')}
        {total > 0 && ` · ${percent(data.contracted, total)} do total`}
      </p>
      <dl className="mt-3 divide-y border-t" style={{ borderColor: 'var(--v2-line)' }}>
        {data.unsigned.count > 0 && (
          <>
            <Row
              label="Sem contrato anexado"
              value={brl(data.unsigned.value)}
              detail={plural(data.unsigned.count, 'evento', 'eventos')}
            />
            <Row label="Total com eles" value={brl(data.contracted + data.unsigned.value)} />
          </>
        )}
        <Row label="Eventos no período" value={String(data.events)} />
        <Row label="Valor médio por contrato" value={data.ticket === null ? '–' : brl(data.ticket)} />
        <Row label="À vista" value={String(data.cash)} />
        <Row label="Parcelados" value={String(data.installments)} />
        {data.unknownPlan > 0 && <Row label="Sem plano de pagamento completo" value={String(data.unknownPlan)} />}
        <Row
          label="Prazo médio dos parcelados"
          value={data.avgMonths === null ? '–' : monthsText(data.avgMonths)}
          detail={data.avgInstallments === null ? undefined : `${decimal(data.avgInstallments)} pagamentos em média`}
        />
        <Row label="Fechado antes do evento" value={leadText(data.leadDays)} />
        <Row
          label="Fins de semana ocupados"
          value={percent(data.weekends.busy, data.weekends.total)}
          detail={data.weekends.total ? `${data.weekends.busy} de ${data.weekends.total}` : undefined}
        />
      </dl>
    </section>
  )
}

const LEVELS: Record<DemandLevel, { label: string; fg: string; bg: string }> = {
  high: { label: 'Alta', fg: 'var(--v2-accent)', bg: 'var(--v2-accent-soft)' },
  normal: { label: 'Média', fg: 'var(--v2-text-2)', bg: 'var(--v2-surface-2)' },
  low: { label: 'Baixa', fg: 'var(--v2-amber)', bg: 'var(--v2-amber-soft)' },
}

function DemandTable({ months }: { months: DemandMonth[] }) {
  const top = Math.max(1, ...months.map((m) => m.perMonth))
  // Quando o período repete meses, a barra é a média por ano, não a contagem.
  const averaged = months.some((m) => m.perMonth !== m.events)

  return (
    <div className="v2-scroll overflow-x-auto">
      <table className="v2-tabnum w-full min-w-[640px] text-[13px]">
        <thead>
          <tr className="text-left text-[12px]" style={{ color: 'var(--v2-text-2)' }}>
            <th className="py-2 pr-3 font-medium">Mês do evento</th>
            <th className="w-[32%] py-2 pr-3 font-medium">{averaged ? 'Eventos (média por ano)' : 'Eventos'}</th>
            <th className="py-2 pr-3 text-right font-medium">Fins de semana ocupados</th>
            <th className="py-2 pr-3 text-right font-medium">Fechado antes</th>
            <th className="py-2 pr-3 text-right font-medium">Valor médio</th>
            <th className="py-2 text-right font-medium">Procura</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.month} className="border-t" style={{ borderColor: 'var(--v2-line)' }}>
              <th scope="row" className="py-2.5 pr-3 text-left font-medium">
                <span className="v2-cap inline-block">{monthName(m.month)}</span>
              </th>
              <td className="py-2.5 pr-3">
                <span className="flex items-center gap-2">
                  <span className="flex-1">
                    <span
                      className="block h-2.5 rounded-r"
                      style={{ width: `${(m.perMonth / top) * 100}%`, background: 'var(--v2-accent)' }}
                    />
                  </span>
                  <span className="w-8 text-right font-semibold">{decimal(m.perMonth)}</span>
                </span>
              </td>
              <td className="py-2.5 pr-3 text-right">{percent(m.weekends.busy, m.weekends.total)}</td>
              <td className="py-2.5 pr-3 text-right">{leadText(m.leadDays)}</td>
              <td className="py-2.5 pr-3 text-right">{m.avgValue === null ? '–' : brl(m.avgValue)}</td>
              <td className="py-2.5 text-right">
                {m.level ? (
                  <span className="v2-pill" style={{ color: LEVELS[m.level].fg, background: LEVELS[m.level].bg }}>
                    {LEVELS[m.level].label}
                  </span>
                ) : (
                  '–'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function DemandAdvice({ months }: { months: DemandMonth[] }) {
  const pick = (level: DemandLevel) => months.filter((m) => m.level === level).map((m) => monthName(m.month))
  const high = pick('high')
  const low = pick('low')

  let text: string
  if (!months.some((m) => m.level)) {
    text = 'Para classificar a procura são necessários pelo menos 6 meses e 12 eventos já realizados no período.'
  } else if (!high.length && !low.length) {
    text = 'A procura foi parecida em todos os meses deste período.'
  } else {
    text = [
      high.length && `Maior procura em ${joinNames(high)}: meses para testar valores mais altos.`,
      low.length && `Menor procura em ${joinNames(low)}: melhores meses para manutenção e reforma.`,
    ]
      .filter(Boolean)
      .join(' ')
  }
  return (
    <p className="mb-3 max-w-[75ch] text-[13.5px]" style={{ color: 'var(--v2-text)' }}>
      {text}
    </p>
  )
}

// ── Período personalizado ──────────────────────────────────────────────────
function CustomRange({ range, onChange }: { range: Range; onChange: (r: Range) => void }) {
  const field = (label: string, value: Date, apply: (d: Date) => Range) => (
    <label className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--v2-text-2)' }}>
      {label}
      <input
        type="date"
        value={format(value, 'yyyy-MM-dd')}
        onChange={(e) => {
          const d = parseISO(e.target.value)
          // Enquanto o ano é digitado o campo emite datas como 0002-01-01.
          if (isNaN(+d) || d.getFullYear() < 2000) return
          const next = apply(d)
          onChange(
            next.start <= next.end ? next : { start: startOfDay(d), end: endOfDay(d) },
          )
        }}
        className="rounded-lg border px-2.5 py-1.5 text-[13px]"
        style={{ borderColor: 'var(--v2-line-2)', background: 'var(--v2-surface)', color: 'var(--v2-text)' }}
      />
    </label>
  )
  const step = 'rounded-lg p-1.5 transition-colors hover:bg-[var(--v2-surface-2)]'

  return (
    <div className="v2-card mb-3 flex flex-wrap items-center gap-x-4 gap-y-3 p-3">
      {field('De', range.start, (d) => ({ start: startOfDay(d), end: range.end }))}
      {field('até', range.end, (d) => ({ start: range.start, end: endOfDay(d) }))}
      <div className="flex items-center gap-1">
        <button type="button" className={step} aria-label="Mês anterior" onClick={() => onChange(wholeMonth(addMonths(range.start, -1)))}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        <FilterChip active={isWholeMonth(range)} onClick={() => onChange(wholeMonth(range.start))}>
          Mês todo: {format(range.start, "MMMM 'de' yyyy", { locale: ptBR })}
        </FilterChip>
        <button type="button" className={step} aria-label="Próximo mês" onClick={() => onChange(wholeMonth(addMonths(range.start, 1)))}>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}

// ── Tela ───────────────────────────────────────────────────────────────────
export function IndicadoresClient({ spaces, events }: { spaces: V2Space[]; events: IndicatorEvent[] }) {
  const [preset, setPreset] = useState<Preset>('12')
  const [custom, setCustom] = useState<Range>(() => wholeMonth(new Date()))
  const [demandSpace, setDemandSpace] = useState<number | null>(null)

  const view = useMemo(() => {
    const everything = allTime(events)
    const months = preset === 'all' || preset === 'custom' ? null : Number(preset)
    const range = preset === 'custom' ? custom : months ? lastMonths(months) : everything
    const before = preset === 'all' ? null : previousRange(range, months, everything.start)
    const ids = spaces.map((s) => s.id)
    return {
      range,
      total: summarize(events, range, ids),
      previous: before && summarize(events, before, ids),
      bySpace: spaces.map((space) => ({ space, data: summarize(events, range, [space.id]) })),
      demand: demandByMonth(events, range, demandSpace === null ? ids : [demandSpace]),
    }
  }, [spaces, events, preset, custom, demandSpace])

  const day = (d: Date) => format(d, "d 'de' MMM 'de' yyyy", { locale: ptBR })

  return (
    <div className="v2-fade">
      <FinanceiroTabs active="indicadores" />
      <div className="mb-3 flex flex-wrap gap-2">
        {PRESETS.map((p) => (
          <FilterChip key={p.key} active={preset === p.key} onClick={() => setPreset(p.key)}>
            {p.label}
          </FilterChip>
        ))}
      </div>
      {preset === 'custom' && <CustomRange range={custom} onChange={setCustom} />}

      <p className="mb-4 text-[13px]" style={{ color: 'var(--v2-text-2)' }}>
        {day(view.range.start)} a {day(view.range.end)}
      </p>

      <div
        className="v2-card mb-5 grid divide-y sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x"
        style={{ borderColor: 'var(--v2-line)' }}
      >
        <Stat
          label="Valor contratado"
          value={brl(view.total.contracted)}
          detail={
            <>
              <Delta now={view.total.contracted} before={view.previous?.contracted} />
              {view.total.unsigned.count > 0 && (
                <span className="block">
                  {brl(view.total.contracted + view.total.unsigned.value)} com os eventos sem contrato anexado
                </span>
              )}
            </>
          }
        />
        <Stat
          label="Eventos"
          value={String(view.total.events)}
          detail={<Delta now={view.total.events} before={view.previous?.events} />}
        />
        <Stat
          label="À vista e parcelados"
          value={`${view.total.cash} e ${view.total.installments}`}
          detail={
            view.total.avgMonths === null
              ? 'nenhum parcelado no período'
              : `prazo médio de ${monthsText(view.total.avgMonths)}`
          }
        />
        <Stat
          label="Fechado antes do evento"
          value={leadText(view.total.leadDays)}
          detail="em média, da assinatura ao evento"
        />
      </div>

      <SectionHeader title="Por espaço" />
      <div className="mb-6 grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(300px,1fr))]">
        {view.bySpace.map(({ space, data: s }) => (
          <SpaceCard key={space.id} space={space} data={s} total={view.total.contracted} />
        ))}
      </div>

      <div className="v2-card mb-4 p-5">
        <SectionHeader title="Procura por mês do evento" />
        {spaces.length > 1 && (
          <div className="mb-3 flex flex-wrap gap-2">
            <FilterChip active={demandSpace === null} onClick={() => setDemandSpace(null)}>
              Todos
            </FilterChip>
            {spaces.map((s) => (
              <FilterChip key={s.id} active={demandSpace === s.id} dot={s.color} onClick={() => setDemandSpace(s.id)}>
                {s.name}
              </FilterChip>
            ))}
          </div>
        )}
        <DemandAdvice months={view.demand} />
        <DemandTable months={view.demand} />
      </div>

      <div className="max-w-[80ch] space-y-1.5 px-1 text-[12.5px]" style={{ color: 'var(--v2-text-2)' }}>
        <p>
          O valor contratado soma o total de cada contrato na data da assinatura. Os outros números consideram a
          data do evento.
        </p>
        <p>
          À vista é um pagamento único. Sinal mais saldo em outra data conta como parcelado, com prazo do primeiro
          ao último vencimento.
        </p>
        {view.total.unsigned.count > 0 && (
          <p>
            {plural(view.total.unsigned.count, 'evento', 'eventos')} do período sem contrato assinado no sistema:{' '}
            {brl(view.total.unsigned.value)}. O valor aparece separado, pela data do evento, e não entra na
            antecedência. Ao anexar o contrato na página do evento, ele passa para o valor contratado.
          </p>
        )}
        {view.total.estimatedDates > 0 && (
          <p>
            {plural(view.total.estimatedDates, 'contrato', 'contratos')} sem data de assinatura registrada: foi
            usada a data do primeiro registro ou pagamento. Se tudo foi cadastrado depois do evento, vale a data do
            evento e o contrato fica fora da antecedência.
          </p>
        )}
      </div>
    </div>
  )
}
