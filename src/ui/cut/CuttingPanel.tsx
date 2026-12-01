import { CutLayout, ImpossibleEvidence, PlanResult, rectX2, rectY2 } from '../../core/guillotine';
import { CutSessionState, FrontierBoard, nextAvailableOperation } from '../../app/cutSession';

/**
 * Side panels for the guillotine workbench: layout editor, plan verdict with
 * impossibility evidence, and the walk-through controller.
 */

export interface PartDraft {
  id: string;
  x: string;
  y: string;
  w: string;
  h: string;
}

export interface BoardDraft {
  x: string;
  y: string;
  w: string;
  h: string;
}

export interface LayoutDraft {
  board: BoardDraft;
  parts: PartDraft[];
}

// ---------------------------------------------------------------------------
// Layout editor
// ---------------------------------------------------------------------------

export function LayoutEditor(props: {
  draft: LayoutDraft;
  parseErrors: string[];
  onChange: (draft: LayoutDraft) => void;
  onAddPart: () => void;
  onRemovePart: (id: string) => void;
  onScenario: (key: 'four' | 'ring' | 'scrap' | 'fraction') => void;
}) {
  const { draft, onChange } = props;
  const setBoard = (patch: Partial<BoardDraft>) => onChange({ ...draft, board: { ...draft.board, ...patch } });
  const setPart = (id: string, patch: Partial<PartDraft>) =>
    onChange({ ...draft, parts: draft.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)) });
  return (
    <section className="side-section">
      <h2>母板与零件布局</h2>
      <div className="tiny muted" style={{ marginBottom: 6 }}>全部尺寸为有理数（整数、小数或 a/b 分数），刀缝为零。</div>
      <div className="row wrap" style={{ gap: 6 }}>
        <label className="cut-field">母板 X
          <input value={draft.board.x} onChange={(e) => setBoard({ x: e.target.value })} aria-label="母板 X" />
        </label>
        <label className="cut-field">Y
          <input value={draft.board.y} onChange={(e) => setBoard({ y: e.target.value })} aria-label="母板 Y" />
        </label>
        <label className="cut-field">宽
          <input value={draft.board.w} onChange={(e) => setBoard({ w: e.target.value })} aria-label="母板宽" />
        </label>
        <label className="cut-field">高
          <input value={draft.board.h} onChange={(e) => setBoard({ h: e.target.value })} aria-label="母板高" />
        </label>
      </div>
      <div className="cut-part-table">
        <div className="cut-part-head">
          <span>编号</span><span>x</span><span>y</span><span>宽</span><span>高</span><span />
        </div>
        {draft.parts.map((p) => (
          <div className="cut-part-row" key={p.id}>
            <input value={p.id} onChange={(e) => setPart(p.id, { id: e.target.value })} aria-label={`零件 ${p.id} 编号`} />
            <input value={p.x} onChange={(e) => setPart(p.id, { x: e.target.value })} aria-label={`零件 ${p.id} x`} />
            <input value={p.y} onChange={(e) => setPart(p.id, { y: e.target.value })} aria-label={`零件 ${p.id} y`} />
            <input value={p.w} onChange={(e) => setPart(p.id, { w: e.target.value })} aria-label={`零件 ${p.id} 宽`} />
            <input value={p.h} onChange={(e) => setPart(p.id, { h: e.target.value })} aria-label={`零件 ${p.id} 高`} />
            <button className="small ghost danger" onClick={() => props.onRemovePart(p.id)}>删</button>
          </div>
        ))}
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="small" onClick={props.onAddPart}>新增零件</button>
      </div>
      {props.parseErrors.length > 0 && (
        <div className="cut-error-list">
          {props.parseErrors.map((msg, i) => (
            <div key={i} className="tiny" style={{ color: '#b91c1c' }}>{msg}</div>
          ))}
        </div>
      )}
      <div className="tiny muted" style={{ marginTop: 8 }}>教学场景：</div>
      <div className="demo-grid">
        <button onClick={() => props.onScenario('four')}>4×4 四件铺满（总长 8、3 刀）</button>
        <button onClick={() => props.onScenario('ring')}>6×6 五件环排（无合法首刀）</button>
        <button onClick={() => props.onScenario('scrap')}>有余料的 5×4 板</button>
        <button onClick={() => props.onScenario('fraction')}>分数坐标板</button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Plan verdict
// ---------------------------------------------------------------------------

export function PlanPanel(props: {
  plan: PlanResult | null;
  stale: boolean;
  budgetText: string;
  onBudgetChange: (text: string) => void;
  onPlan: () => void;
  onExport: () => void;
  verified: boolean | null;
}) {
  const plan = props.plan;
  return (
    <section className="side-section">
      <h2>贯穿裁切规划</h2>
      <div className="row">
        <label className="tiny">子问题预算
          <input
            value={props.budgetText}
            onChange={(e) => props.onBudgetChange(e.target.value)}
            style={{ width: 90, marginLeft: 6 }}
            aria-label="子问题预算"
          />
        </label>
        <span className="tiny muted">（空=不限）</span>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="primary" onClick={props.onPlan}>生成 / 重新规划</button>
        <button onClick={props.onExport} disabled={!plan || plan.status === 'invalid'}>导出 SVG 切树</button>
      </div>
      {props.stale && (
        <div className="banner warn" style={{ position: 'static', marginTop: 8 }}>
          尺寸或布局已更改：当前计划已失效，请重新规划后再演练。
        </div>
      )}
      {plan && <PlanVerdict plan={plan} stale={props.stale} verified={props.verified} />}
    </section>
  );
}

function PlanVerdict(props: { plan: PlanResult; stale: boolean; verified: boolean | null }) {
  const { plan } = props;
  if (plan.status === 'invalid') {
    return (
      <div className="cut-verdict invalid" style={{ marginTop: 8 }}>
        <b>布局校验未通过，未规划：</b>
        <ul>{plan.validationErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
      </div>
    );
  }
  if (plan.status === 'impossible') {
    return (
      <div className="cut-verdict impossible" style={{ marginTop: 8 }}>
        <b>无法贯穿分离</b>
        <div className="tiny muted">{plan.evidence?.message}</div>
        <EvidenceTable evidence={plan.evidence} />
        <div className="tiny" style={{ color: '#047857' }}>
          已穷尽 {plan.evidence?.triedLines.length ?? 0} 条首刀候选（全部穿件内部）及其后继，才给出该结论。
        </div>
      </div>
    );
  }
  return (
    <div className={`cut-verdict ${plan.status}`} style={{ marginTop: 8 }}>
      <div className="row">
        <span className={`badge ${plan.status === 'optimal' ? 'determined' : 'free'}`}>
          {plan.status === 'optimal' ? '已证最优' : '预算耗尽 · 未证最优'}
        </span>
        {props.verified !== null && (
          <span className={`badge ${props.verified ? 'determined' : 'free'}`}>
            独立检查器 {props.verified ? '核验通过' : '核验失败'}
          </span>
        )}
      </div>
      <dl className="kv" style={{ marginTop: 6 }}>
        <dt>总切割长度</dt><dd className="mono">{plan.totalLength.toDisplay()}</dd>
        <dt>刀数</dt><dd className="mono">{plan.cutCount}</dd>
        <dt>记忆化子问题</dt><dd className="mono">{plan.subproblems}</dd>
        <dt>枚举</dt><dd>{plan.fullyEnumerated ? '全部首刀与后继已穷尽' : '预算截断，仅完整可行候选'}</dd>
      </dl>
      {plan.status === 'exhausted' && (
        <div className="tiny" style={{ color: '#b45309' }}>
          预算耗尽：下列刀序是一棵完整可行切树，但未证明最优；提高预算后重新规划可继续穷尽。
        </div>
      )}
    </div>
  );
}

function EvidenceTable(props: { evidence: ImpossibleEvidence | null }) {
  const e = props.evidence;
  if (!e) return null;
  return (
    <div className="cut-evidence">
      <div className="tiny muted">候选切线只取子板内零件边界（已排除子板边界）：</div>
      <table>
        <thead><tr><th>方向</th><th>坐标</th><th>穿过内部的零件</th></tr></thead>
        <tbody>
          {e.triedLines.map((line, i) => (
            <tr key={i}>
              <td>{line.dir === 'H' ? '水平' : '竖直'}</td>
              <td className="mono">{line.at.toDisplay()}</td>
              <td>{line.blockedBy.join('、')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Walk-through
// ---------------------------------------------------------------------------

export function WalkthroughPanel(props: {
  layout: CutLayout;
  plan: PlanResult | null;
  stale: boolean;
  session: CutSessionState | null;
  selectedNodeId: string | null;
  onStart: () => void;
  onStep: () => void;
  onUndo: () => void;
  onReset: () => void;
  onCutSelected: () => void;
  onSelectNode: (id: string | null) => void;
  message: string | null;
}) {
  const { plan, session } = props;
  const feasible = plan && (plan.status === 'optimal' || plan.status === 'exhausted') && plan.tree && !props.stale;
  const next = session ? nextAvailableOperation(session) : null;
  return (
    <section className="side-section">
      <h2>切树演练</h2>
      {!feasible && (
        <div className="tiny muted">
          {props.stale ? '旧计划已随布局更改失效。' : '先生成一份可行计划，才能按树演练。'}
        </div>
      )}
      <div className="row wrap">
        <button className="small primary" onClick={props.onStart} disabled={!feasible || Boolean(session)}>
          开始演练
        </button>
        <button className="small" onClick={props.onStep} disabled={!session || !next || session.done}>
          下一刀
        </button>
        <button className="small" onClick={props.onUndo} disabled={!session || session.history.length === 0}>
          撤销一刀
        </button>
        <button className="small" onClick={props.onReset} disabled={!session}>
          重置
        </button>
      </div>
      {props.message && <div className="banner warn" style={{ position: 'static', marginTop: 8 }}>{props.message}</div>}
      {session && plan && (
        <>
          <div className="hint-inline" style={{ marginTop: 8 }}>
            {session.done
              ? '演练完成：每件零件均已成为与其外框相同的独立子板，余料整块丢弃。'
              : next
                ? `下一刀：第 ${next.seq} 刀，${next.dir === 'H' ? '水平' : '竖直'}贯穿 @${next.at.toDisplay()}，刀长 ${next.length.toDisplay()}`
                : '没有可执行的刀。'}
          </div>
          <FrontierList
            session={session}
            selectedNodeId={props.selectedNodeId}
            onSelectNode={props.onSelectNode}
            onCutSelected={props.onCutSelected}
          />
          <div className="tiny" style={{ marginTop: 6 }}>
            已分离成品（{session.finishedPartIds.length}）：
            <b className="mono"> {session.finishedPartIds.join('、') || '无'}</b>
          </div>
          <div className="tiny muted">
            余料子板（{session.scrapNodeIds.length}）：{session.scrapNodeIds.join('、') || '无'}
          </div>
        </>
      )}
    </section>
  );
}

function FrontierList(props: {
  session: CutSessionState;
  selectedNodeId: string | null;
  onSelectNode: (id: string | null) => void;
  onCutSelected: () => void;
}) {
  const selectable = (fb: FrontierBoard) => fb.leafKind === null;
  return (
    <div className="cut-frontier">
      <div className="tiny muted" style={{ margin: '6px 0' }}>
        当前存在的子板（虚线=待切，绿框=成品，灰=余料）。选中待切子板后可对它执行该板的下一刀：
      </div>
      {props.session.frontier.map((fb) => (
        <div
          key={fb.nodeId}
          className={`item ${props.selectedNodeId === fb.nodeId ? 'selected' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => props.onSelectNode(fb.nodeId)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') props.onSelectNode(fb.nodeId);
          }}
        >
          <span className="mono tiny" style={{ minWidth: 34 }}>{fb.nodeId}</span>
          <span className="grow tiny">
            [{fb.board.x.toDisplay()}, {rectX2(fb.board).toDisplay()}] × [{fb.board.y.toDisplay()}, {rectY2(fb.board).toDisplay()}]
            {fb.partIds.length > 0 ? ` · 含 ${fb.partIds.join(',')}` : ' · 无零件'}
          </span>
          {fb.leafKind === 'part' && <span className="badge determined">成品 {fb.partId}</span>}
          {fb.leafKind === 'scrap' && <span className="badge free">余料</span>}
          {selectable(fb) && <span className="tiny muted">待切</span>}
        </div>
      ))}
      <div className="row" style={{ marginTop: 6 }}>
        <button
          className="small"
          disabled={!props.selectedNodeId}
          onClick={props.onCutSelected}
        >
          对选中子板执行下一刀
        </button>
      </div>
    </div>
  );
}
