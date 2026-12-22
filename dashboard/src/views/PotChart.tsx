import {
  Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceArea, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { positions as data } from "../assets/pot-returns/report.json";

const firstGain = data.find(row => row.r > 0);
const detailCenter = firstGain ? Math.round(firstGain.k / 10) * 10 : 0;
const breakEvenDetail = data.filter(row => Math.abs(row.k - detailCenter) <= 10);
const sparseStart = data.find(row => row.n < 50)?.k;
export const peak = data.reduce((best, row) => row.net > best.net ? row : best);

const metrics = {
  net: { title: "Expected net items per 100 games", unit: "Net items", key: "net" },
  finishes: { title: "Where did the pot finish?", unit: "Observed rounds", key: "f" },
  chance: { title: "Estimated win chance", unit: "Win if reached", key: "p" },
  roi: { title: "Expected ROI on one deposit", unit: "ROI per deposit", key: "r" },
  detail: { title: "Break-even detail", unit: "ROI per deposit", key: "r" },
} as const;

export function PotChart({ metric, position, onSelect }: {
  metric: keyof typeof metrics;
  position: number;
  onSelect: (position: number) => void;
}) {
  const { title, unit, key } = metrics[metric];
  const detail = metric === "detail";
  const rows = detail ? breakEvenDetail : data;
  const percent = key === "p" || key === "r";
  if (detail && !firstGain) return null;
  const last = rows[rows.length - 1].k;
  const step = detail ? 5 : Math.max(10, Math.ceil(last / 100) * 10);
  const ticks = rows.map(row => row.k).filter(k => k === rows[0].k || k === last || k % step === 0);
  function pick(state: { activeLabel?: string | number } | null) {
    if (state?.activeLabel != null) onSelect(Number(state.activeLabel));
  }

  return (
    <figure className={detail ? "pot-plot pot-plot-detail" : "pot-plot"}>
      <figcaption>
        <h3>{title}</h3>
        {metric === "finishes" && <span className="pot-fit-key">Best-fit curve</span>}
        {metric === "net" && <span>Peak at {peak.k} · {peak.net.toFixed(1)} net items per 100 games</span>}
        {detail && firstGain && <span>First positive ROI at position {firstGain.k}</span>}
      </figcaption>
      <div className="pot-chart-canvas">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 10, right: 14, bottom: 18, left: 0 }}
            onMouseMove={pick} onMouseDown={pick} onClick={pick}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="k" stroke="var(--chart-axis)" tick={{ fontSize: 12 }}
              ticks={ticks}
              minTickGap={12} label={{ value: "Deposit position", position: "insideBottom", offset: -12, fontSize: 12, fill: "var(--text-muted)" }} />
            <YAxis stroke="var(--chart-axis)" tick={{ fontSize: 12 }} width={percent ? 58 : 40}
              tickFormatter={value => Number(value).toLocaleString("en-GB") + (percent ? "%" : "")} />
            {!detail && sparseStart !== undefined && <ReferenceArea x1={sparseStart} x2={data[data.length - 1].k} fill="var(--chart-axis)" fillOpacity={0.12} />}
            <Tooltip cursor={false} labelFormatter={label => `Position ${label}`}
              contentStyle={{ background: "var(--chart-tooltip-bg)", borderColor: "var(--chart-tooltip-border)", borderRadius: 6 }}
              formatter={(value, name) => [Number(value).toLocaleString("en-GB", { maximumFractionDigits: 2 }) + (percent ? "%" : ""), name]} />
            {metric === "chance" ? (
              <Line dataKey={key} name={unit} stroke="var(--pot-positive)" strokeWidth={2.5} dot={false} isAnimationActive={false} />
            ) : (
              <Bar dataKey={key} name={unit} isAnimationActive={false}>
                {rows.map(row => <Cell key={row.k} fill={row[key] < 0 ? "var(--pot-negative)" : "var(--pot-positive)"} />)}
              </Bar>
            )}
            {metric === "finishes" && <Line dataKey="fittedEndings" name="Fitted rounds" type="monotone"
              stroke="var(--pot-fit)" strokeWidth={2.5} dot={false} isAnimationActive={false} />}
            {(key === "r" || key === "net") && <ReferenceLine y={0} stroke="var(--chart-axis)" />}
            <ReferenceLine x={position} stroke="var(--text-strong)" strokeDasharray="3 3" isFront />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
