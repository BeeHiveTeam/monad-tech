interface MetricTooltipProps {
  active?: boolean;
  payload?: { value: number }[];
  label?: string;
  color: string;
  unit: string;
  digits: number;
}

export default function MetricTooltip({ active, payload, label, color, unit, digits }: MetricTooltipProps) {
  if (!active || !payload?.length || payload[0].value == null) return null;
  return (
    <div style={{
      background: 'var(--surface2)', border: '1px solid var(--border)',
      borderRadius: 6, padding: '6px 10px', fontSize: 12,
    }}>
      <div style={{ color: 'var(--text-muted)', marginBottom: 2 }}>{label}</div>
      <div style={{ color, fontFamily: 'DM Mono, monospace', fontSize: 13 }}>
        {payload[0].value.toFixed(digits)}{unit}
      </div>
    </div>
  );
}
