import { Box, Divider, MenuItem, Typography } from '@mui/material';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CanvasMountAssignment } from '../../../packages/construct-core/src/assignment';
import { type CanvasCommand, CanvasConnectionError } from '../../../packages/construct-core/src/canvas-client';
import { canonicalJson } from '../../../packages/construct-core/src/identity';
import {
  type IndexedMember,
  isAvaloniaPublicCanvas,
  type PublicCanvas,
} from '../../../packages/construct-core/src/registry-contract';
import { DockButton } from '../Dock';
import { StoryDropdown } from '../StoryBar';
import type { CanvasPool, DesiredCanvasFrame, PoolSlotSnapshot } from './pool';

export interface FlowPlan {
  sectionId: string;
  title: string;
  sessionId: string | null;
  members: IndexedMember[];
  signature: string;
}
export function flowPlans(canvas: PublicCanvas | null): FlowPlan[] {
  if (!canvas || isAvaloniaPublicCanvas(canvas)) return [];
  return canvas.sections.flatMap((section) => {
    if (!section.flow?.length) return [];
    const members = section.flow.map((title) =>
      canvas.members.find(
        (member) => member.key[0] === 'frame' && member.key[1] === section.title && member.title === title,
      ),
    );
    if (members.some((member) => !member)) return [];
    const ordered = members as IndexedMember[];
    const signature = canonicalJson([
      canvas.sessionId,
      canvas.status,
      section.id,
      ordered.map((m) => [m.id, m.sourceRevision, m.graphId, m.graphRevision, m.status, m.assignment]),
    ]);
    return [{ sectionId: section.id, title: section.title, sessionId: canvas.sessionId, members: ordered, signature }];
  });
}
type FlowPhase = 'starting' | 'waiting' | 'ready' | 'running' | 'transitioning' | 'error' | 'complete';
interface FlowState {
  plan: FlowPlan;
  index: number;
  phase: FlowPhase;
  blocking: boolean;
  terminalNormal: boolean;
  cursor: number;
  total: number;
  error?: string;
}
const flowBusy = (state: FlowState | null) =>
  !!state && ['starting', 'waiting', 'running', 'transitioning'].includes(state.phase);
const modeFor = (state: FlowState) => (state.terminalNormal ? ('auto' as const) : ('controlled' as const));
const memberFor = (state: FlowState) => state.plan.members[state.index]!;
const sourceIdentity = (member: IndexedMember) =>
  canonicalJson([member.sourceRevision, member.graphId, member.graphRevision]);
const playbackError = (error: unknown) =>
  (error instanceof CanvasConnectionError
    ? `${error.tag}${error.message ? `: ${error.message}` : ''}`
    : String(error)
  ).slice(0, 4096);

export function usePlayback({
  canvas,
  sourceRef,
  selected,
  slots,
  pool,
  staged,
  blocked,
  compact,
  stage,
  back,
  otherPicker,
  resetDeclared,
  closeOthers,
}: {
  canvas: PublicCanvas | null;
  sourceRef: RefObject<PublicCanvas | null>;
  selected: IndexedMember | undefined;
  slots: PoolSlotSnapshot[];
  pool: RefObject<CanvasPool | null>;
  staged: boolean;
  blocked: boolean;
  compact: boolean;
  stage: (memberId: string) => void;
  back: () => void;
  otherPicker: boolean;
  resetDeclared: (memberId: string) => void;
  closeOthers: () => void;
}) {
  const plans = useMemo(() => flowPlans(canvas), [canvas]);
  const [flow, setFlow] = useState<FlowState | null>(null);
  const currentFlow = useRef<FlowState | null>(null),
    epoch = useRef(0);
  const currentData = useRef({ canvas, plans, blocked });
  currentData.current = { canvas, plans, blocked };
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [panel, setPanel] = useState<'flow' | 'script'>('flow');
  const [regularModes, setRegularModes] = useState<Record<string, { source: string; mode: 'auto' | 'controlled' }>>({});
  useEffect(() => {
    setRegularModes((old) => {
      const live = Object.entries(old).filter(([id, choice]) =>
        canvas?.members.some((member) => member.id === id && choice.source === sourceIdentity(member)),
      );
      return live.length === Object.keys(old).length ? old : Object.fromEntries(live);
    });
  }, [canvas]);
  const [notice, setNotice] = useState('');
  const closePicker = useCallback(() => setAnchor(null), []);
  const publish = useCallback((next: FlowState | null) => {
    currentFlow.current = next;
    setFlow(next);
  }, []);
  const cancel = useCallback(() => {
    epoch.current++;
    publish(null);
    setNotice('');
    closePicker();
  }, [publish, closePicker]);
  useEffect(() => {
    if (otherPicker) closePicker();
  }, [otherPicker, closePicker]);
  useEffect(
    () => () => {
      epoch.current++;
      currentFlow.current = null;
    },
    [],
  );
  useEffect(() => {
    const active = currentFlow.current;
    if (!active) return;
    if (blocked || !plans.some((plan) => plan.signature === active.plan.signature)) {
      epoch.current++;
      if (active.phase !== 'error' || active.error !== 'Flow source changed or became unavailable')
        publish({ ...active, phase: 'error', blocking: false, error: 'Flow source changed or became unavailable' });
    }
  }, [plans, blocked, publish]);

  const assignmentFor = useCallback(
    (member: IndexedMember, local: CanvasMountAssignment) => {
      if (flow && memberFor(flow).id === member.id) {
        // Each Scene uses its declared inputs, not transient prior Frame
        // settings, group overlays, args edits, or Script progress.
        return { ...member.assignment, playMode: modeFor(flow) };
      }
      const choice = regularModes[member.id];
      return {
        ...local,
        playMode: choice?.source === sourceIdentity(member) ? choice.mode : member.assignment.playMode,
      };
    },
    [flow, regularModes],
  );

  function assertTicket(ticket: number) {
    const state = currentFlow.current;
    if (!state || ticket !== epoch.current) throw new CanvasConnectionError('Cancelled', 'Flow operation retired');
    if (
      currentData.current.blocked ||
      !flowPlans(sourceRef.current).some((plan) => plan.signature === state.plan.signature)
    )
      throw new CanvasConnectionError('Cancelled', 'Flow source changed');
    if (state.phase === 'error') throw new Error(state.error ?? 'Flow failed');
    return state;
  }
  function errorFor(ticket: number, error: unknown) {
    if (epoch.current !== ticket || !currentFlow.current) return;
    const state = currentFlow.current,
      member = memberFor(state);
    const script = pool.current?.snapshot.find(
      (slot) =>
        slot.admitted &&
        slot.memberId === member.id &&
        slot.sourceRevision === member.sourceRevision &&
        slot.graphId === member.graphId &&
        slot.graphRevision === member.graphRevision,
    )?.state?.script;
    publish({
      ...state,
      phase: 'error',
      cursor: script?.cursor ?? state.cursor,
      total: script?.total ?? state.total,
      error: playbackError(error),
    });
  }
  async function waitReady(ticket: number) {
    const deadline = performance.now() + 30000;
    for (;;) {
      const state = assertTicket(ticket),
        member = memberFor(state);
      const slot = pool.current?.snapshot.find(
        (s) =>
          s.admitted &&
          s.memberId === member.id &&
          s.sessionId === state.plan.sessionId &&
          s.sourceRevision === member.sourceRevision &&
          s.graphId === member.graphId &&
          s.graphRevision === member.graphRevision &&
          canonicalJson(s.assignment) === canonicalJson({ ...member.assignment, playMode: modeFor(state) }),
      );
      if (slot?.state && slot.documentId) {
        const script = slot.state.script;
        if (
          modeFor(state) === 'controlled' &&
          (!script || (state.index < state.plan.members.length - 1 && script.total === 0))
        )
          throw new Error('Flow requires the actual typed Script');
        if (modeFor(state) === 'auto' && script) throw new Error('No-play terminal must not execute a Script');
        return slot as PoolSlotSnapshot & { documentId: string; state: NonNullable<PoolSlotSnapshot['state']> };
      }
      if (performance.now() >= deadline)
        throw new CanvasConnectionError('ReadyTimeout', 'Flow Scene admission deadline');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  function reportReady(
    ticket: number,
    slot: Awaited<ReturnType<typeof waitReady>>,
    phase: 'ready' | 'running' = 'ready',
  ) {
    const state = assertTicket(ticket),
      script = slot.state.script;
    const terminal = state.index === state.plan.members.length - 1;
    const complete =
      terminal && ((state.terminalNormal && !script) || (!!script && !script.error && script.cursor === script.total));
    publish({
      ...state,
      phase: complete ? 'complete' : phase,
      blocking: false,
      cursor: script?.cursor ?? 0,
      total: script?.total ?? 0,
    });
    return complete;
  }
  async function launch(plan: FlowPlan) {
    if (currentData.current.blocked || plan.members.some((member) => member.status !== 'static-only')) return;
    const wasActive = !!currentFlow.current;
    const ticket = ++epoch.current;
    closePicker();
    setNotice('');
    publish({ plan, index: 0, phase: 'starting', blocking: true, terminalNormal: false, cursor: 0, total: 0 });
    try {
      const instance = pool.current;
      if (!instance) throw new Error('Canvas pool unavailable');
      if (wasActive) {
        if (!(await instance.closeForFlow())) throw new Error('Previous Scene cleanup did not acknowledge');
      } else {
        // Starting from an overview may discard an unrelated loading or
        // unreachable document; it is never reused. Advancing a Scene
        // below requires its positive document ACK.
        await instance.retireAll();
      }
      const state = assertTicket(ticket);
      stage(memberFor(state).id);
      publish({ ...state, phase: 'waiting', blocking: false });
      reportReady(ticket, await waitReady(ticket));
    } catch (error) {
      errorFor(ticket, error);
    }
  }
  async function nextScene(ticket: number) {
    const state = assertTicket(ticket);
    publish({ ...state, phase: 'transitioning', blocking: true });
    if (!pool.current || !(await pool.current.closeForFlow()))
      throw new Error('Scene document cleanup did not acknowledge');
    const previous = assertTicket(ticket),
      next = {
        ...previous,
        index: previous.index + 1,
        phase: 'waiting' as const,
        blocking: false,
        terminalNormal: false,
        cursor: 0,
        total: 0,
      };
    stage(memberFor(next).id);
    publish(next);
    return waitReady(ticket);
  }
  async function drive(all: boolean) {
    const start = currentFlow.current;
    if (
      start?.phase !== 'ready' ||
      pool.current?.snapshot.some((slot) => slot.memberId === memberFor(start).id && slot.busy)
    )
      return;
    const ticket = ++epoch.current;
    closePicker();
    publish({ ...start, phase: 'running' });
    try {
      for (;;) {
        const slot = await waitReady(ticket);
        assertTicket(ticket);
        if (reportReady(ticket, slot, 'running')) return;
        if (slot.busy) throw new Error('Scene has another active command');
        const result = await pool.current!.command(slot.memberId, { type: all ? 'runScript' : 'stepScript' }, slot);
        const current = assertTicket(ticket);
        if (result.type !== 'applied' || result.appliedGeneration !== slot.generation || !result.state.script)
          throw new Error('Script did not return a matching applied receipt');
        const applied = result.state.script;
        if (applied.error) throw new Error(applied.error);
        publish({ ...current, phase: 'running', cursor: applied.cursor, total: applied.total });
        if (applied.cursor === applied.total) {
          if (current.index === current.plan.members.length - 1) {
            publish({ ...current, phase: 'complete', cursor: applied.cursor, total: applied.total });
            return;
          }
          const successor = await nextScene(ticket);
          if (reportReady(ticket, successor, all ? 'running' : 'ready')) return;
          if (!all) return;
        } else {
          if (all) throw new Error('Run did not complete the current Script');
          publish({ ...assertTicket(ticket), phase: 'ready', cursor: applied.cursor, total: applied.total });
          return;
        }
      }
    } catch (error) {
      errorFor(ticket, error);
    }
  }
  const admissionError = useCallback(
    (desired: DesiredCanvasFrame, error: unknown, documentClosed: boolean) => {
      const state = currentFlow.current;
      if (
        !state ||
        state.blocking ||
        memberFor(state).id !== desired.member.id ||
        desired.canvas.sessionId !== state.plan.sessionId ||
        sourceIdentity(memberFor(state)) !== sourceIdentity(desired.member) ||
        !flowPlans(sourceRef.current).some((plan) => plan.signature === state.plan.signature)
      )
        return;
      if (
        error instanceof CanvasConnectionError &&
        error.tag === 'FlowTerminalNoPlay' &&
        documentClosed &&
        state.index === state.plan.members.length - 1 &&
        desired.assignment.playMode === 'controlled' &&
        !state.terminalNormal
      ) {
        publish({ ...state, terminalNormal: true, phase: 'waiting' });
        return;
      }
      publish({ ...state, phase: 'error', error: playbackError(error) });
    },
    [publish, sourceRef],
  );

  const slot =
    staged && selected
      ? slots.find(
          (s) =>
            s.memberId === selected.id &&
            s.admitted &&
            s.state &&
            s.documentId &&
            s.sessionId === canvas?.sessionId &&
            s.sourceRevision === selected.sourceRevision &&
            s.graphId === selected.graphId &&
            s.graphRevision === selected.graphRevision,
        )
      : undefined;
  const script = slot?.state?.script;
  const controlled = slot?.assignment.playMode === 'controlled';
  const setMode = (mode: 'auto' | 'controlled') => {
    if (!selected || !slot || slot.busy || !script || flow) return;
    if (mode === slot.assignment.playMode) {
      closePicker();
      return;
    }
    resetDeclared(selected.id);
    setRegularModes((old) => ({ ...old, [selected.id]: { source: sourceIdentity(selected), mode } }));
    closePicker();
    setNotice('');
  };
  const regular = (type: 'runScript' | 'stepScript' | 'resetScript') => {
    if (!slot?.documentId || !script || !controlled || slot.busy || flow || !pool.current) return;
    closePicker();
    const command: CanvasCommand = { type };
    const instance = pool.current;
    const address = { documentId: slot.documentId, generation: slot.generation };
    void instance.command(slot.memberId, command, address).then(
      () => {
        if (
          instance.snapshot.some(
            (s) => s.admitted && s.memberId === slot.memberId && s.documentId === address.documentId,
          )
        )
          setNotice('');
      },
      (error) => {
        if (
          instance.snapshot.some(
            (s) =>
              s.admitted &&
              s.memberId === slot.memberId &&
              s.documentId === address.documentId &&
              s.generation === address.generation,
          )
        )
          setNotice(playbackError(error));
      },
    );
  };
  const reset = () => {
    const state = currentFlow.current,
      plan = state && currentData.current.plans.find((p) => p.sectionId === state.plan.sectionId);
    if (plan) void launch(plan);
  };
  const open = (which: 'flow' | 'script', element: HTMLElement) => {
    closeOthers();
    setPanel(which);
    setAnchor(element);
  };
  const progress = flow
    ? `${flow.plan.title} · ${flow.index + 1}/${flow.plan.members.length} · ${memberFor(flow).title} · ${flow.phase === 'complete' ? 'Complete' : flow.phase === 'error' ? 'Stopped' : `${flow.cursor}/${flow.total}${flowBusy(flow) ? ' · working' : ''}`}`
    : 'Flow';
  const selectedPlan = selected ? plans.find((plan) => plan.members.some((m) => m.id === selected.id)) : undefined;
  const planChoices = selectedPlan ? [selectedPlan, ...plans.filter((p) => p !== selectedPlan)] : plans;
  return {
    active: !!flow,
    blocking: !!flow?.blocking,
    assignmentFor,
    cancel,
    admissionError,
    closePicker,
    inert: !!anchor,
    notice: flow?.error ?? notice,
    flowButton:
      plans.length > 0 || flow ? (
        <DockButton
          label="Flow"
          active={!!flow || (!!anchor && panel === 'flow')}
          onClick={(e) => open('flow', e.currentTarget)}
        >
          <span
            data-testid="flow-progress"
            title={progress}
            style={{
              maxWidth: compact ? 160 : 320,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {progress}
          </span>
        </DockButton>
      ) : null,
    scriptButton:
      !flow && script ? (
        <DockButton label="Script" active={controlled} onClick={(e) => open('script', e.currentTarget)}>
          Script {controlled ? `${script.cursor}/${script.total}` : '· Normal'}
        </DockButton>
      ) : null,
    panel: (
      <StoryDropdown anchor={anchor} onClose={closePicker} phone={compact}>
        {panel === 'flow' ? (
          flow ? (
            <Box>
              <Typography variant="overline">Flow</Typography>
              <Typography data-testid="flow-current" variant="body2">
                {memberFor(flow).title} · {flow.index + 1}/{flow.plan.members.length}
              </Typography>
              <Typography data-testid="flow-cursor" variant="caption">
                {flow.cursor}/{flow.total} · {flow.phase}
              </Typography>
              {flow.error && (
                <Typography color="error" variant="body2">
                  {flow.error}
                </Typography>
              )}
              <MenuItem
                disabled={flow.phase !== 'ready' || !slot?.state || !!slot.busy}
                onClick={() => void drive(true)}
              >
                Run Flow
              </MenuItem>
              <MenuItem
                disabled={flow.phase !== 'ready' || !slot?.state || !!slot.busy}
                onClick={() => void drive(false)}
              >
                Step Flow
              </MenuItem>
              <MenuItem onClick={reset}>Reset Flow</MenuItem>
              <MenuItem
                onClick={() => {
                  cancel();
                  back();
                }}
              >
                Stop Flow
              </MenuItem>
            </Box>
          ) : (
            <Box>
              <Typography variant="overline">Ordered Scene flows</Typography>
              {planChoices.map((plan) => (
                <MenuItem
                  disabled={blocked || plan.members.some((member) => member.status !== 'static-only')}
                  key={plan.sectionId}
                  onClick={() => void launch(plan)}
                >
                  Play {plan.title}
                </MenuItem>
              ))}
            </Box>
          )
        ) : script ? (
          <Box>
            <Typography variant="overline">Script playback</Typography>
            <Typography data-testid="script-cursor" variant="body2">
              {script.cursor}/{script.total} · {controlled ? 'Controlled' : 'Normal'}
            </Typography>
            {script.error && (
              <Typography color="error" variant="body2">
                {script.error}
              </Typography>
            )}
            <MenuItem selected={!controlled} disabled={!!slot?.busy} onClick={() => setMode('auto')}>
              Normal play
            </MenuItem>
            <MenuItem selected={controlled} disabled={!!slot?.busy} onClick={() => setMode('controlled')}>
              Control playback
            </MenuItem>
            <Divider />
            <MenuItem
              disabled={!controlled || !!slot?.busy || !!script.error || script.cursor === script.total}
              onClick={() => regular('runScript')}
            >
              Run Script
            </MenuItem>
            <MenuItem
              disabled={!controlled || !!slot?.busy || !!script.error || script.cursor === script.total}
              onClick={() => regular('stepScript')}
            >
              Step Script
            </MenuItem>
            <MenuItem disabled={!controlled || !!slot?.busy} onClick={() => regular('resetScript')}>
              Reset Script
            </MenuItem>
          </Box>
        ) : null}
      </StoryDropdown>
    ),
  };
}
