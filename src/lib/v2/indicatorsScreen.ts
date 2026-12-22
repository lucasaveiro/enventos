// ── Leitura dos indicadores por espaço, no servidor ────────────────────────
// Mesmo padrão de screens.ts: uma função, um payload. Vêm todos os eventos de
// uma vez, já traduzidos para o que indicators.ts calcula; trocar de período na
// tela só refaz a conta, sem voltar ao banco.
//
// Este módulo só pode ser importado por código de servidor (usa Prisma).

import { differenceInCalendarDays } from 'date-fns'
import { prisma } from '@/lib/prisma'
import { requireAuth } from '@/lib/auth'
import { toContractStatus, toSpace } from './adapters'
import { resolvePlan, resolveSignedAt, type IndicatorEvent } from './indicators'
import type { V2Space } from './types'

/** Data em que o contrato ficou assinado por todos (ou a última assinatura). */
function signedAtFromLog(log: string | null | undefined): Date | null {
  if (!log) return null
  try {
    const entries = JSON.parse(log) as { event: string; at: string }[]
    const last = (names: string[]) => entries.filter((e) => names.includes(e.event)).at(-1)
    const hit = last(['close', 'auto_close']) ?? last(['sign'])
    const date = hit ? new Date(hit.at) : null
    return date && !isNaN(+date) ? date : null
  } catch {
    return null
  }
}

/** Data impressa no contrato gerado ("yyyy-MM-dd"), ao meio-dia local. */
function contractDateOf(formData: unknown): Date | null {
  const value = (formData as { contractDate?: unknown } | null)?.contractDate
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null
  const date = new Date(`${value.slice(0, 10)}T12:00:00`)
  return isNaN(+date) ? null : date
}

export async function getIndicatorsScreen(): Promise<{ spaces: V2Space[]; events: IndicatorEvent[] }> {
  await requireAuth()

  const [spaces, rows] = await Promise.all([
    prisma.space.findMany({
      select: { id: true, name: true, slug: true, address: true, active: true },
      orderBy: { name: 'asc' },
    }),
    prisma.event.findMany({
      where: { category: 'event', status: { not: 'available' } },
      orderBy: { start: 'asc' },
      select: {
        id: true,
        spaceId: true,
        start: true,
        status: true,
        paymentStatus: true,
        contractStatus: true,
        totalValue: true,
        deposit: true,
        createdAt: true,
        installments: { select: { dueDate: true, amount: true, paidAt: true } },
        transactions: {
          where: { type: 'income', status: 'paid' },
          select: { date: true, paidAt: true },
        },
        contractSignatures: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { status: true, webhookLog: true, createdAt: true },
        },
        generatedContracts: { orderBy: { version: 'desc' }, take: 1, select: { formData: true } },
        manualContracts: { orderBy: { createdAt: 'asc' }, take: 1, select: { createdAt: true } },
      },
    }),
  ])

  // Entram os reservados e os que já têm contrato assinado.
  const events = rows.flatMap((e): IndicatorEvent[] => {
    const signature = e.contractSignatures[0]
    const signed = toContractStatus(signature?.status, e.contractStatus, false) === 'signed'
    if (!signed && e.status !== 'reserved') return []

    const value = e.totalValue.toNumber()
    const payments = e.transactions.map((t) => t.paidAt ?? t.date)
    const resolved = signed
      ? resolveSignedAt({
          start: e.start,
          signedAt: signedAtFromLog(signature?.webhookLog),
          contractDate: contractDateOf(e.generatedContracts[0]?.formData),
          fallbacks: [
            signature?.createdAt ?? null,
            e.manualContracts[0]?.createdAt ?? null,
            e.createdAt,
            ...payments,
            ...e.installments.map((i) => i.paidAt),
          ],
        })
      : null

    return [
      {
        id: e.id,
        spaceId: e.spaceId,
        start: e.start,
        value,
        signed,
        signedAt: resolved?.date ?? null,
        signedAtEstimated: resolved?.estimated ?? false,
        leadDays: resolved?.reliableLead ? differenceInCalendarDays(e.start, resolved.date) : null,
        plan: resolvePlan({
          value,
          deposit: e.deposit.toNumber(),
          paid: e.paymentStatus === 'paid',
          installments: e.installments.map((i) => ({ dueDate: i.dueDate, amount: i.amount.toNumber() })),
          payments,
        }),
      },
    ]
  })

  // Espaço desativado continua aparecendo se tiver histórico.
  const withEvents = new Set(events.map((e) => e.spaceId))
  return {
    spaces: spaces.flatMap((s, i) => (s.active || withEvents.has(s.id) ? [toSpace(s, i)] : [])),
    events,
  }
}
