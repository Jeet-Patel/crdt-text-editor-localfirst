import { RGA } from "../crdt/rga";
import { FugueMaxSimple } from "./fugue-max";

export interface AlgorithmRun {
  name: string;
  aLocal: string;
  bLocal: string;
  aFinal: string;
  bFinal: string;
  converged: boolean;
  contiguous: boolean;
}

export interface AnomalyResult {
  rga: AlgorithmRun;
  fugue: AlgorithmRun;
  rgaExpected: string;
}

function runRGAScenario(): AlgorithmRun {
  const a = new RGA("A");
  const b = new RGA("B");

  const seed = a.localInsert(0, "Z").ops;
  for (const op of seed) b.applyRemote(op);

  const aOps = [
    ...a.localInsert(0, "a").ops,
    ...a.localInsert(0, "b").ops,
  ];
  const bOps = [
    ...b.localInsert(0, "c").ops,
    ...b.localInsert(0, "d").ops,
  ];

  const aLocal = a.toString();
  const bLocal = b.toString();

  for (const op of bOps) a.applyRemote(op);
  for (const op of aOps) b.applyRemote(op);

  const aFinal = a.toString();
  const bFinal = b.toString();
  return {
    name: "RGA",
    aLocal,
    bLocal,
    aFinal,
    bFinal,
    converged: aFinal === bFinal,
    contiguous: isContiguous(aFinal),
  };
}

function runFugueScenario(): AlgorithmRun {
  const a = new FugueMaxSimple<string>("A");
  const b = new FugueMaxSimple<string>("B");

  a.insert(0, "Z");
  b.mergeFrom(a);

  a.insert(0, "a");
  a.insert(0, "b");
  const aLocal = a.text();

  b.insert(0, "c");
  b.insert(0, "d");
  const bLocal = b.text();

  a.mergeFrom(b);
  b.mergeFrom(a);

  const aFinal = a.text();
  const bFinal = b.text();
  return {
    name: "FugueMax",
    aLocal,
    bLocal,
    aFinal,
    bFinal,
    converged: aFinal === bFinal,
    contiguous: isContiguous(aFinal),
  };
}

function isContiguous(s: string): boolean {
  if (!s.endsWith("Z")) return false;
  const prefix = s.slice(0, -1);
  if (prefix.length !== 4) return false;
  const aChars = ["a", "b"];
  const bChars = ["c", "d"];
  let currentAuthor: "a" | "b" | null = null;
  let saw = { a: false, b: false };
  for (const ch of prefix) {
    const author = aChars.includes(ch) ? "a" : bChars.includes(ch) ? "b" : null;
    if (author === null) return false;
    if (currentAuthor === null) {
      currentAuthor = author;
    } else if (currentAuthor !== author) {
      if (saw[author]) return false;
      currentAuthor = author;
    }
    saw[author] = true;
  }
  return true;
}

export function runAnomalyDemo(): AnomalyResult {
  return {
    rga: runRGAScenario(),
    fugue: runFugueScenario(),
    rgaExpected: "dbcaZ",
  };
}

export function renderAnomalyResult(target: HTMLElement, r: AnomalyResult): void {
  const esc = (s: string) =>
    s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]!));
  const matchExpected = r.rga.aFinal === r.rgaExpected;

  target.innerHTML = `
    <style>
      .anomaly-demo { font: 14px/1.55 system-ui, sans-serif; }
      .anomaly-demo .grid { display: grid; grid-template-columns: 1fr 32px 1fr; gap: 16px; align-items: stretch; margin-bottom: 16px; }
      .anomaly-demo .grid .arrow { display: flex; align-items: center; justify-content: center; font: 20px ui-monospace, monospace; color: var(--ink-muted, #5a5e64); }
      .anomaly-demo .panel { padding: 14px 16px; border-radius: 4px; border: 1px solid; }
      .anomaly-demo .panel.bad { background: var(--soft-anomaly, #f7e9e3); border-color: #e3b9af; }
      .anomaly-demo .panel.ok  { background: var(--soft-fix, #e6f1ea); border-color: #b6d4c1; }
      .anomaly-demo .panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 10px; padding-bottom: 8px; border-bottom: 1px solid; }
      .anomaly-demo .panel-head > div { flex: 1; min-width: 0; }
      .anomaly-demo .panel-cite { white-space: nowrap; }
      .anomaly-demo .panel.bad .panel-head { border-color: #e3b9af; }
      .anomaly-demo .panel.ok  .panel-head { border-color: #b6d4c1; }
      .anomaly-demo .panel-name { font-weight: 700; font-size: 15px; }
      .anomaly-demo .panel-cite { font-size: 11px; color: var(--ink-muted, #5a5e64); font-family: ui-monospace, monospace; }
      .anomaly-demo .verdict { font-size: 10px; font-weight: 700; padding: 2px 8px; border-radius: 999px; letter-spacing: 0.06em; text-transform: uppercase; }
      .anomaly-demo .panel.bad .verdict { color: #b8412e; background: #f4d5cc; }
      .anomaly-demo .panel.ok .verdict  { color: #2d6e4c; background: #c9e3d2; }
      .anomaly-demo .row { font: 13px/1.7 ui-monospace, "SF Mono", Menlo, monospace; }
      .anomaly-demo .row .lbl { color: var(--ink-muted, #5a5e64); }
      .anomaly-demo .str { font-weight: 700; padding: 1px 5px; background: rgba(255,255,255,0.7); border: 1px solid rgba(0,0,0,0.08); border-radius: 3px; }
      .anomaly-demo .panel.bad .str.final { color: #b8412e; }
      .anomaly-demo .panel.ok  .str.final { color: #2d6e4c; }
      .anomaly-demo .ok-tick { color: #2d6e4c; }
      .anomaly-demo .bad-tick { color: #b8412e; }
      .anomaly-demo .takeaway { font-size: 13px; line-height: 1.6; color: var(--ink, #1c1d1f); padding: 12px 16px; background: #faf7f0; border: 1px solid #d8d2c4; border-radius: 4px; }
      .anomaly-demo .takeaway strong { color: var(--ink, #1c1d1f); }
    </style>
    <div class="anomaly-demo">
      <div class="grid">
        ${renderPanel(r.rga, esc, false, "Roh et al. 2011")}
        <div class="arrow">→</div>
        ${renderPanel(r.fugue, esc, true, "Weidner et al. 2023")}
      </div>
      <div class="takeaway">
        Same input — replica A typed <code>"ba"</code> at position 0, replica B typed <code>"dc"</code>
        at position 0, both before <code>Z</code>. RGA's same-parent-sibling tie-break weaves the
        two backward chains into <code>${esc(r.rgaExpected)}</code>; the Day-2 property test locks
        this in (<span class="${matchExpected ? "ok-tick" : "bad-tick"}">${matchExpected ? "matches" : "DRIFTED"}</span>).
        FugueMax adds an <code>originLeft</code>/<code>originRight</code> pair plus a side marker —
        same input, words stay contiguous.
      </div>
    </div>
  `;
}

function renderPanel(run: AlgorithmRun, esc: (s: string) => string, _expectFix: boolean, citation: string): string {
  const cssClass = run.contiguous ? "ok" : "bad";
  const verdict = run.contiguous ? "contiguous" : "interleaved";
  return `
    <div class="panel ${cssClass}">
      <div class="panel-head">
        <div>
          <div class="panel-name">${esc(run.name)}</div>
          <div class="panel-cite">${esc(citation)}</div>
        </div>
        <span class="verdict">${verdict}</span>
      </div>
      <div class="row"><span class="lbl">A typed </span><span class="str">${esc(run.aLocal)}</span></div>
      <div class="row"><span class="lbl">B typed </span><span class="str">${esc(run.bLocal)}</span></div>
      <div class="row"><span class="lbl">merged </span><span class="str final">${esc(run.aFinal)}</span></div>
      <div class="row"><span class="lbl">converged </span><span class="${run.converged ? "ok-tick" : "bad-tick"}">${run.converged ? "yes" : "NO"}</span></div>
    </div>
  `;
}
