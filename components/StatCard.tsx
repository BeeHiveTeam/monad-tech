interface Props {
  label: string;
  value: string | number;
  sub?: string;
  unit?: string;
  icon?: React.ReactNode;
  accent?: boolean;
}

export default function StatCard({ label, value, sub, icon, accent, unit }: Props) {
  return (
    <div className="card card-hover stat-card" style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span className="stat-card-label" style={{ fontSize: 12, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
          {label}
        </span>
        {icon && <span style={{ color: 'var(--gold)', opacity: 0.7 }}>{icon}</span>}
      </div>
      <div className="stat-card-value" style={{
        fontSize: 28, fontFamily: 'var(--font-heading)', letterSpacing: '-0.025em',
        color: accent ? 'var(--gold)' : 'var(--text)',
        lineHeight: 1,
      }}>
        {value}{unit && value !== '—' && <small className="stat-unit"> {unit}</small>}
      </div>
      {sub && (
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{sub}</div>
      )}
    </div>
  );
}
