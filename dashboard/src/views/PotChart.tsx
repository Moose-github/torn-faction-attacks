import {
  Area, Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceArea, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { positions, rounds } from "../assets/pot-returns/report.json";

export const potPositions = positions.map(row => ({ ...row, observedReach: 100 * row.n / rounds }));

export const lowReachPercent = 5;
const sparseStart = potPositions.find(row => row.observedReach < lowReachPercent)?.k;
const last = potPositions[potPositions.length - 1].k;
const step = Math.max(10, Math.ceil(last / 100) * 10);
const ticks = potPositions.map(row => row.k).filter(k => k === 1 || k === last || k % step === 0);
export const peak = potPositions.reduce((best, row) => row.net > best.net ? row : best);

const metrics = {
  net: { title: "Expected net items per 100 games", unit: "Net items per 100 games", key: "net" },
  finishes: { title: "Where did the pot finish?", unit: "Observed rounds", key: "f" },
  observedReach: { title: "Observed reach", unit: "Rounds reaching position", key: "observedReach" },
  chance: { title: "Estimated win chance if reached", unit: "Win if reached", key: "p" },
  roi: { title: "Expected ROI on one deposit", unit: "ROI per deposit", key: "r" },
} as const;

export function PotChart({ metric, position, onSelect }: {
  metric: keyof typeof metrics;
  position: number;
  onSelect: (position: number) => void;
}) {
  const { title, unit, key } = metrics[metric];
  const reachPlot = metric === "observedReach";
  const percent = reachPlot || key === "p" || key === "r";
  const selected = potPositions[position - 1];
  function pick(state: { activeLabel?: string | number } | null) {
    if (state?.activeLabel != null) onSelect(Number(state.activeLabel));
  }

  return (
    <figure className="pot-plot">
      <figcaption>
        <h3>{title}</h3>
        {reachPlot && <span>{selected.n.toLocaleString("en-GB")} of {rounds.toLocaleString("en-GB")} rounds reached position {position} ({selected.observedReach.toFixed(2)}%)</span>}
        {metric === "chance" && <span>{selected.p.toFixed(2)}% at position {position}</span>}
        {metric === "finishes" && <span className="pot-fit-key">Best-fit curve</span>}
        {metric === "net" && <span>Peak at position {peak.k} · {peak.net.toFixed(2)} net items per 100 games</span>}
      </figcaption>
      <div className="pot-chart-canvas">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={potPositions} margin={{ top: 10, right: 14, bottom: reachPlot ? 4 : 18, left: 0 }}
            onMouseMove={pick} onMouseDown={pick} onClick={pick}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="k" hide={reachPlot} stroke="var(--chart-axis)" tick={{ fontSize: 13, fill: "var(--pot-secondary)" }}
              ticks={ticks}
              minTickGap={14} label={{ value: "Deposit position", position: "insideBottom", offset: -12, fontSize: 14, fill: "var(--pot-secondary)" }} />
            <YAxis stroke="var(--chart-axis)" tick={{ fontSize: 13, fill: "var(--pot-secondary)" }} width={percent ? 62 : 44}
              domain={reachPlot ? [0, 100] : undefined} ticks={reachPlot ? [0, 25, 50, 75, 100] : undefined}
              tickFormatter={value => Number(value).toLocaleString("en-GB") + (percent ? "%" : "")} />
            {sparseStart !== undefined && <ReferenceArea x1={sparseStart} x2={last} fill="var(--chart-axis)" fillOpacity={0.12} />}
            <Tooltip cursor={false} labelFormatter={label => reachPlot
              ? `${potPositions[Number(label) - 1]?.n.toLocaleString("en-GB")} of ${rounds.toLocaleString("en-GB")} rounds reached position ${label}`
              : `Position ${label}`}
              contentStyle={{ background: "var(--chart-tooltip-bg)", borderColor: "var(--chart-tooltip-border)", borderRadius: 6 }}
              itemStyle={{ color: "var(--text-main)" }} labelStyle={{ color: "var(--text-strong)", fontWeight: 600 }}
              formatter={(value, name) => [Number(value).toLocaleString("en-GB", { maximumFractionDigits: 2 }) + (percent ? "%" : ""), name]} />
            {reachPlot ? (
              <Area type="stepAfter" dataKey={key} name={unit} stroke="var(--pot-positive)" strokeWidth={2.5}
                fill="var(--pot-positive)" fillOpacity={0.12} isAnimationActive={false} />
            ) : metric === "chance" ? (
              <Line dataKey={key} name={unit} stroke="var(--pot-positive)" strokeWidth={2.5} dot={false} isAnimationActive={false} />
            ) : (
              <Bar dataKey={key} name={unit} isAnimationActive={false}>
                {potPositions.map(row => <Cell key={row.k} fill={row[key] < 0 ? "var(--pot-negative)" : "var(--pot-positive)"} />)}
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
