import { Box, Divider, MenuItem, Typography } from '@mui/material';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CanvasCommand } from '../../../packages/construct-core/src/canvas-client';
import { canonicalJson } from '../../../packages/construct-core/src/identity';
import { type IndexedMember, isAvaloniaMember } from '../../../packages/construct-core/src/registry-contract';
import { DockButton } from '../Dock';
import { StoryBar, StoryDropdown } from '../StoryBar';
import { LegacyEditor } from '../Widget';
import { CanvasBarModel, type CanvasControlTarget, canvasDefaultBar, canvasWidgetItems } from './bar-model';
import type { CanvasPool, PoolSlotSnapshot } from './pool';

export function useStageControls({
  member,
  sessionId,
  slots,
  pool,
  staged,
  compact,
  fixtureLocked = false,
  argsLocked = false,
}: {
  member: IndexedMember | undefined;
  sessionId: string | null | undefined;
  slots: PoolSlotSnapshot[];
  pool: RefObject<CanvasPool | null>;
  staged: boolean;
  compact: boolean;
  fixtureLocked?: boolean;
  argsLocked?: boolean;
}) {
  const slot = staged
    ? slots.find(
        (s) =>
          s.memberId === member?.id &&
          s.admitted &&
          s.state &&
          s.sessionId === sessionId &&
          s.sourceRevision === member?.sourceRevision &&
          s.graphId === member?.graphId &&
          s.graphRevision === member?.graphRevision,
      )
    : undefined;
  const target = useMemo<CanvasControlTarget | null>(
    () =>
      slot?.documentId && slot.state && slot.features.includes('runtimeControls')
        ? {
            id: canonicalJson([
              slot.sessionId,
              slot.sourceRevision,
              slot.graphId,
              slot.graphRevision,
              slot.state.story,
              slot.documentId,
              slot.generation,
            ]),
            memberId: slot.memberId,
            documentId: slot.documentId,
            generation: slot.generation,
            state: slot.state,
            busy: slot.busy,
          }
        : null,
    [slot],
  );
  const targetRef = useRef(target);
  targetRef.current = target;
  const [notice, setNotice] = useState('');
  const model = useMemo(
    () =>
      new CanvasBarModel(
        () => targetRef.current,
        (live, command) => {
          if (!pool.current) return Promise.reject(new Error('Frame unavailable'));
          return pool.current.command(live.memberId, command, live);
        },
        setNotice,
      ),
    [pool],
  );
  useLayoutEffect(() => {
    model.setArgsLocked(argsLocked);
    model.sync(target);
  }, [model, target, argsLocked]);
  const [storyAnchor, setStoryAnchor] = useState<HTMLElement | null>(null);
  const [fixtureAnchor, setFixtureAnchor] = useState<HTMLElement | null>(null);
  const [popup, setPopup] = useState(false);
  const [width, setWidth] = useState(0);
  const identity = target?.id;
  const closePickers = useCallback(() => {
    setStoryAnchor(null);
    setFixtureAnchor(null);
    setPopup(false);
  }, []);
  useEffect(() => {
    // A confirmation or open control belongs to exactly one ready gen.
    void identity;
    closePickers();
  }, [identity, closePickers]);
  const fallback = useMemo(() => canvasDefaultBar(target?.state.runtime), [target?.state.runtime]);
  const memberBar = member && !isAvaloniaMember(member) ? member.bar : false;
  const declared = Array.isArray(memberBar) ? memberBar : undefined;
  const bar = declared ?? fallback;
  const hasBar = !!target && memberBar !== false;
  const inline =
    hasBar &&
    !compact &&
    bar
      .slice(1)
      .some((item) => !('pin' in item && item.pin === 'menu') && !(item.type === 'Action' && item.tone === 'danger'));
  const widgetItems = useMemo(() => canvasWidgetItems(target?.state), [target?.state]);
  const story = (inDock = false) =>
    hasBar ? (
      <StoryBar
        key={target.id}
        model={model}
        bar={bar}
        anchor={storyAnchor}
        setAnchor={setStoryAnchor}
        inline={inline}
        dock={inDock}
        phone={compact}
        onPopupChange={setPopup}
        onNaturalWidth={inDock ? setWidth : undefined}
        legacy={
          declared ? undefined : (
            <LegacyEditor
              items={widgetItems.map((item) =>
                item.kind === 'arg' && argsLocked ? { ...item, disabled: true } : item,
              )}
              enabled={!!target}
              actionsPending={target.busy || model.settingPending}
              onSet={(item, value) => model.legacy(item.kind === 'arg' ? 'args' : 'settings', item.key, value)}
              onAction={(item) => model.action(item.key)}
            />
          )
        }
      />
    ) : null;
  const fixtures =
    target?.state.fixtures.filter(
      (s) => s.choices.length > 1 || s.choices.some((c) => c.latency.length || c.failures.length),
    ) ?? [];
  const selectFixture = (command: CanvasCommand) => {
    if (fixtureLocked || !target || target.busy || !pool.current) return;
    setFixtureAnchor(null);
    setNotice('Applying…');
    void pool.current.command(target.memberId, command, target).then(
      () => setNotice(''),
      (error) => setNotice(String(error).slice(0, 1024)),
    );
  };
  const fixturePanel = target && fixtures.length > 0 && (
    <StoryDropdown anchor={fixtureAnchor} onClose={() => setFixtureAnchor(null)} phone={compact}>
      {fixtures.map((slot, i) => {
        const selection = target.state.selection.find((s) => s.slot === slot.slot);
        const choice = slot.choices.find((c) => c.name === selection?.fixture);
        return (
          <Box key={slot.slot}>
            {i > 0 && <Divider />}
            <Typography variant="overline">
              {slot.slot} · {selection?.fixture}
            </Typography>
            {slot.choices.map((c) => (
              <MenuItem
                key={c.name}
                selected={selection?.fixture === c.name}
                disabled={target.busy}
                onClick={() => selectFixture({ type: 'setFixture', slot: slot.slot, name: c.name })}
              >
                {c.name}
              </MenuItem>
            ))}
            {choice && (choice.latency.length > 0 || choice.failures.length > 0 || selection?.variant) && (
              <>
                <Typography variant="overline">Preset</Typography>
                <MenuItem
                  selected={!selection?.variant}
                  disabled={target.busy}
                  onClick={() => selectFixture({ type: 'setLatency', slot: slot.slot, name: null })}
                >
                  Default timing
                </MenuItem>
                {choice.latency.map((name) => (
                  <MenuItem
                    key={`latency:${name}`}
                    selected={selection?.variant?.kind === 'latency' && selection.variant.name === name}
                    disabled={target.busy}
                    onClick={() => selectFixture({ type: 'setLatency', slot: slot.slot, name })}
                  >
                    Latency: {name}
                  </MenuItem>
                ))}
                {choice.failures.map((name) => (
                  <MenuItem
                    key={`failure:${name}`}
                    selected={selection?.variant?.kind === 'failure' && selection.variant.name === name}
                    disabled={target.busy}
                    onClick={() => selectFixture({ type: 'injectFailure', slot: slot.slot, name })}
                  >
                    Failure: {name}
                  </MenuItem>
                ))}
              </>
            )}
          </Box>
        );
      })}
    </StoryDropdown>
  );
  return {
    slot,
    target,
    inline,
    width,
    story,
    notice,
    closePickers,
    inert: !!storyAnchor || !!fixtureAnchor || popup,
    fixturePanel,
    fixtureButton:
      target && fixtures.length > 0 ? (
        <DockButton
          label="Fixture"
          disabled={target.busy || fixtureLocked}
          active={!!fixtureAnchor}
          onClick={(e) => setFixtureAnchor(e.currentTarget)}
        >
          Fixture
        </DockButton>
      ) : null,
    storyButton:
      hasBar && !inline ? (
        <DockButton label="Story" active={!!storyAnchor} onClick={(e) => setStoryAnchor(e.currentTarget)}>
          Story
        </DockButton>
      ) : null,
  };
}
