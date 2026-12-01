import { describe, expect, it } from 'vitest';
import { buildFourByFourLayout, buildRingLayout, planGuillotine, verifyOperations } from '../src/core/guillotine';
import {
  canPerform,
  isOnFrontier,
  nextAvailableOperation,
  performCut,
  resetSession,
  startSession,
  stepForward,
  undoLastCut,
} from '../src/app/cutSession';

describe('cut-tree walk-through session', () => {
  const layout = buildFourByFourLayout();
  const plan = planGuillotine(layout);

  it('starts with only the original board on the frontier', () => {
    const session = startSession(plan.tree!, plan.operations, plan.fingerprint);
    expect(session.frontier).toHaveLength(1);
    expect(session.frontier[0].nodeId).toBe(plan.tree!.nodeId);
    expect(session.done).toBe(false);
    expect(nextAvailableOperation(session)?.nodeId).toBe(plan.operations[0].nodeId);
  });

  it('refuses to cut a sub-board that has not been separated yet', () => {
    const session = startSession(plan.tree!, plan.operations, plan.fingerprint);
    const futureNode = plan.operations[plan.operations.length - 1].nodeId;
    expect(canPerform(session, futureNode)).toBe(false);
    expect(isOnFrontier(session, futureNode)).toBe(false);
    expect(() => performCut(session, futureNode)).toThrow(/尚未分出/);
  });

  it('walks every preorder step, exposing parts and scrap, then marks done', () => {
    let session = startSession(plan.tree!, plan.operations, plan.fingerprint);
    let guard = 0;
    while (nextAvailableOperation(session) && guard < 20) {
      const op = nextAvailableOperation(session)!;
      expect(canPerform(session, op.nodeId)).toBe(true);
      session = stepForward(session);
      guard += 1;
    }
    expect(session.done).toBe(true);
    expect(session.history).toHaveLength(plan.cutCount);
    expect([...session.finishedPartIds].sort()).toEqual(['R1', 'R2', 'R3', 'R4']);
  });

  it('undo restores the parent board and re-allows its cut', () => {
    let session = startSession(plan.tree!, plan.operations, plan.fingerprint);
    const first = plan.operations[0];
    session = stepForward(session);
    expect(session.frontier).toHaveLength(2);
    expect(canPerform(session, first.nodeId)).toBe(false);
    session = undoLastCut(session);
    expect(session.frontier).toHaveLength(1);
    expect(session.frontier[0].nodeId).toBe(first.nodeId);
    expect(canPerform(session, first.nodeId)).toBe(true);
    expect(session.history).toHaveLength(0);
  });

  it('undoing every cut returns to the initial session state', () => {
    let session = startSession(plan.tree!, plan.operations, plan.fingerprint);
    for (let i = 0; i < plan.cutCount; i += 1) session = stepForward(session);
    expect(session.done).toBe(true);
    for (let i = 0; i < plan.cutCount; i += 1) session = undoLastCut(session);
    const fresh = startSession(plan.tree!, plan.operations, plan.fingerprint);
    expect(session.frontier.map((b) => b.nodeId)).toEqual(fresh.frontier.map((b) => b.nodeId));
    expect(session.history).toEqual([]);
    expect(session.finishedPartIds).toEqual([]);
  });

  it('reset returns to the start regardless of progress', () => {
    let session = startSession(plan.tree!, plan.operations, plan.fingerprint);
    session = stepForward(session);
    session = stepForward(session);
    const reset = resetSession(session);
    expect(reset.history).toEqual([]);
    expect(reset.frontier).toHaveLength(1);
  });

  it('each performed cut matches a legal operation, and the whole sequence verifies', () => {
    let session = startSession(plan.tree!, plan.operations, plan.fingerprint);
    const performed: string[] = [];
    while (nextAvailableOperation(session)) {
      const op = nextAvailableOperation(session)!;
      performed.push(op.nodeId);
      session = performCut(session, op.nodeId);
    }
    expect(performed).toEqual(plan.operations.map((op) => op.nodeId));
    expect(verifyOperations(layout, plan.operations).ok).toBe(true);
  });
});

describe('walk-through is unavailable for the impossible ring', () => {
  it('the ring plan has no tree, so no session can start', () => {
    const result = planGuillotine(buildRingLayout());
    expect(result.status).toBe('impossible');
    expect(result.tree).toBeNull();
    expect(result.operations).toEqual([]);
  });
});
