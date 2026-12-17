"use client";

// Recharts is large; this module is loaded lazily so pages without charts do not download it.
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export function PointsAreaChart({ data }: { data: Array<{ month: string; points: number }> }) {
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs><linearGradient id="pointFill" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#2d7250" stopOpacity=".32" /><stop offset="95%" stopColor="#2d7250" stopOpacity="0" /></linearGradient></defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e7ebe4" />
          <XAxis dataKey="month" axisLine={false} tickLine={false} />
          <YAxis axisLine={false} tickLine={false} />
          <Tooltip />
          <Area type="monotone" dataKey="points" name="取得綠點" stroke="#2d7250" strokeWidth={3} fill="url(#pointFill)" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BudgetBarChart({ data, labelFor }: { data: Array<{ name: string; funds: number }>; labelFor: (name: string) => string }) {
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="name" axisLine={false} tickLine={false} interval={0} minTickGap={0} height={42} tickMargin={8} tick={{ fontSize: 12 }} tickFormatter={(value) => labelFor(String(value))} />
          <YAxis axisLine={false} tickLine={false} />
          <Tooltip />
          <Bar dataKey="funds" name="計畫預算" fill="#2d7250" radius={[8, 8, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
