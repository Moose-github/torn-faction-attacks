import { useState } from "react";
import { firstDate, lastDate, rounds } from "../assets/pot-returns/report.json";
import { lowReachPercent, peak, PotChart, potPositions } from "./PotChart";
import "./PotReturns.css";

const breakEven = potPositions.find(row => row.r >= 0);

function signed(value: number, digits: number) {
  return (value >= 0 ? "+" : "−") + Math.abs(value).toLocaleString("en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export default function PotReturns() {
  const [position, setPosition] = useState(peak.k);
  const [draft, setDraft] = useState(String(peak.k));
  const row = potPositions[position - 1];

  function select(value: number) {
    if (!Number.isFinite(value)) return;
    const next = Math.min(potPositions.length, Math.max(1, Math.round(value)));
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
      <section className="panel pot-breakdown" aria-labelledby="pot-breakdown-title">
        <h3 id="pot-breakdown-title">Pot breakdown</h3>
        <p>These estimates are based purely on item counts. Use the cheapest items you can. The estimates assume the items you win are just as cheap, so any valuable items are bonus profit.</p>
        <p>{breakEven
          ? <>With the current data, <strong>position {breakEven.k}</strong> is the first deposit position expected to break even or better.</>
          : <>With the current data, no deposit position is expected to break even.</>}</p>
        <p>My strategy is to wait until there are <strong>27–30 items</strong> in the pot, then click <strong>Add</strong> repeatedly. I find my next items usually land around positions <strong>42 and 60</strong>. Adjust when you start clicking depending on how fast the pot is moving.</p>
      </section>
      <section className="panel pot-controls" aria-label="Deposit position and estimated returns">
        <div className="pot-metrics">
          <div>
            <label htmlFor="pot-position">Deposit position</label>
            <div className="pot-stepper">
              <button className="panel-action-button" aria-label="Previous position" disabled={position === 1} onClick={() => select(position - 1)}>−</button>
              <input id="pot-position" type="number" min={1} max={potPositions.length} value={draft}
                onChange={event => setDraft(event.target.value)}
                onBlur={() => select(Number(draft))}
                onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
              <button className="panel-action-button" aria-label="Next position" disabled={position === potPositions.length} onClick={() => select(position + 1)}>+</button>
            </div>
          </div>
          <div><span>Rounds reaching this position</span><strong>{row.observedReach.toFixed(2)}%</strong>
            <small>{row.n.toLocaleString("en-GB")} of {rounds.toLocaleString("en-GB")} rounds</small>
          </div>
          <div><span>Est. win chance if reached</span><strong>{row.p.toFixed(2)}%</strong></div>
          <div><span>ROI per deposit</span><strong className={row.r >= 0 ? "pot-gain" : "pot-loss"}>{signed(row.r, 2)}%</strong></div>
          <div><span>Expected net items per 100 games</span><strong className={row.net >= 0 ? "pot-gain" : "pot-loss"}>{signed(row.net, 2)}</strong></div>
        </div>
        <input type="range" aria-label="Choose a deposit position" min={1} max={potPositions.length}
          value={position} onChange={event => select(event.target.valueAsNumber)} />
        <p>{position - 1} {position === 2 ? "item" : "items"} already in the pot · {row.f} {row.f === 1 ? "round" : "rounds"} ended here.
          {row.observedReach < lowReachPercent && <strong> Fewer than {lowReachPercent}% of recorded rounds reached this position.</strong>}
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
        <p className="pot-shading-note">The shaded area marks deposit positions reached in fewer than {lowReachPercent}% of recorded rounds.</p>
      </section>
    </div>
  );
}
