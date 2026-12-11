'use client';

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';

type DataPoint = {
  label: string;
  views: number;
  [key: string]: unknown;
};

const TOOLTIP_STYLE = {
  background: 'var(--popover)',
  border: '1px solid var(--border)',
  borderRadius: '10px',
  color: 'var(--popover-foreground)',
  fontSize: '12px',
  padding: '8px 12px',
  backdropFilter: 'blur(12px)',
  boxShadow: '0 10px 30px -10px rgba(0, 0, 0, 0.25)',
};

const AXIS_TICK = { fill: 'var(--muted-foreground)', fontSize: 11 };
const GRID_STROKE = 'var(--border)';
const CURSOR_FILL = { fill: 'color-mix(in oklab, var(--primary) 8%, transparent)' };

export function BarChartWidget({
  data,
  height = 200,
  maxBarSize = 40,
  xInterval,
  tooltipLabelKey = 'fullLabel',
}: {
  data: DataPoint[];
  height?: number;
  maxBarSize?: number;
  xInterval?: number;
  tooltipLabelKey?: string;
}) {
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID_STROKE} vertical={false} />
          <XAxis
            dataKey="label"
            axisLine={false}
            tickLine={false}
            tick={AXIS_TICK}
            interval={xInterval}
          />
          <YAxis allowDecimals={false} axisLine={false} tickLine={false} tick={AXIS_TICK} />
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            cursor={CURSOR_FILL}
            formatter={(value) => [`${value} views`, '']}
            labelFormatter={(_, payload) => (payload?.[0]?.payload as Record<string, string>)?.[tooltipLabelKey] || ''}
            itemStyle={{ color: 'var(--popover-foreground)' }}
            labelStyle={{ color: 'var(--muted-foreground)' }}
          />
          <Bar dataKey="views" fill="var(--primary)" radius={[6, 6, 0, 0]} maxBarSize={maxBarSize} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
