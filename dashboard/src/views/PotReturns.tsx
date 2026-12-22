import { useState } from "react";
import { positions, firstDate, lastDate, rounds, bandwidth, continuityBreaks } from "../assets/pot-returns/report.json";
import { peak, PotChart } from "./PotChart";
import "./PotReturns.css";

function signed(value: number, digits: number) {
  return (value >= 0 ? "+" : "−") + Math.abs(value).toLocaleString("en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export default function PotReturns() {
  const [position, setPosition] = useState(peak.k);
  const [draft, setDraft] = useState(String(peak.k));
  const row = positions[position - 1];

  function select(value: number) {
    if (!Number.isFinite(value)) return;
    const next = Math.min(positions.length, Math.max(1, Math.round(value)));
    setPosition(next);
    setDraft(String(next));
  }

  return (
    <div className="pot-returns">
      <section className="hero-panel compact-hero-panel">
        <div>
          <h2>Pot returns</h2>
          <p>Return per game and per deposit across {rounds.toLocaleString("en-GB")} games observed from {firstDate} to {lastDate} (UTC).</p>
        </div>
      </section>
      <section className="panel pot-controls" aria-label="Deposit position and estimated returns">
        <div className="pot-metrics">
          <div>
            <label htmlFor="pot-position">Deposit position</label>
            <div className="pot-stepper">
              <button className="panel-action-button" aria-label="Previous position" disabled={position === 1} onClick={() => select(position - 1)}>−</button>
              <input id="pot-position" type="number" min={1} max={positions.length} value={draft}
                onChange={event => setDraft(event.target.value)}
                onBlur={() => select(Number(draft))}
                onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
              <button className="panel-action-button" aria-label="Next position" disabled={position === positions.length} onClick={() => select(position + 1)}>+</button>
            </div>
          </div>
          <div><span>Est. chance to reach</span><strong>{row.reach.toFixed(2)}%</strong></div>
          <div><span>Win if reached</span><strong>{row.p.toFixed(2)}%</strong></div>
          <div><span>ROI per deposit</span><strong className={row.r >= 0 ? "pot-gain" : "pot-loss"}>{signed(row.r, 2)}%</strong></div>
          <div><span>Net items / game</span><strong className={row.net >= 0 ? "pot-gain" : "pot-loss"}>{signed(row.net / 100, 3)}</strong></div>
        </div>
        <input type="range" aria-label="Choose a deposit position" min={1} max={positions.length}
          value={position} onChange={event => select(event.target.valueAsNumber)} />
        <p>{position - 1} already in pot · {signed(row.net, 2)} net items per 100 games · Observed: {row.n} reached, {row.f} ended here
          {row.n < 50 && <strong> · Very few observations here.</strong>}
        </p>
      </section>
      <section className="panel pot-chart-panel">
        <PotChart metric="net" position={position} onSelect={select} />
        <PotChart metric="finishes" position={position} onSelect={select} />
        <section className="pot-probabilities" aria-label="Reach and win chance by deposit position">
          <PotChart metric="observedReach" position={position} onSelect={select} />
          <PotChart metric="chance" position={position} onSelect={select} />
        </section>
        <PotChart metric="roi" position={position} onSelect={select} />
        <PotChart metric="detail" position={position} onSelect={select} />
        <p>Move the slider, type a position or select a point on a chart. Shading marks positions reached by fewer than 50 rounds. Counts are observed. The model multiplies fitted reach probability by expected net items per deposit, including zero for games that finish early. Each target assumes one deposit at most. The estimated win chance divides smoothed endings at a position by smoothed rounds reaching it. The Gaussian fit uses a bandwidth of {bandwidth.toFixed(2)} items, chosen by cross-validation. ROI equals position × win probability − 1. The sample has {continuityBreaks} breaks in scoreboard continuity.</p>
      </section>
    </div>
  );
}
