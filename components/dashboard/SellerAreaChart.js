'use client';

import {
    AreaChart,
    Area,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip as RechartsTooltip,
    ResponsiveContainer,
} from 'recharts';

export default function SellerAreaChart({ data = [], showGrid = false, decimalPlaces = 0 }) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                <defs>
                    <linearGradient id="sellerGtvGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#1daddd" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#1daddd" stopOpacity={0} />
                    </linearGradient>
                </defs>
                {showGrid && (
                    <CartesianGrid stroke="rgba(255,255,255,0.04)" strokeDasharray="4 4" vertical={false} />
                )}
                <XAxis
                    dataKey="label"
                    tick={{ fill: '#4b636c', fontSize: 10, fontWeight: 700 }}
                    axisLine={false}
                    tickLine={false}
                />
                <YAxis
                    tick={{ fill: '#4b636c', fontSize: 10, fontWeight: 700 }}
                    axisLine={false}
                    tickLine={false}
                    width={40}
                />
                <RechartsTooltip
                    contentStyle={{
                        backgroundColor: '#0f1c1f',
                        border: '1px solid rgba(255,255,255,0.08)',
                        borderRadius: '10px',
                        fontSize: '10px',
                        fontWeight: 700,
                        color: '#e2e8f0',
                        padding: '6px 10px',
                        boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
                        ...(showGrid ? { backdropFilter: 'blur(12px)' } : {}),
                    }}
                    labelStyle={{ display: 'none' }}
                    itemStyle={{ color: '#e2e8f0', fontWeight: 700 }}
                    formatter={(v) => [
                        decimalPlaces > 0
                            ? `₵${Number(v).toFixed(decimalPlaces)}`
                            : `₵${Number(v).toLocaleString()}`,
                        'Earnings',
                    ]}
                />
                <Area
                    type="monotone"
                    dataKey="val"
                    stroke="#1daddd"
                    strokeWidth={2.5}
                    fill="url(#sellerGtvGrad)"
                    dot={false}
                    activeDot={{ r: 4 }}
                />
            </AreaChart>
        </ResponsiveContainer>
    );
}
