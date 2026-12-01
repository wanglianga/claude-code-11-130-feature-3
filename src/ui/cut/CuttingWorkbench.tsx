import { useEffect, useMemo, useRef, useState } from 'react';
import { Frac, f } from '../../core/fraction';
import {
  CutLayout,
  PlanResult,
  buildFourByFourLayout,
  buildFractionLayout,
  buildRingLayout,
  buildScrapLayout,
  layoutFingerprint,
  planGuillotine,
  verifyOperations,
  verifyTree,
} from '../../core/guillotine';
import { exportCutSvg } from '../../core/exportCutSvg';
import {
  CutSessionState,
  canPerform,
  nextAvailableOperation,
  performCut,
  resetSession,
  startSession,
  stepForward,
  undoLastCut,
} from '../../app/cutSession';
import CutCanvas from './CutCanvas';
import { LayoutDraft, LayoutEditor, PlanPanel, WalkthroughPanel } from './CuttingPanel';

/**
 * Guillotine workbench: layout authoring (exact rational strings), planning
 * with budget, independent verification and the cut-tree walk-through.
 * A plan carries the fingerprint of its layout; any edit flips `stale` and
 * freezes the walk-through until the plan is regenerated.
 */

function toDraft(layout: CutLayout): LayoutDraft {
  return {
    board: {
      x: layout.board.x.toCanonical(),
      y: layout.board.y.toCanonical(),
      w: layout.board.w.toCanonical(),
      h: layout.board.h.toCanonical(),
    },
    parts: layout.parts.map((p) => ({
      id: p.id,
      x: p.x.toCanonical(),
      y: p.y.toCanonical(),
      w: p.w.toCanonical(),
      h: p.h.toCanonical(),
    })),
  };
}

function parseDraft(draft: LayoutDraft): { layout: CutLayout | null; errors: string[] } {
  const errors: string[] = [];
  const parse = (text: string, label: string): Frac | null => {
    try {
      const v = f(text);
      if (v.cmp(Frac.ZERO) < 0) {
        errors.push(`${label} 不能为负数`);
        return null;
      }
      return v;
    } catch {
      errors.push(`${label}「${text}」不是合法有理数`);
      return null;
    }
  };
  const bx = parse(draft.board.x, '母板 X');
  const by = parse(draft.board.y, '母板 Y');
  const bw = parse(draft.board.w, '母板宽');
  const bh = parse(draft.board.h, '母板高');
  const parts = draft.parts.map((p) => {
    const x = parse(p.x, `零件 ${p.id || '?'} X`);
    const y = parse(p.y, `零件 ${p.id || '?'} Y`);
    const w = parse(p.w, `零件 ${p.id || '?'} 宽`);
    const h = parse(p.h, `零件 ${p.id || '?'} 高`);
    if (!x || !y || !w || !h) return null;
    return { id: p.id.trim(), x, y, w, h };
  });
  if (errors.length > 0 || !bx || !by || !bw || !bh || parts.some((p) => p === null)) {
    return { layout: null, errors };
  }
  return {
    layout: { board: { x: bx, y: by, w: bw, h: bh }, parts: parts as CutLayout['parts'] },
    errors: [],
  };
}

function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function CuttingWorkbench() {
  const [draft, setDraft] = useState<LayoutDraft>(() => toDraft(buildFourByFourLayout()));
  const [parseErrors, setParseErrors] = useState<string[]>([]);
  const [plan, setPlan] = useState<PlanResult | null>(null);
  const [planFingerprint, setPlanFingerprint] = useState<string | null>(null);
  const [budgetText, setBudgetText] = useState('');
  const [session, setSession] = useState<CutSessionState | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [walkMessage, setWalkMessage] = useState<string | null>(null);
  const [verified, setVerified] = useState<boolean | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 900, height: 640 });
  const shellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    const apply = () => {
      const rect = el.getBoundingClientRect();
      setCanvasSize({ width: Math.max(rect.width, 240), height: Math.max(rect.height, 320) });
    };
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    apply();
    return () => observer.disconnect();
  }, []);

  const parsed = useMemo(() => parseDraft(draft), [draft]);
  const currentFingerprint = parsed.layout ? layoutFingerprint(parsed.layout) : null;
  const stale = plan !== null && planFingerprint !== null && currentFingerprint !== planFingerprint;

  useEffect(() => {
    setParseErrors(parsed.errors);
  }, [parsed.errors]);

  // A layout change invalidates any in-progress walk-through.
  useEffect(() => {
    if (stale) {
      setSession(null);
      setSelectedNodeId(null);
      setVerified(null);
    }
  }, [stale]);

  const runPlan = () => {
    const { layout, errors } = parseDraft(draft);
    setParseErrors(errors);
    if (!layout) {
      setWalkMessage('布局存在非法输入，未规划。');
      return;
    }
    let budget: number | undefined;
    if (budgetText.trim() !== '') {
      const n = Number(budgetText);
      if (!Number.isInteger(n) || n <= 0) {
        setWalkMessage('预算必须是正整数（或留空表示不限）。');
        return;
      }
      budget = n;
    }
    const result = planGuillotine(layout, budget !== undefined ? { budget } : {});
    setPlan(result);
    setPlanFingerprint(result.fingerprint);
    setSession(null);
    setSelectedNodeId(null);
    setWalkMessage(null);
    if (result.status === 'optimal') {
      const treeCheck = verifyTree(layout, result.tree!);
      const opCheck = verifyOperations(layout, result.operations);
      setVerified(treeCheck.ok && opCheck.ok && result.totalLength.eq(treeCheck.totalLength));
    } else {
      setVerified(null);
    }
  };

  const exportSvg = () => {
    const { layout } = parseDraft(draft);
    if (!layout || !plan) return;
    const svg = exportCutSvg(layout, plan, { title: '贯穿裁切计划', verified: verified ?? undefined });
    downloadText('guillotine-cut-plan.svg', svg, 'image/svg+xml');
  };

  const loadScenario = (key: 'four' | 'ring' | 'scrap' | 'fraction') => {
    const layout =
      key === 'four'
        ? buildFourByFourLayout()
        : key === 'ring'
          ? buildRingLayout()
          : key === 'scrap'
            ? buildScrapLayout()
            : buildFractionLayout();
    setDraft(toDraft(layout));
    setPlan(null);
    setPlanFingerprint(null);
    setSession(null);
    setSelectedNodeId(null);
    setVerified(null);
    setWalkMessage(null);
  };

  const addPart = () => {
    const n = draft.parts.length + 1;
    const id = `R${n}`;
    setDraft({ ...draft, parts: [...draft.parts, { id, x: '0', y: '0', w: '1', h: '1' }] });
  };

  const removePart = (id: string) => {
    setDraft({ ...draft, parts: draft.parts.filter((p) => p.id !== id) });
  };

  const start = () => {
    if (!plan?.tree || stale) return;
    setSession(startSession(plan.tree, plan.operations, plan.fingerprint));
    setSelectedNodeId(plan.tree.nodeId);
    setWalkMessage(null);
  };

  const step = () => {
    if (!session) return;
    const next = nextAvailableOperation(session);
    if (!next) {
      setWalkMessage(session.done ? '演练已完成，没有下一刀。' : '当前没有可执行的刀。');
      return;
    }
    setSession(stepForward(session));
    setWalkMessage(null);
  };

  const undo = () => {
    if (!session) return;
    setSession(undoLastCut(session));
    setWalkMessage(null);
  };

  const reset = () => {
    if (!session) return;
    setSession(resetSession(session));
    setSelectedNodeId(session.tree.nodeId);
    setWalkMessage(null);
  };

  const cutSelected = () => {
    if (!session || !selectedNodeId) return;
    if (!canPerform(session, selectedNodeId)) {
      setWalkMessage('不能在尚未分出的子板上提前裁切：请先在前沿子板中选择它的上一级。');
      return;
    }
    try {
      const next = session.operations.find(
        (op) => op.nodeId === selectedNodeId && !session.history.includes(op.nodeId),
      );
      if (!next) {
        setWalkMessage('该子板没有待执行的计划刀。');
        return;
      }
      setSession(performCut(session, selectedNodeId));
      setSelectedNodeId(null);
      setWalkMessage(null);
    } catch (err) {
      setWalkMessage((err as Error).message);
    }
  };

  const layout = parsed.layout;
  const nextOp = session ? nextAvailableOperation(session) : null;

  return (
    <div className="cut-workbench">
      <div className="cut-main" ref={shellRef}>
        {layout ? (
          <CutCanvas
            layout={layout}
            plan={plan}
            session={session}
            nextOp={stale ? null : nextOp}
            selectedNodeId={selectedNodeId}
            onSelectNode={(id) => setSelectedNodeId(id)}
            width={canvasSize.width}
            height={canvasSize.height}
          />
        ) : (
          <div className="canvas-empty">布局输入存在错误，修正后再规划。</div>
        )}
        {plan?.operations && plan.status !== 'invalid' && (
          <OperationTable plan={plan} stale={stale} history={session?.history ?? []} />
        )}
      </div>
      <aside className="cut-side">
        <LayoutEditor
          draft={draft}
          parseErrors={parseErrors}
          onChange={setDraft}
          onAddPart={addPart}
          onRemovePart={removePart}
          onScenario={loadScenario}
        />
        <PlanPanel
          plan={plan}
          stale={stale}
          budgetText={budgetText}
          onBudgetChange={setBudgetText}
          onPlan={runPlan}
          onExport={exportSvg}
          verified={verified}
        />
        <WalkthroughPanel
          layout={layout ?? buildFourByFourLayout()}
          plan={plan}
          stale={stale}
          session={session}
          selectedNodeId={selectedNodeId}
          onStart={start}
          onStep={step}
          onUndo={undo}
          onReset={reset}
          onCutSelected={cutSelected}
          onSelectNode={setSelectedNodeId}
          message={walkMessage}
        />
      </aside>
    </div>
  );
}

function OperationTable(props: { plan: PlanResult; stale: boolean; history: string[] }) {
  const done = new Set(props.history);
  return (
    <div className="cut-ops">
      <div className="cut-ops-head">
        <b>工序清单</b>
        <span className="tiny muted">
          总长度 {props.plan.totalLength.toDisplay()} · {props.plan.cutCount} 刀
          {props.stale ? ' · 计划已失效' : ''}
        </span>
      </div>
      <table>
        <thead>
          <tr><th>刀序</th><th>方向</th><th>切线</th><th>刀长</th><th>低侧 / 高侧零件（V=左/右，H=下/上）</th><th>状态</th></tr>
        </thead>
        <tbody>
          {props.plan.operations.map((op) => (
            <tr key={op.nodeId} className={done.has(op.nodeId) ? 'done' : ''}>
              <td className="mono">{op.seq}</td>
              <td>{op.dir === 'H' ? '水平' : '竖直'}</td>
              <td className="mono">{op.dir === 'H' ? 'y' : 'x'}={op.at.toDisplay()}</td>
              <td className="mono">{op.length.toDisplay()}</td>
              <td className="tiny muted">[{op.lowParts.join(',') || '余料'}] / [{op.highParts.join(',') || '余料'}]</td>
              <td>{done.has(op.nodeId) ? '✓ 已切' : '待切'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
