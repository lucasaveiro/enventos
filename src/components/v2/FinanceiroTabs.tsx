import Link from 'next/link'

const TABS = [
  { key: 'caixa', label: 'Caixa', href: '/v2/financeiro' },
  { key: 'indicadores', label: 'Indicadores por espaço', href: '/v2/financeiro?ver=indicadores' },
] as const

/** Título e abas do Financeiro. A aba mora na URL, como o período. */
export function FinanceiroTabs({ active }: { active: (typeof TABS)[number]['key'] }) {
  return (
    <>
      <h1 className="v2-h1 mb-3">Financeiro</h1>
      <nav className="mb-4 flex items-center gap-1 border-b" style={{ borderColor: 'var(--v2-line)' }}>
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            aria-current={active === t.key ? 'page' : undefined}
            className="-mb-px border-b-2 px-3 py-2 text-[14px] font-semibold transition-colors"
            style={{
              borderColor: active === t.key ? 'var(--v2-accent)' : 'transparent',
              color: active === t.key ? 'var(--v2-accent)' : 'var(--v2-text-2)',
            }}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </>
  )
}
