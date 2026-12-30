'use client'

import { useState, useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import * as z from 'zod'
import * as Dialog from '@radix-ui/react-dialog'
import { X, Plus, Trash2, CalendarDays, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Label } from '@/components/ui/Label'
import { Textarea } from '@/components/ui/Textarea'
import { Checkbox } from '@/components/ui/Checkbox'
import { getSpaces } from '@/app/actions/spaces'
import { getClients, createClient } from '@/app/actions/clients'
import { getProfessionals } from '@/app/actions/professionals'
import { createEvent, updateEvent, deleteEvent } from '@/app/actions/events'
import { createManyInterestDates } from '@/app/actions/interestDates'
import { DatePicker, DateTimePicker } from '@/components/ui/DatePicker'

/** Format a Date to `YYYY-MM-DDTHH:mm` in local timezone (for datetime-local inputs) */
function toLocalDatetimeString(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  const h = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return `${y}-${m}-${d}T${h}:${min}`
}

type EventCategory = 'event' | 'visit' | 'proposal'

const EVENT_CATEGORIES: { value: EventCategory; label: string }[] = [
  { value: 'event', label: 'Evento' },
  { value: 'visit', label: 'Visita' },
  { value: 'proposal', label: 'Enviar Proposta' },
]

const STATUS_OPTIONS_BY_CATEGORY: Record<EventCategory, { value: string; label: string }[]> = {
  event: [
    { value: 'confirming', label: 'Em Confirmação' },
    { value: 'reserved', label: 'Reservado' },
    { value: 'available', label: 'Disponível' },
  ],
  visit: [
    { value: 'visit_scheduled', label: 'Visita Agendada' },
    { value: 'visit_done', label: 'Visita Realizada' },
    { value: 'visit_cancelled', label: 'Visita Cancelada' },
  ],
  proposal: [
    { value: 'proposal_pending', label: 'Pendente de Envio' },
    { value: 'proposal_sent', label: 'Proposta Enviada' },
    { value: 'proposal_cancelled', label: 'Cancelada' },
  ],
}

function getDefaultStatus(category: EventCategory): string {
  return STATUS_OPTIONS_BY_CATEGORY[category][0]?.value ?? 'confirming'
}

const eventSchema = z.object({
  title: z.string().min(1, 'Título é obrigatório'),
  category: z.enum(['event', 'visit', 'proposal']),
  spaceId: z.string().min(1, 'Espaço é obrigatório'),
  clientId: z.string().optional(),
  newClientName: z.string().optional(),
  start: z.string().min(1, 'Data de início é obrigatória'),
  end: z.string().min(1, 'Data de fim é obrigatória'),
  totalValue: z.string().optional(),
  deposit: z.string().optional(),
  status: z.string().min(1, 'Status é obrigatório'),
  professionalIds: z.array(z.string()).optional(),
  notes: z.string().optional(),
  createProposalFollowUp: z.boolean().optional(),
  proposalStart: z.string().optional(),
  proposalEnd: z.string().optional(),
  proposalNotes: z.string().optional(),
}).superRefine((data, ctx) => {
  const eventStart = new Date(data.start)
  const eventEnd = new Date(data.end)
  if (!Number.isNaN(eventStart.getTime()) && !Number.isNaN(eventEnd.getTime()) && eventEnd <= eventStart) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['end'],
      message: 'Data de fim deve ser maior que a data de início',
    })
  }

  if (data.category === 'event') {
    const total = Number((data.totalValue || '0').replace(',', '.'))
    if (Number.isNaN(total) || total < 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['totalValue'],
        message: 'Valor total não pode ser negativo',
      })
    }

    const deposit = Number((data.deposit || '0').replace(',', '.'))
    if (!Number.isNaN(total) && !Number.isNaN(deposit) && deposit > total) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['deposit'],
        message: 'Sinal não pode ser maior que o valor total',
      })
    }
  }

  if (data.createProposalFollowUp) {
    if (data.category !== 'visit') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['createProposalFollowUp'],
        message: 'Apenas visitas podem gerar envio de proposta',
      })
      return
    }

    if (!data.proposalStart) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['proposalStart'],
        message: 'Data de início da proposta é obrigatória',
      })
    }

    if (!data.proposalEnd) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['proposalEnd'],
        message: 'Data de fim da proposta é obrigatória',
      })
    }

    if (data.proposalStart && data.proposalEnd) {
      const proposalStart = new Date(data.proposalStart)
      const proposalEnd = new Date(data.proposalEnd)
      if (!Number.isNaN(proposalStart.getTime()) && !Number.isNaN(proposalEnd.getTime()) && proposalEnd <= proposalStart) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['proposalEnd'],
          message: 'Fim deve ser maior que início no envio da proposta',
        })
      }
    }
  }
})

type EventFormValues = z.infer<typeof eventSchema>

interface EventModalProps {
  isOpen: boolean
  onClose: () => void
  initialDate?: Date
  initialEvent?: any
  initialCategory?: EventCategory
  onSuccess: () => void
  onDelete?: () => void
}

export function EventModal({
  isOpen,
  onClose,
  initialDate,
  initialEvent,
  initialCategory = 'event',
  onSuccess,
  onDelete,
}: EventModalProps) {
  const [spaces, setSpaces] = useState<any[]>([])
  const [clients, setClients] = useState<any[]>([])
  const [professionals, setProfessionals] = useState<any[]>([])
  const [isNewClient, setIsNewClient] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [interestDates, setInterestDates] = useState<Array<{ date: string; spaceId: string; notes: string }>>([])
  const [showMore, setShowMore] = useState(false)

  const handleDeleteEvent = async () => {
    if (!initialEvent?.id) return
    if (!confirm('Tem certeza que deseja excluir esta marcação e todos os registros vinculados?')) return
    setIsDeleting(true)
    try {
      const res = await deleteEvent(initialEvent.id)
      if (!res.success) {
        alert(res.error || 'Erro ao excluir marcação')
        return
      }
      if (onDelete) {
        onDelete()
      } else {
        onSuccess()
      }
      onClose()
    } catch {
      alert('Erro ao excluir marcação')
    } finally {
      setIsDeleting(false)
    }
  }

  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<EventFormValues>({
    resolver: zodResolver(eventSchema),
    defaultValues: {
      category: initialCategory,
      status: getDefaultStatus(initialCategory),
      totalValue: '0',
      deposit: '0',
      professionalIds: [],
      createProposalFollowUp: false,
    }
  })

  const selectedProfessionals = watch('professionalIds') || []
  const selectedCategory = watch('category')
  const selectedStatus = watch('status')
  const shouldCreateProposal = watch('createProposalFollowUp')
  const selectedSpaceId = watch('spaceId')
  const selectedClientId = watch('clientId')
  const startValue = watch('start')
  const endValue = watch('end')
  const proposalStartValue = watch('proposalStart')
  const proposalEndValue = watch('proposalEnd')

  const pickerSpaceId = selectedSpaceId ? parseInt(selectedSpaceId, 10) : null
  const pickerClientId = selectedClientId ? parseInt(selectedClientId, 10) : null
  const pickerMode: 'event' | 'interest' =
    selectedCategory === 'event' ? 'event' : 'interest'

  // Só quando o modal abre. Antes rodava no mount: toda tela que mantém o
  // EventModal montado (agenda, lista de eventos) pagava três requisições de
  // dropdown no carregamento, mesmo que o usuário nunca abrisse o formulário.
  useEffect(() => {
    if (!isOpen) return
    let alive = true
    async function loadData() {
      const [spacesRes, clientsRes, professionalsRes] = await Promise.all([
        getSpaces(),
        getClients(),
        getProfessionals()
      ])
      if (!alive) return
      if (spacesRes.success) setSpaces(spacesRes.data || [])
      if (clientsRes.success) setClients(clientsRes.data || [])
      if (professionalsRes.success) setProfessionals(professionalsRes.data || [])
    }
    loadData()
    return () => {
      alive = false
    }
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return

    setIsNewClient(false)
    setInterestDates([])
    // Abre "Mais opções" automaticamente ao editar um evento que já tem
    // profissionais ou observações preenchidos.
    setShowMore(
      !!(
        initialEvent &&
        ((Array.isArray(initialEvent.professionals) && initialEvent.professionals.length > 0) ||
          initialEvent.notes)
      )
    )

    if (initialEvent) {
      const category = (initialEvent.category || 'event') as EventCategory
      setValue('title', initialEvent.title)
      setValue('category', category)
      setValue('spaceId', String(initialEvent.spaceId))
      setValue('clientId', initialEvent.clientId ? String(initialEvent.clientId) : '')
      setValue('start', toLocalDatetimeString(new Date(initialEvent.start)))
      setValue('end', toLocalDatetimeString(new Date(initialEvent.end)))
      setValue('totalValue', String(initialEvent.totalValue ?? 0))
      setValue('deposit', String(initialEvent.deposit ?? 0))
      setValue('status', initialEvent.status || getDefaultStatus(category))
      setValue('notes', initialEvent.notes || '')
      setValue('createProposalFollowUp', false)
      setValue('proposalStart', '')
      setValue('proposalEnd', '')
      setValue('proposalNotes', '')
      setValue(
        'professionalIds',
        initialEvent.professionals
          ? initialEvent.professionals.map((p: any) =>
              String(p.professionalId ?? p.professional?.id)
            )
          : []
      )
      return
    }

    const category = initialCategory
    const baseDate = initialDate ? new Date(initialDate) : new Date()
    const start = new Date(baseDate)
    const end = new Date(baseDate)
    end.setHours(end.getHours() + (category === 'event' ? 4 : 1))

    reset({
      title: category === 'visit' ? 'Visita ao espaço' : category === 'proposal' ? 'Enviar Proposta' : '',
      category,
      spaceId: '',
      clientId: '',
      newClientName: '',
      start: toLocalDatetimeString(start),
      end: toLocalDatetimeString(end),
      totalValue: '0',
      deposit: '0',
      status: getDefaultStatus(category),
      professionalIds: [],
      notes: '',
      createProposalFollowUp: false,
      proposalStart: '',
      proposalEnd: '',
      proposalNotes: '',
    })
  }, [isOpen, initialDate, initialEvent, initialCategory, setValue, reset])

  // As listas chegam depois do preenchimento acima. Um <select> não exibe um
  // valor cuja <option> ainda não existe, então Espaço e Cliente apareciam
  // vazios ao editar. Reaplica o valor atual (inclusive o que o usuário já
  // tiver escolhido) quando as opções ficam disponíveis.
  useEffect(() => {
    if (!isOpen) return
    if (spaces.length > 0) setValue('spaceId', getValues('spaceId') ?? '')
    if (clients.length > 0) setValue('clientId', getValues('clientId') ?? '')
  }, [isOpen, spaces, clients, setValue, getValues])

  useEffect(() => {
    const allowedStatuses = STATUS_OPTIONS_BY_CATEGORY[selectedCategory]
    const hasValidStatus = allowedStatuses.some((option) => option.value === selectedStatus)

    if (!hasValidStatus) {
      setValue('status', getDefaultStatus(selectedCategory))
    }

    if (selectedCategory !== 'visit') {
      setValue('createProposalFollowUp', false)
    }
  }, [selectedCategory, selectedStatus, setValue])

  const onSubmit = async (data: EventFormValues) => {
    try {
      let clientId = data.clientId ? parseInt(data.clientId, 10) : undefined

      if (isNewClient && data.newClientName) {
        const newClient = await createClient({ name: data.newClientName })
        if (newClient.success && newClient.data) {
          clientId = newClient.data.id
        }
      }

      const isFinancialEvent = data.category === 'event'
      const totalValue = isFinancialEvent
        ? Number((data.totalValue || '0').replace(',', '.'))
        : 0
      const deposit = isFinancialEvent
        ? Number((data.deposit || '0').replace(',', '.'))
        : 0

      const payload = {
        title: data.title,
        category: data.category,
        spaceId: parseInt(data.spaceId, 10),
        clientId,
        start: new Date(data.start),
        end: new Date(data.end),
        totalValue: Number.isNaN(totalValue) ? 0 : totalValue,
        deposit: Number.isNaN(deposit) ? 0 : deposit,
        status: data.status,
        paymentStatus: initialEvent?.paymentStatus || 'unpaid',
        contractStatus: initialEvent?.contractStatus || 'not_sent',
        notes: data.notes,
        professionalIds: isFinancialEvent && data.professionalIds
          ? data.professionalIds.map((id) => parseInt(id, 10))
          : [],
      }

      if (initialEvent) {
        const result = await updateEvent(initialEvent.id, payload)
        if (!result.success) {
          alert(result.error || 'Erro ao atualizar marcação')
          return
        }
      } else {
        const result = await createEvent(payload)
        if (!result.success) {
          alert(result.error || 'Erro ao criar marcação')
          return
        }
      }

      if (
        data.category === 'visit' &&
        data.createProposalFollowUp &&
        data.proposalStart &&
        data.proposalEnd
      ) {
        const selectedClient = clientId
          ? clients.find((client) => client.id === clientId)
          : null
        const clientName = selectedClient?.name || data.newClientName || 'Cliente'
        const proposalTitle = `Enviar Proposta - ${clientName}`
        const proposalNotes = data.proposalNotes || `Gerado a partir da visita: ${data.title}`

        await createEvent({
          title: proposalTitle,
          category: 'proposal',
          spaceId: parseInt(data.spaceId, 10),
          clientId,
          start: new Date(data.proposalStart),
          end: new Date(data.proposalEnd),
          totalValue: 0,
          deposit: 0,
          status: 'proposal_pending',
          paymentStatus: 'unpaid',
          contractStatus: 'not_sent',
          notes: proposalNotes,
          professionalIds: [],
        })
      }

      if (
        data.category === 'visit' &&
        interestDates.length > 0 &&
        clientId
      ) {
        await createManyInterestDates(
          interestDates
            .filter((d) => d.date && d.spaceId)
            .map((d) => ({
              clientId: clientId!,
              spaceId: parseInt(d.spaceId, 10),
              date: new Date(d.date),
              notes: d.notes || undefined,
            }))
        )
      }

      onSuccess()
      onClose()
    } catch (error) {
      console.error(error)
      alert('Erro ao salvar marcação')
    }
  }

  const statusOptions = STATUS_OPTIONS_BY_CATEGORY[selectedCategory]
  const showFinancialFields = selectedCategory === 'event'
  const showProfessionals = selectedCategory === 'event'
  const showProposalFlow = selectedCategory === 'visit'

  return (
    <Dialog.Root open={isOpen} onOpenChange={onClose}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[9999] bg-black/60 backdrop-blur-sm" />
        {/* `v2-vars`: o portal do Radix renderiza fora de `.v2-root`, então sem
            isso o modal aberto pela v2 sairia com as cores da v1. Fora de /v2 a
            classe não tem efeito — v2.css só é carregado por aquele layout. */}
        <Dialog.Content className="v2-vars fixed left-[50%] top-[50%] z-[10000] max-h-[85vh] w-full max-w-lg translate-x-[-50%] translate-y-[-50%] overflow-y-auto rounded-xl bg-[var(--card)] p-6 shadow-xl focus:outline-none border border-[var(--border)]">
          <div className="flex items-center justify-between mb-6">
            <Dialog.Title className="text-xl font-semibold text-[var(--foreground)]">
              {initialEvent ? 'Editar Marcação' : 'Nova Marcação'}
            </Dialog.Title>
            <Dialog.Close asChild>
              <button className="text-[var(--muted-foreground)] hover:text-[var(--foreground)] transition-colors rounded-lg p-1 hover:bg-[var(--secondary)]">
                <X className="h-5 w-5" />
              </button>
            </Dialog.Close>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="title">Título</Label>
                <Input id="title" {...register('title')} placeholder="Ex: Aniversário João" />
                {errors.title && <span className="text-sm text-red-500">{errors.title.message}</span>}
              </div>

              <div>
                <Label htmlFor="category">Categoria</Label>
                <select id="category" {...register('category')}>
                  {EVENT_CATEGORIES.map((category) => (
                    <option key={category.value} value={category.value}>
                      {category.label}
                    </option>
                  ))}
                </select>
                {errors.category && <span className="text-sm text-red-500">{errors.category.message}</span>}
              </div>
            </div>

            <div>
              <Label htmlFor="spaceId">Espaço</Label>
              <select id="spaceId" {...register('spaceId')}>
                <option value="">Selecione...</option>
                {spaces.map((space) => (
                  <option key={space.id} value={space.id}>{space.name}</option>
                ))}
              </select>
              {errors.spaceId && <span className="text-sm text-red-500">{errors.spaceId.message}</span>}
            </div>

            <div className="space-y-2">
              <Label>Cliente</Label>
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  {!isNewClient ? (
                    <select {...register('clientId')}>
                      <option value="">Selecione um cliente...</option>
                      {clients.map((client) => (
                        <option key={client.id} value={client.id}>{client.name}</option>
                      ))}
                    </select>
                  ) : (
                    <Input {...register('newClientName')} placeholder="Nome do novo cliente" />
                  )}
                </div>
                <Button type="button" variant="outline" onClick={() => setIsNewClient(!isNewClient)}>
                  {isNewClient ? 'Selecionar' : 'Novo'}
                </Button>
              </div>
            </div>

            {showProfessionals && showMore && (
              <div className="space-y-2">
                <Label>Profissionais</Label>
                {professionals.length === 0 ? (
                  <span className="text-sm text-muted-foreground">Nenhum profissional cadastrado</span>
                ) : (
                  <div className="grid gap-2 md:grid-cols-2">
                    {professionals.map((professional) => {
                      const professionalId = String(professional.id)
                      const isSelected = selectedProfessionals.includes(professionalId)

                      return (
                        <label
                          key={professional.id}
                          className="flex items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm"
                        >
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={(checked) => {
                              const next = new Set(selectedProfessionals)
                              if (checked) next.add(professionalId)
                              else next.delete(professionalId)
                              setValue('professionalIds', Array.from(next))
                            }}
                          />
                          <div className="flex flex-col">
                            <span className="font-medium text-foreground">{professional.name}</span>
                            <span className="text-xs text-muted-foreground">{professional.type}</span>
                          </div>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="start">Início</Label>
                <DateTimePicker
                  id="start"
                  value={startValue}
                  onChange={(v) => setValue('start', v, { shouldValidate: true })}
                  spaceId={pickerSpaceId}
                  ownerClientId={pickerClientId}
                  mode={pickerMode}
                />
                {errors.start && <span className="text-sm text-red-500">{errors.start.message}</span>}
              </div>
              <div>
                <Label htmlFor="end">Fim</Label>
                <DateTimePicker
                  id="end"
                  value={endValue}
                  onChange={(v) => setValue('end', v, { shouldValidate: true })}
                  spaceId={pickerSpaceId}
                  ownerClientId={pickerClientId}
                  mode={pickerMode}
                />
                {errors.end && <span className="text-sm text-red-500">{errors.end.message}</span>}
              </div>
            </div>

            {showFinancialFields ? (
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="totalValue">Valor Total (R$)</Label>
                  <Input id="totalValue" type="number" step="0.01" {...register('totalValue')} />
                  {errors.totalValue && <span className="text-sm text-red-500">{errors.totalValue.message}</span>}
                </div>
                <div>
                  <Label htmlFor="deposit">Sinal (R$)</Label>
                  <Input id="deposit" type="number" step="0.01" {...register('deposit')} />
                  {errors.deposit && <span className="text-sm text-red-500">{errors.deposit.message}</span>}
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-secondary/30 px-3 py-2 text-xs text-muted-foreground">
                Marcações de visita/proposta não exigem valor financeiro.
              </div>
            )}

            <div>
              <Label htmlFor="status">Status</Label>
              <select id="status" {...register('status')}>
                {statusOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            >
              <ChevronDown className={cn('h-4 w-4 transition-transform', showMore && 'rotate-180')} />
              {showMore
                ? 'Menos opções'
                : showProfessionals
                  ? 'Mais opções (profissionais, observações)'
                  : 'Mais opções (observações)'}
            </button>

            {showMore && (
              <div>
                <Label htmlFor="notes">Observações</Label>
                <Textarea id="notes" {...register('notes')} />
              </div>
            )}

            {showProposalFlow && (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <label className="flex items-center gap-3 text-sm">
                  <Checkbox
                    checked={Boolean(shouldCreateProposal)}
                    onCheckedChange={(checked) => setValue('createProposalFollowUp', Boolean(checked))}
                  />
                  Gerar lembrete de Enviar Proposta para esta visita
                </label>

                {shouldCreateProposal && (
                  <>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="proposalStart">Início (Enviar Proposta)</Label>
                        <DateTimePicker
                          id="proposalStart"
                          value={proposalStartValue ?? ''}
                          onChange={(v) => setValue('proposalStart', v, { shouldValidate: true })}
                          spaceId={pickerSpaceId}
                          ownerClientId={pickerClientId}
                          mode="interest"
                        />
                        {errors.proposalStart && <span className="text-sm text-red-500">{errors.proposalStart.message}</span>}
                      </div>
                      <div>
                        <Label htmlFor="proposalEnd">Fim (Enviar Proposta)</Label>
                        <DateTimePicker
                          id="proposalEnd"
                          value={proposalEndValue ?? ''}
                          onChange={(v) => setValue('proposalEnd', v, { shouldValidate: true })}
                          spaceId={pickerSpaceId}
                          ownerClientId={pickerClientId}
                          mode="interest"
                        />
                        {errors.proposalEnd && <span className="text-sm text-red-500">{errors.proposalEnd.message}</span>}
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="proposalNotes">Observação da Proposta</Label>
                      <Textarea id="proposalNotes" {...register('proposalNotes')} placeholder="Ex: enviar proposta com opção completa até 18h." />
                    </div>
                  </>
                )}
              </div>
            )}

            {selectedCategory === 'visit' && (
              <div className="space-y-3 rounded-lg border border-border p-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <CalendarDays className="h-4 w-4" />
                    Datas de Interesse
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const currentSpaceId = watch('spaceId') || ''
                      setInterestDates([...interestDates, { date: '', spaceId: currentSpaceId, notes: '' }])
                    }}
                  >
                    <Plus className="h-3 w-3" />
                    Adicionar
                  </Button>
                </div>

                {interestDates.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Nenhuma data de interesse adicionada. Adicione datas em que o cliente tem interesse em locar.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {interestDates.map((item, index) => (
                      <div key={index} className="flex items-start gap-2">
                        <div className="flex-1 grid grid-cols-2 gap-2">
                          <div>
                            <select
                              value={item.spaceId}
                              onChange={(e) => {
                                const updated = [...interestDates]
                                updated[index].spaceId = e.target.value
                                setInterestDates(updated)
                              }}
                            >
                              <option value="">Espaço...</option>
                              {spaces.map((space) => (
                                <option key={space.id} value={space.id}>{space.name}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <DatePicker
                              value={item.date}
                              onChange={(v) => {
                                const updated = [...interestDates]
                                updated[index].date = v
                                setInterestDates(updated)
                              }}
                              spaceId={item.spaceId ? parseInt(item.spaceId, 10) : null}
                              ownerClientId={pickerClientId}
                              mode="interest"
                              placeholder="Data"
                            />
                          </div>
                        </div>
                        <Input
                          className="w-32"
                          value={item.notes}
                          onChange={(e) => {
                            const updated = [...interestDates]
                            updated[index].notes = e.target.value
                            setInterestDates(updated)
                          }}
                          placeholder="Notas"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 shrink-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                          onClick={() => {
                            setInterestDates(interestDates.filter((_, i) => i !== index))
                          }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-4">
              {initialEvent ? (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={handleDeleteEvent}
                  disabled={isDeleting || isSubmitting}
                  className="gap-1"
                >
                  <Trash2 className="h-4 w-4" />
                  {isDeleting ? 'Excluindo...' : 'Excluir'}
                </Button>
              ) : (
                <div />
              )}
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={isSubmitting || isDeleting}>
                  {isSubmitting ? 'Salvando...' : 'Salvar'}
                </Button>
              </div>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
