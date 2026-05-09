import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { RGA } from "../crdt/rga";

const SNAPSHOT_EVERY = 1300;
const BATCH_SIZE = 5000;

interface Snapshot {
  opIdx: number;
  text: string;
  runCount: number;
}

type Edit = [number, number, string?];

export function mountHistoryScrubber(target: HTMLElement): void {
  target.innerHTML = `
    <style>
      .scrubber { font: 14px/1.5 system-ui, sans-serif; }
      .scrubber .progress { margin: 0 0 14px; }
      .scrubber .progress .bar { height: 4px; background: var(--rule, #d8d2c4); border-radius: 999px; overflow: hidden; }
      .scrubber .progress .fill { height: 100%; background: var(--accent, #2a4d70); transition: width 0.1s; }
      .scrubber .progress .label { font-size: 12px; color: var(--ink-muted, #5a5e64); margin-top: 6px; font-family: ui-monospace, Menlo, monospace; }
      .scrubber .controls { display: grid; grid-template-columns: 1fr auto; gap: 14px; align-items: center; padding: 0 0 14px; border-bottom: 1px solid var(--rule-soft, #ede6d3); margin-bottom: 14px; }
      .scrubber input[type="range"] { width: 100%; }
      .scrubber button { padding: 6px 14px; font: 13px system-ui; border: 1px solid var(--rule, #d8d2c4); border-radius: 3px; background: var(--ink, #1c1d1f); color: var(--bg, #faf7f0); cursor: pointer; font-weight: 500; }
      .scrubber button:hover { background: var(--accent, #2a4d70); border-color: var(--accent, #2a4d70); }
      .scrubber .stats { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: var(--ink-muted, #5a5e64); margin-bottom: 12px; }
      .scrubber .stats .pill { display: inline-block; margin-right: 12px; padding: 2px 8px; border-radius: 3px; background: var(--bg, #faf7f0); border: 1px solid var(--rule, #d8d2c4); }
      .scrubber .stats .pill .num { font-weight: 700; color: var(--ink, #1c1d1f); }
      .scrubber .editor { border: 1px solid var(--rule, #d8d2c4); border-radius: 3px; overflow: hidden; max-height: 320px; background: #fff; }
      .scrubber .cm-editor { max-height: 320px; background: transparent; }
      .scrubber .cm-content { font: 12px/1.5 ui-monospace, Menlo, monospace; padding: 12px; }
    </style>
    <div class="scrubber">
      <div class="progress" id="scrub-progress">
        <div class="bar"><div class="fill" id="scrub-progress-fill" style="width: 0%"></div></div>
        <div class="label" id="scrub-progress-label">⏳ pre-computing snapshots… (one-time cost)</div>
      </div>
      <div class="controls" id="scrub-toolbar" style="display: none;">
        <input id="scrub-slider" type="range" min="0" max="0" step="1" value="0" />
        <button id="scrub-play">▶ Play 30s</button>
      </div>
      <div class="stats" id="scrub-stats" style="display: none;">
        <span class="pill">op <span class="num" id="scrub-stat-op">0 / 0</span></span>
        <span class="pill">chars <span class="num" id="scrub-stat-len">0</span></span>
        <span class="pill">runs <span class="num" id="scrub-stat-runs">0</span></span>
      </div>
      <div class="editor" id="scrub-editor"></div>
    </div>
  `;

  const fillEl = target.querySelector("#scrub-progress-fill") as HTMLElement;
  const labelEl = target.querySelector("#scrub-progress-label") as HTMLElement;
  const toolbarEl = target.querySelector("#scrub-toolbar") as HTMLElement;
  const statsEl = target.querySelector("#scrub-stats") as HTMLElement;
  const slider = target.querySelector("#scrub-slider") as HTMLInputElement;
  const playBtn = target.querySelector("#scrub-play") as HTMLButtonElement;
  const statOpEl = target.querySelector("#scrub-stat-op") as HTMLElement;
  const statLenEl = target.querySelector("#scrub-stat-len") as HTMLElement;
  const statRunsEl = target.querySelector("#scrub-stat-runs") as HTMLElement;
  const editorEl = target.querySelector("#scrub-editor") as HTMLElement;

  const view = new EditorView({
    parent: editorEl,
    state: EditorState.create({
      doc: "",
      extensions: [EditorView.editable.of(false)],
    }),
  });

  precomputeSnapshots(fillEl, labelEl).then((snapshots) => {
    if (!snapshots) return;
    toolbarEl.style.display = "flex";
    statsEl.style.display = "block";
    target.querySelector("#scrub-progress")?.remove();

    const finalOp = snapshots[snapshots.length - 1]!.opIdx;
    slider.max = String(finalOp);
    slider.value = String(finalOp);
    update(finalOp);

    function update(opIdx: number): void {
      const snap = nearestSnapshot(snapshots!, opIdx);
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: snap.text },
      });
      statOpEl.textContent = `${opIdx.toLocaleString()} / ${finalOp.toLocaleString()}`;
      statLenEl.textContent = snap.text.length.toLocaleString();
      statRunsEl.textContent = snap.runCount.toLocaleString();
    }

    slider.addEventListener("input", () => update(Number(slider.value)));

    playBtn.addEventListener("click", () => {
      const start = performance.now();
      const duration = 30_000;
      slider.value = "0";
      update(0);
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        const opIdx = Math.floor(t * finalOp);
        slider.value = String(opIdx);
        update(opIdx);
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  });
}

async function precomputeSnapshots(
  fillEl: HTMLElement,
  labelEl: HTMLElement,
): Promise<Snapshot[] | null> {
  let edits: Edit[];
  try {
    // @ts-expect-error
    const mod = await import("../../eval/vendor/automerge-perf-trace.js");
    edits = mod.edits as Edit[];
  } catch (err) {
    labelEl.textContent = `❌ Failed to load trace: ${String(err)}`;
    return null;
  }

  const rga = new RGA("scrubber-replica");
  const snapshots: Snapshot[] = [
    { opIdx: 0, text: "", runCount: 0 },
  ];

  let i = 0;
  const total = edits.length;
  const startTime = performance.now();

  return new Promise((resolve) => {
    const step = () => {
      const end = Math.min(i + BATCH_SIZE, total);
      for (; i < end; i++) {
        const [pos, del, ch] = edits[i]!;
        if (del > 0) rga.localDelete(pos, del);
        if (ch !== undefined && ch.length > 0) rga.localInsert(pos, ch);
        if ((i + 1) % SNAPSHOT_EVERY === 0 || i + 1 === total) {
          snapshots.push({
            opIdx: i + 1,
            text: rga.toString(),
            runCount: rga.runCount(),
          });
        }
      }
      const pct = (i / total) * 100;
      fillEl.style.width = `${pct.toFixed(1)}%`;
      const elapsedMs = performance.now() - startTime;
      const opsPerMs = i / Math.max(1, elapsedMs);
      const etaMs = (total - i) / Math.max(0.001, opsPerMs);
      labelEl.textContent =
        i < total
          ? `⏳ Pre-computing snapshots… ${i.toLocaleString()} / ${total.toLocaleString()} ops (~${(etaMs / 1000).toFixed(0)}s left)`
          : `✓ Done — ${snapshots.length} snapshots, ${(elapsedMs / 1000).toFixed(1)}s`;
      if (i < total) {
        setTimeout(step, 0);
      } else {
        resolve(snapshots);
      }
    };
    setTimeout(step, 0);
  });
}

function nearestSnapshot(snapshots: Snapshot[], opIdx: number): Snapshot {
  let lo = 0;
  let hi = snapshots.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (snapshots[mid]!.opIdx <= opIdx) lo = mid;
    else hi = mid - 1;
  }
  return snapshots[lo]!;
}
