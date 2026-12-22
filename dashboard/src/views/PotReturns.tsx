import { useState, type MouseEvent } from "react";
import positions from "../assets/pot-returns/positions.json";
import netChart from "../assets/pot-returns/net-per-game.png";
import depositChart from "../assets/pot-returns/per-deposit.png";
import "./PotReturns.css";

function signed(value: number, digits: number) {
  return (value >= 0 ? "+" : "−") + Math.abs(value).toLocaleString("en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

// Coordinates are fractions of the original chart images, including their margins.
const axisLeft = 0.092;
const axisWidth = 0.869;
const axisStart = 0.35;
const axisSpan = 79.3;

export default function PotReturns() {
  const [position, setPosition] = useState(57);
  const [draft, setDraft] = useState("57");
  const row = positions[position - 1];
  const markerLeft = `${100 * (axisLeft + (position - axisStart) * axisWidth / axisSpan)}%`;

  function select(value: number) {
    if (!Number.isFinite(value)) return;
    const next = Math.min(positions.length, Math.max(1, Math.round(value)));
    setPosition(next);
    setDraft(String(next));
  }

  function pick(event: MouseEvent<HTMLElement>, chart: "net" | "deposit") {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    const mainPosition = axisStart + (x - axisLeft) * axisSpan / axisWidth;
    if (chart === "net") {
      if (y >= 0.296 && y <= 0.828 && x >= axisLeft && x < 0.961) select(mainPosition);
    } else if (y >= 0.817 && y <= 0.887 && x >= 0.178 && x <= 0.514) {
      select(19.25 + (x - 0.178) * 21.5 / 0.336);
    } else if ((y >= 0.135 && y <= 0.34) || (y >= 0.453 && y <= 0.66) ||
      (y >= 0.768 && y <= 0.95 && !(x < 0.535 && y < 0.89))) {
      select(mainPosition);
    }
  }

  function marker(top: string, height: string) {
    return <span aria-hidden="true" className="pot-marker" style={{ left: markerLeft, top, height }} />;
  }

  return (
    <div className="pot-returns">
      <section className="hero-panel compact-hero-panel">
        <div>
          <h2>Pot returns</h2>
          <p>Return per game and per deposit across 1,203 observed games.</p>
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
        <figure onMouseMove={event => pick(event, "net")} onClick={event => pick(event, "net")}>
          <img src={netChart} alt="Expected net items per 100 games. The fitted return peaks at 57." />
          {marker("29.6%", "49.5%")}
        </figure>
        <p>Move the slider or point at any chart. The model peaks at <b>position 57</b>. The middle 95% of peak positions in 20,000 resamples fell between <b>54 and 59</b>. Timing and competition may change which positions you can secure.</p>
      </section>
      <section className="panel pot-chart-panel">
        <figure onMouseMove={event => pick(event, "deposit")} onClick={event => pick(event, "deposit")}>
          <img src={depositChart} alt="Pot finishing counts, conditional win probabilities and expected return on a single deposit." />
          {marker("13.5%", "18.1%")}
          {marker("45.3%", "18.1%")}
          {position < 42 ? marker("89.4%", "4%") : marker("76.8%", "16.6%")}
        </figure>
        <p>Move the slider, type a position or select a point on a main chart. The inset magnifies positions 20–40. Counts are observed. The model multiplies fitted reach probability by expected net items per deposit, including zero for games that finish early. Each target assumes one deposit at most. The estimated win chance divides smoothed endings at a position by smoothed rounds reaching it. The Gaussian fit uses a bandwidth of 3.48 items, chosen by cross-validation. ROI equals position × win probability − 1. The resampling assumes representative independent rounds and holds smoothing fixed. The 1,203-round sample has 19 breaks in scoreboard continuity.</p>
      </section>
    </div>
  );
}
