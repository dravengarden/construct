import { Box, Divider, MenuItem, Typography } from '@mui/material';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CanvasMountAssignment } from '../../../packages/construct-core/src/assignment';
import type { CanvasApplied } from '../../../packages/construct-core/src/canvas-bridge';
import { canonicalJson } from '../../../packages/construct-core/src/identity';
import type { IndexedMember, PublicCanvas } from '../../../packages/construct-core/src/registry-contract';
import { DockButton } from '../Dock';
import type { FrameErrorToastState } from '../frameResilience';
import { StoryDropdown } from '../StoryBar';
import type { CanvasPool, PoolEvent, PoolSlotSnapshot } from './pool';

type Selection = CanvasApplied['selection'][number];
type Scroll = NonNullable<CanvasApplied['scroll']>;
type Report = { fixtures: CanvasApplied['fixtures'] };
type ScrollIntent = Scroll & { version: number; memberId: string; documentId: string; generation: number };
type ScrollDelivery = { address: string; version: number; status: 'synced' | 'clamped' | 'unsynced' };
export function comparisonKey(member: IndexedMember) {
  return member.key[0] === 'comparison' ? canonicalJson(member.key.slice(0, -1)) : null;
}
export function declaredSelection(member: IndexedMember, assignment: CanvasMountAssignment): CanvasMountAssignment {
  const next = { ...assignment };
  delete next.fixture;
  delete next.selection;
  delete next.selectionOverrides;
  if (member.assignment.fixture !== undefined) next.fixture = member.assignment.fixture;
  if (member.assignment.selection !== undefined) next.selection = member.assignment.selection;
  return next;
}
function matchingSlot(canvas: PublicCanvas, member: IndexedMember, slot: PoolSlotSnapshot) {
  return (
    slot.memberId === member.id &&
    slot.sessionId === canvas.sessionId &&
    slot.sourceRevision === member.sourceRevision &&
    slot.graphId === member.graphId &&
    slot.graphRevision === member.graphRevision
  );
}
export function compatibleSelection(report: Pick<Report, 'fixtures'>, patches: readonly Selection[]) {
  return patches.every((patch) => {
    const slot = report.fixtures.find((s) => s.slot === patch.slot),
      choice = slot?.choices.find((c) => c.name === patch.fixture);
    return (
      !!choice &&
      (!patch.variant ||
        (patch.variant.kind === 'latency' ? choice.latency : choice.failures).includes(patch.variant.name))
    );
  });
}
function selectedPatches(report: Pick<CanvasApplied, 'selection'>, patches: readonly Selection[]) {
  return patches.every((patch) => report.selection.some((actual) => canonicalJson(actual) === canonicalJson(patch)));
}

export function useComparison({
  canvas,
  selected,
  slots,
  failures,
  pool,
  restoreDeclared,
  blocked,
  gesture,
  compact,
  otherPicker,
}: {
  canvas: PublicCanvas | null;
  selected: IndexedMember | undefined;
  slots: PoolSlotSnapshot[];
  failures: readonly FrameErrorToastState[];
  pool: RefObject<CanvasPool | null>;
  restoreDeclared: (members: IndexedMember[]) => void;
  blocked: boolean;
  gesture: boolean;
  compact: boolean;
  otherPicker: boolean;
}) {
  const groups = useMemo(() => {
    const result = new Map<string, IndexedMember[]>();
    for (const member of canvas?.members ?? []) {
      const key = comparisonKey(member);
      if (key) result.set(key, [...(result.get(key) ?? []), member]);
    }
    return result;
  }, [canvas]);
  const group = selected ? comparisonKey(selected) : null;
  const members = group ? (groups.get(group) ?? []) : [];
  // Session-local only: initial comparison never restores an earlier
  // implicit common Fixture. Device preferences are a separate concern.
  const [overrides, setOverrides] = useState<Record<string, Selection[]>>({});
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setOverrides((old) => {
      const keys = Object.keys(old).filter((key) => groups.has(key));
      return keys.length === Object.keys(old).length ? old : Object.fromEntries(keys.map((key) => [key, old[key]!]));
    });
  }, [groups]);

  const closePicker = useCallback(() => setAnchor(null), []);
  useEffect(() => {
    if (otherPicker) closePicker();
  }, [otherPicker, closePicker]);
  useEffect(() => {
    if (!group) closePicker();
  }, [group, closePicker]);
  const assignmentFor = useCallback(
    (member: IndexedMember, local: CanvasMountAssignment) => {
      const key = comparisonKey(member),
        patches = key ? overrides[key] : undefined;
      if (!key || !canvas) return local;
      const current = slots.find((slot) => matchingSlot(canvas, member, slot));
      // Busy value/action work is not replayed or silently cancelled by
      // group selection; apply the latest explicit choice after its ACK.
      if (current?.busy) return current.assignment;
      if (!patches?.length) return local.selectionOverrides ? declaredSelection(member, local) : local;
      const base = declaredSelection(member, local);
      if (current?.admitted && current.state && !compatibleSelection(current.state, patches)) return base;
      // Unknown/offscreen members receive this overlay on their next
      // admission, before any Fixture provider can acquire.
      return { ...base, selectionOverrides: patches };
    },
    [canvas, overrides, slots],
  );
  const active = group ? overrides[group] : undefined;
  const apply = (patch: Selection) => {
    if (!group || blocked) return;
    setOverrides((previous) => {
      const next = [...(previous[group] ?? []).filter((s) => s.slot !== patch.slot), patch].sort((a, b) =>
        a.slot.localeCompare(b.slot),
      );
      return { ...previous, [group]: next };
    });
    closePicker();
  };
  const clear = () => {
    if (!group) return;
    restoreDeclared(members);
    setOverrides((previous) => {
      const next = { ...previous };
      delete next[group];
      return next;
    });
    closePicker();
  };
  function statusFor(member: IndexedMember) {
    const key = comparisonKey(member);
    if (!key) return;
    if (member.status !== 'static-only' || failures.some((f) => f.frameId === member.id)) return 'error';
    const patches = overrides[key];
    if (!patches?.length) return 'declared';
    const slot = canvas ? slots.find((s) => matchingSlot(canvas, member, s) && s.admitted) : undefined;
    if (!slot?.state || slot.busy) return 'pending';
    if (!compatibleSelection(slot.state, patches)) return 'incompatible';
    return selectedPatches(slot.state, patches) ? 'applied' : 'pending';
  }
  const targets = new Map<string, Map<string, { name: string; latency: string[]; failures: string[] }>>();
  for (const member of members) {
    const report = canvas ? slots.find((s) => matchingSlot(canvas, member, s) && s.admitted)?.state : undefined;
    if (!report) continue;
    for (const slot of report.fixtures) {
      const choices = targets.get(slot.slot) ?? new Map();
      for (const choice of slot.choices) {
        const previous = choices.get(choice.name);
        choices.set(choice.name, {
          name: choice.name,
          latency: [...new Set([...(previous?.latency ?? []), ...choice.latency])],
          failures: [...new Set([...(previous?.failures ?? []), ...choice.failures])],
        });
      }
      targets.set(slot.slot, choices);
    }
  }

  const [scrollDisabled, setScrollDisabled] = useState<Record<string, boolean>>({});
  const [scrollDesired, setScrollDesired] = useState<Record<string, Record<string, ScrollIntent>>>({});
  useEffect(() => {
    setScrollDesired((old) =>
      Object.keys(old).every((key) => groups.has(key))
        ? old
        : Object.fromEntries(Object.entries(old).filter(([key]) => groups.has(key))),
    );
    setScrollDisabled((old) =>
      Object.keys(old).every((key) => groups.has(key))
        ? old
        : Object.fromEntries(Object.entries(old).filter(([key]) => groups.has(key))),
    );
  }, [groups]);

  const scrollVersion = useRef(0);
  const delivering = useRef(new Set<string>());
  const deliveries = useRef(new Map<string, ScrollDelivery>());
  const [scrollTick, setScrollTick] = useState(0);
  const onEvent = useCallback(
    (event: PoolEvent) => {
      if (
        event.type !== 'bridge' ||
        event.event.type !== 'scroll' ||
        event.event.cause !== 'user' ||
        !canvas ||
        blocked
      )
        return;
      const member = canvas.members.find((m) => m.id === event.memberId),
        key = member && comparisonKey(member);
      if (!member || !key || scrollDisabled[key]) return;
      const observation = event.event;
      const slot = slots.find(
        (s) =>
          matchingSlot(canvas, member, s) &&
          s.admitted &&
          s.documentId === event.documentId &&
          s.generation === observation.generation,
      );
      if (!slot) return;
      const intent: ScrollIntent = {
        surface: observation.surface,
        x: observation.x,
        y: observation.y,
        version: ++scrollVersion.current,
        memberId: member.id,
        documentId: event.documentId,
        generation: observation.generation,
      };
      setScrollDesired((previous) => {
        const old = previous[key] ?? {},
          prior = old[intent.surface];
        if (
          prior &&
          prior.documentId === intent.documentId &&
          prior.generation === intent.generation &&
          Math.abs(intent.x - prior.x) < 1e-6 &&
          Math.abs(intent.y - prior.y) < 1e-6
        )
          return previous;
        // Bound each group's remembered named surfaces, and coalesce values.
        const next = { ...old, [intent.surface]: intent };
        const limited = Object.fromEntries(Object.entries(next).slice(-64));
        return { ...previous, [key]: limited };
      });
    },
    [canvas, blocked, scrollDisabled, slots],
  );
  useEffect(() => {
    // Completion tick makes a second pending surface eligible after the
    // one active correlated command settles.
    void scrollTick;
    if (!canvas || blocked || gesture || !pool.current) return;
    const instance = pool.current;
    const ready = slots.filter((s) => s.admitted && s.state && s.documentId);
    const addresses = new Set(ready.map((s) => `${s.documentId}:${s.generation}`));
    for (const [key, delivery] of deliveries.current)
      if (!addresses.has(delivery.address)) deliveries.current.delete(key);
    for (const slot of ready) {
      const member = canvas.members.find((m) => m.id === slot.memberId),
        key = member && comparisonKey(member);
      if (
        !member ||
        !key ||
        scrollDisabled[key] ||
        slot.busy ||
        delivering.current.has(member.id) ||
        !matchingSlot(canvas, member, slot)
      )
        continue;
      const address = `${slot.documentId}:${slot.generation}`;
      for (const intent of Object.values(scrollDesired[key] ?? {})) {
        if (
          intent.memberId === member.id &&
          intent.documentId === slot.documentId &&
          intent.generation === slot.generation
        )
          continue;
        const deliveryKey = canonicalJson([member.id, intent.surface]);
        const previous = deliveries.current.get(deliveryKey);
        if (previous?.address === address && previous.version === intent.version) continue;
        if (!slot.features.includes('scrollSync')) {
          deliveries.current.set(deliveryKey, { address, version: intent.version, status: 'unsynced' });
          continue;
        }
        delivering.current.add(member.id);
        void instance
          .command(
            member.id,
            { type: 'setScroll', surface: intent.surface, x: intent.x, y: intent.y },
            { documentId: slot.documentId!, generation: slot.generation },
          )
          .then(
            (result) => {
              const applied = result.type === 'applied' ? result.state.scroll : undefined;
              const status = !applied
                ? 'unsynced'
                : Math.abs(applied.x - intent.x) > 0.02 || Math.abs(applied.y - intent.y) > 0.02
                  ? 'clamped'
                  : 'synced';
              deliveries.current.set(deliveryKey, { address, version: intent.version, status });
            },
            () => {
              // Refusal is explicit for this version/admission. A future
              // user observation or fresh generation can try its own target.
              deliveries.current.set(deliveryKey, { address, version: intent.version, status: 'unsynced' });
            },
          )
          .finally(() => {
            delivering.current.delete(member.id);
            setScrollTick((n) => n + 1);
          });
        break;
      }
    }
  }, [canvas, slots, scrollDesired, scrollDisabled, blocked, gesture, pool, scrollTick]);
  const scrollStatus = (member: IndexedMember) => {
    const key = comparisonKey(member),
      intents = key ? Object.values(scrollDesired[key] ?? {}) : [];
    if (!key || scrollDisabled[key]) return 'off';
    if (!intents.length) return 'ready';
    const slot = slots.find((s) => s.memberId === member.id && s.admitted);
    if (!slot?.documentId) return 'pending';
    const states = intents.flatMap((intent) => {
      if (
        intent.memberId === member.id &&
        intent.documentId === slot.documentId &&
        intent.generation === slot.generation
      )
        return [];
      const result = deliveries.current.get(canonicalJson([member.id, intent.surface]));
      return result?.address === `${slot.documentId}:${slot.generation}` && result.version === intent.version
        ? [result.status]
        : ['pending'];
    });
    return states.includes('unsynced')
      ? 'unsynced'
      : states.includes('pending')
        ? 'pending'
        : states.includes('clamped')
          ? 'clamped'
          : 'synced';
  };
  const selectedGroupStatus = members.map(statusFor);
  const summary = !active?.length
    ? 'Declared inputs'
    : selectedGroupStatus.every((s) => s === 'applied')
      ? 'Applied to all'
      : 'Mixed / pending';
  return {
    group,
    active: !!active?.length,
    assignmentFor,
    statusFor,
    scrollStatus,
    onEvent,
    closePicker,
    inert: !!anchor,
    button: group ? (
      <DockButton label="Fixture sync" active={!!anchor} disabled={blocked} onClick={(e) => setAnchor(e.currentTarget)}>
        Compare
      </DockButton>
    ) : null,
    panel: group && (
      <StoryDropdown anchor={anchor} onClose={closePicker} phone={compact}>
        <Typography variant="overline">Variant comparison</Typography>
        <Typography data-testid="group-fixture-status" variant="body2">
          {summary}
        </Typography>
        {members.map((member) => (
          <Typography key={member.id} variant="caption" component="p">
            {member.title}: {statusFor(member)} · scroll {scrollStatus(member)}
          </Typography>
        ))}
        <MenuItem disabled={!active?.length} onClick={clear}>
          Clear Fixture override
        </MenuItem>
        {[...targets]
          .filter(
            ([, choices]) =>
              choices.size > 1 || [...choices.values()].some((c) => c.latency.length || c.failures.length),
          )
          .map(([slot, choices]) => (
            <Box key={slot}>
              <Divider />
              <Typography variant="overline">{slot}</Typography>
              {[...choices.values()].map((choice) => (
                <Box key={choice.name}>
                  <MenuItem onClick={() => apply({ slot, fixture: choice.name })}>
                    {slot} · {choice.name}
                  </MenuItem>
                  {choice.latency.map((name) => (
                    <MenuItem
                      key={`latency:${name}`}
                      onClick={() => apply({ slot, fixture: choice.name, variant: { kind: 'latency', name } })}
                    >
                      {slot} · {choice.name} · Latency {name}
                    </MenuItem>
                  ))}
                  {choice.failures.map((name) => (
                    <MenuItem
                      key={`failure:${name}`}
                      onClick={() => apply({ slot, fixture: choice.name, variant: { kind: 'failure', name } })}
                    >
                      {slot} · {choice.name} · Failure {name}
                    </MenuItem>
                  ))}
                </Box>
              ))}
            </Box>
          ))}
        <Divider />
        <MenuItem
          onClick={() => {
            setScrollDisabled((old) => ({ ...old, [group]: !old[group] }));
            setScrollDesired((old) => {
              const next = { ...old };
              delete next[group];
              return next;
            });
          }}
        >
          {scrollDisabled[group] ? 'Enable scroll sync' : 'Disable scroll sync'}
        </MenuItem>
      </StoryDropdown>
    ),
  };
}
