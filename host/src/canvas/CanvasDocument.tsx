// Dedicated, response-CSP-scoped new-format Canvas document. The legacy
// review document never admits a v2 renderer. T7 adds live slots to the
// thumbnail surface and the same guarded document-leave path.
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import GridViewIcon from '@mui/icons-material/GridViewOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Box, Typography } from '@mui/material';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canonicalJson } from '../../../packages/construct-core/src/identity';
import {
  type LayoutRead,
  layoutEditSchema,
  layoutReadSchema,
} from '../../../packages/construct-core/src/layout-contract';
import type { IndexedMember, PublicCanvas } from '../../../packages/construct-core/src/registry-contract';
import { frameGeometry } from '../../../packages/device-catalogue/src';
import {
  type CanvasDocumentPolicy,
  type CanvasSummary,
  canvasDocumentPolicy,
  canvasNavigateSchema,
  canvasUrl,
} from '../../../shared/canvasNavigation';
import { hostUrl, type ReviewSummary } from '../../../shared/types';
import { api, subscribeEvents } from '../api';
import { Backdrop } from '../Backdrop';
import { Glass, Pill, ThemePill, ZoomPill } from '../Chrome';
import { DeviceStage, type StageKeyboard } from '../DeviceStage';
import { Dock, DockButton, DockDivider } from '../Dock';
import { ListPicker } from '../ListPicker';
import { useThemeControls } from '../theme';
import { tokens } from '../tokens';
import { type PreviewInput, Thumbnail, useCanvasPreviews } from './previews';
import { CanvasSurface, type LayoutDrag, type SurfaceHandle, type VisibleMember } from './Surface';
import { type CanvasView, catalogueManifest, memberBoot, readCanvasView, viewUrl } from './view';

const noKeyboard: StageKeyboard = { visible: false, layout: 'none', height: 0, accessory: false, applied: 0 };
type LayoutReceipt = { sessionId: string | null; semanticRevision: string; indexRevision: number; layout: LayoutRead };
export function CanvasDocument({ policy }: { policy: CanvasDocumentPolicy }) {
  const { scheme } = useThemeControls();
  const [canvas, setCanvas] = useState<PublicCanvas | null>(null),
    canvasRef = useRef<PublicCanvas | null>(null);
  const [view, setView] = useState<CanvasView>(readCanvasView);
  const [sources, setSources] = useState<CanvasSummary[]>([]),
    [reviews, setReviews] = useState<ReviewSummary[]>([]);
  const [picker, setPicker] = useState<HTMLElement | null>(null);
  const [notice, setNotice] = useState(''),
    [blocked, setBlocked] = useState(false),
    blockedRef = useRef(false);
  const [leaving, setLeaving] = useState(false),
    leavingRef = useRef(false);
  const [saving, setSaving] = useState(false),
    mutation = useRef<AbortController | null>(null);
  const [gesture, setGesture] = useState(false),
    [zoom, setZoom] = useState(0.45);
  const [visible, setVisible] = useState<VisibleMember[]>([]);
  const layoutReceipt = useRef<LayoutReceipt | null>(null);
  const surface = useRef<SurfaceHandle>(null),
    unusedIframe = useRef<HTMLIFrameElement>(null);
  const beforeLeave = useRef<() => Promise<void>>(async () => undefined);
  const refreshSequence = useRef(0);
  const stopAdmission = useCallback(() => {
    blockedRef.current = true;
    setBlocked(true);
    mutation.current?.abort();
  }, []);
  const leave = useCallback(
    async (url: string, policySwitch = false) => {
      if (leavingRef.current) return;
      leavingRef.current = true;
      setLeaving(true);
      stopAdmission();
      await beforeLeave.current().catch(() => undefined);
      if (policySwitch) location.reload();
      else location.assign(url);
    },
    [stopAdmission],
  );
  const refreshSources = useCallback(() => {
    void api.canvases().then(setSources, () => undefined);
    void api.reviews().then(setReviews, () => undefined);
  }, []);
  const refresh = useCallback(async () => {
    const seq = ++refreshSequence.current;
    try {
      let detail = await api.canvas(policy.canvasId);
      if (seq !== refreshSequence.current || leavingRef.current) return;
      const next = canvasDocumentPolicy(detail, location.origin);
      if (canonicalJson(next) !== canonicalJson(policy)) {
        // A response CSP is immutable, including same-origin incarnation
        // changes. Never update the admitted origin in this document.
        setNotice('Source policy changed — reopening Canvas');
        await leave(location.href, true);
        return;
      }
      const pending = layoutReceipt.current;
      if (pending && pending.sessionId === detail.sessionId && pending.semanticRevision === detail.semanticRevision) {
        if (detail.layout.revision === pending.layout.revision) layoutReceipt.current = null;
        else if (detail.indexRevision <= pending.indexRevision)
          detail = {
            ...detail,
            layout: pending.layout,
            lastGoodLayout: pending.layout.state === 'invalid' ? detail.lastGoodLayout : pending.layout.document,
          };
        else layoutReceipt.current = null;
      } else layoutReceipt.current = null;
      canvasRef.current = detail;
      setCanvas(detail);
      blockedRef.current = false;
      setBlocked(false);
    } catch (error) {
      if (seq !== refreshSequence.current || leavingRef.current) return;
      stopAdmission();
      await beforeLeave.current().catch(() => undefined);
      setNotice(`Canvas unavailable: ${String(error)}`);
      setCanvas((previous) => {
        const next = previous
          ? { ...previous, status: 'unreachable' as const, origin: null, sessionId: null, writeReady: false }
          : null;
        canvasRef.current = next;
        return next;
      });
    }
  }, [policy, leave, stopAdmission]);
  useEffect(() => {
    void refresh();
    refreshSources();
    const unsubscribe = subscribeEvents(
      (event) => {
        if (event.type === 'canvas-changed') {
          refreshSources();
          if (event.ids.includes(policy.canvasId)) void refresh();
        } else if (event.type === 'canvas-navigate') {
          const target = canvasNavigateSchema.safeParse(event.target),
            seen = `${event.seq}@${event.at}`;
          if (!target.success || sessionStorage.getItem('sbr-nav-seen') === seen) return;
          sessionStorage.setItem('sbr-nav-seen', seen);
          if (target.data.canvas === policy.canvasId) {
            const url = canvasUrl(location.origin, target.data);
            setView(readCanvasView(new URL(url)));
          } else void leave(canvasUrl(location.origin, target.data));
        } else if (event.type === 'navigate') {
          const seen = `${event.seq}@${event.at}`;
          if (sessionStorage.getItem('sbr-nav-seen') === seen) return;
          sessionStorage.setItem('sbr-nav-seen', seen);
          void leave(hostUrl(location.origin, event.target));
        } else if (event.type === 'review-changed' || event.type === 'review_updated') refreshSources();
      },
      () => {
        void refresh();
        refreshSources();
      },
    );
    return () => {
      refreshSequence.current++;
      unsubscribe();
      mutation.current?.abort();
    };
  }, [policy.canvasId, refresh, refreshSources, leave]);
  useEffect(() => {
    if (!leaving) history.replaceState(null, '', viewUrl(policy.canvasId, view));
  }, [policy.canvasId, view, leaving]);
  useEffect(() => {
    const pop = () => setView(readCanvasView());
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        e.key === 'Escape' &&
        !picker &&
        !target?.isContentEditable &&
        !['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')
      )
        setView((v) => ({ ...v, mode: 'canvas' }));
    };
    window.addEventListener('popstate', pop);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('popstate', pop);
      window.removeEventListener('keydown', key);
    };
  }, [picker]);
  useEffect(() => {
    if (canvas) document.title = `${canvas.title} · Construct`;
  }, [canvas]);
  const selected = canvas?.members.find((m) => m.id === view.selected);
  const writable =
    !!canvas &&
    !blocked &&
    !saving &&
    canvas.status === 'live' &&
    canvas.writeReady &&
    canvas.layout.state !== 'invalid' &&
    canvas.origin === policy.origin &&
    canvas.sessionId === policy.sessionId;
  const moveLayout = useCallback(
    async (edit: LayoutDrag) => {
      const current = canvasRef.current;
      if (
        !current ||
        blockedRef.current ||
        mutation.current ||
        current.status !== 'live' ||
        !current.writeReady ||
        current.layout.state === 'invalid' ||
        !policy.origin ||
        current.sessionId !== policy.sessionId ||
        current.origin !== policy.origin
      )
        return;
      if (current.semanticRevision !== edit.semanticRevision || current.layout.revision !== edit.layoutRevision) {
        setNotice('Layout conflict — the source changed during the drag');
        void refresh();
        return;
      }
      const controller = new AbortController();
      mutation.current = controller;
      setSaving(true);
      try {
        const body = layoutEditSchema.parse({
          type: 'edit',
          canvasId: current.id,
          semanticRevision: edit.semanticRevision,
          layoutRevision: edit.layoutRevision,
          edits: [{ type: 'set-position', key: edit.key, x: edit.x, y: edit.y }],
        });
        const cap = await api.layoutCapability(current.id, controller.signal);
        if (
          blockedRef.current ||
          cap.origin !== policy.origin ||
          cap.canvasId !== current.id ||
          cap.sessionId !== policy.sessionId ||
          canvasRef.current?.sessionId !== policy.sessionId
        )
          throw new Error('Retired layout capability');
        const response = await fetch(new URL('/__construct/v2/layout', policy.origin), {
          method: 'POST',
          mode: 'cors',
          credentials: 'omit',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${cap.capability}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!response.ok) {
          const error = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
          throw new Error(error?.error?.message ?? `Layout conflict (${response.status})`);
        }
        const layout = layoutReadSchema.parse(await response.json());
        if (
          blockedRef.current ||
          layout.state === 'invalid' ||
          canvasRef.current?.sessionId !== policy.sessionId ||
          canvasRef.current?.semanticRevision !== current.semanticRevision
        )
          return;
        layoutReceipt.current = {
          sessionId: current.sessionId,
          semanticRevision: current.semanticRevision,
          indexRevision: current.indexRevision,
          layout,
        };
        const next = { ...canvasRef.current, layout, lastGoodLayout: layout.document };
        canvasRef.current = next;
        setCanvas(next);
        setNotice('Layout saved');
        void refresh();
      } catch (error) {
        if (!controller.signal.aborted) {
          setNotice(`Layout conflict: ${String(error)}`);
          void refresh();
        }
      } finally {
        if (mutation.current === controller) {
          mutation.current = null;
          setSaving(false);
        }
      }
    },
    [policy, refresh],
  );
  const boot = useCallback((member: IndexedMember) => memberBoot(member, view, scheme), [view, scheme]);
  const inputs: PreviewInput[] = useMemo(() => {
    if (!canvas) return [];
    const order = new Map(visible.map((v, i) => [v.id, { ...v, i }]));
    return [...canvas.members]
      .sort(
        (a, b) =>
          (a.id === view.selected ? -1 : b.id === view.selected ? 1 : 0) ||
          Number(order.get(b.id)?.visible ?? false) - Number(order.get(a.id)?.visible ?? false) ||
          (order.get(a.id)?.distance ?? Infinity) - (order.get(b.id)?.distance ?? Infinity) ||
          a.id.localeCompare(b.id),
      )
      .map((member) => ({
        eligible: !blocked && !leaving && canvas.status === 'live' && member.status === 'static-only',
        story: member.story,
        variant: member.variant,
        request: {
          memberId: member.id,
          sessionId: canvas.sessionId,
          sourceRevision: member.sourceRevision,
          graphId: member.graphId,
          graphRevision: member.graphRevision,
          assignment: member.assignment,
          boot: boot(member),
        },
      }));
  }, [canvas, view.selected, visible, boot, blocked, leaving]);
  const previews = useCanvasPreviews(policy.canvasId, inputs, gesture || leaving);
  const inputByMember = new Map(inputs.map((input) => [input.request.memberId, input]));
  const render = (member: IndexedMember) => (
    <Thumbnail entry={previews[member.id]} input={inputByMember.get(member.id)} />
  );
  const select = useCallback((id: string) => setView((v) => ({ ...v, selected: id })), []);
  const focus = useCallback((id: string) => setView((v) => ({ ...v, mode: 'focus', selected: id })), []);
  const page = (id: string) =>
    window.open(viewUrl(policy.canvasId, { ...view, selected: id, mode: 'page' }), '_blank', 'noopener');
  const staged = view.mode !== 'canvas' && selected;
  const stageBoot = staged ? boot(selected) : null;
  const items = [
    ...sources.map((c) => ({ id: c.id, label: c.title, detail: `${c.status} · ${c.path}`, group: 'Canvases' })),
    ...reviews.map((r) => ({ id: r.id, label: r.title, detail: r.state, group: 'Reviews' })),
  ];
  return (
    <Box
      data-testid="construct-canvas-document"
      data-policy-origin={policy.origin ?? 'none'}
      data-policy-session={policy.sessionId ?? 'none'}
      data-layout-revision={canvas?.layout.revision ?? 'unknown'}
      data-write-ready={String(writable)}
      sx={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        bgcolor: tokens.canvas,
        color: tokens.text,
        fontFamily: tokens.font,
      }}
    >
      {canvas ? (
        staged && stageBoot ? (
          <Backdrop glow={null}>
            <DeviceStage
              frameUrl={null}
              frameKey={selected.id}
              device={catalogueManifest(stageBoot.device)}
              geometry={frameGeometry(stageBoot.device, stageBoot.orientation, stageBoot.shell).geometry}
              landscape={stageBoot.orientation === 'landscape'}
              shell={stageBoot.shell}
              scale="fit"
              keyboard={noKeyboard}
              dark={stageBoot.theme === 'dark'}
              iframeRef={unusedIframe}
              onFrameLoad={() => undefined}
              frameContent={render(selected)}
              inert={Boolean(picker)}
              caption={
                view.mode === 'focus' ? (
                  <>
                    {selected.title} · {catalogueManifest(stageBoot.device).name}
                  </>
                ) : undefined
              }
            />
          </Backdrop>
        ) : (
          <CanvasSurface
            ref={surface}
            canvas={canvas}
            selected={view.selected}
            writable={writable}
            boot={boot}
            render={render}
            select={select}
            focus={focus}
            page={page}
            moveLayout={moveLayout}
            onZoom={setZoom}
            onGesture={setGesture}
            onVisible={setVisible}
          />
        )
      ) : (
        <Backdrop glow={null}>
          <Typography sx={{ m: 'auto', color: tokens.textMuted }}>Loading Canvas…</Typography>
        </Backdrop>
      )}
      <Box
        data-chrome
        sx={{
          position: 'absolute',
          top: 'calc(var(--sat, 0px) + 16px)',
          left: 'calc(var(--sal, 0px) + 16px)',
          display: 'flex',
          gap: 1,
          alignItems: 'center',
          maxWidth: 'calc(100% - 32px)',
        }}
      >
        <Pill title="Choose source" onClick={(e) => setPicker(e.currentTarget)}>
          {canvas?.title ?? 'Canvas'}
        </Pill>
        {canvas && (
          <Glass sx={{ px: 1.5, py: 0.75, fontSize: 12, color: tokens.textSecondary }}>
            {leaving ? 'Reopening' : blocked ? 'Unavailable' : canvas.status === 'live' ? 'Live source' : canvas.status}
            {!writable && ' · Read-only'}
            {canvas.layout.state === 'invalid' && ' · Invalid layout'}
          </Glass>
        )}
      </Box>
      <Dock>
        {staged ? (
          <DockButton label="Back to Canvas" onClick={() => setView((v) => ({ ...v, mode: 'canvas' }))}>
            <ArrowBackIcon sx={{ fontSize: 18 }} />
            Canvas
          </DockButton>
        ) : (
          <>
            <DockButton
              label="Focus selected frame"
              disabled={!selected}
              onClick={() => selected && focus(selected.id)}
            >
              <GridViewIcon sx={{ fontSize: 18 }} />
            </DockButton>
            <ZoomPill
              zoom={zoom}
              onZoomIn={() => surface.current?.zoomBy(1.25)}
              onZoomOut={() => surface.current?.zoomBy(0.8)}
              onActual={() => surface.current?.actual()}
              onFit={() => surface.current?.fit()}
              onSelection={selected ? () => surface.current?.selection() : null}
            />
          </>
        )}
        <DockDivider />
        <DockButton label="Open frame page" disabled={!selected} onClick={() => selected && page(selected.id)}>
          <OpenInNewIcon sx={{ fontSize: 18 }} />
        </DockButton>
        <ThemePill dock />
      </Dock>
      {notice && (
        <Glass
          sx={{
            position: 'absolute',
            bottom: 16,
            right: 16,
            maxWidth: 360,
            p: 1.5,
            fontSize: 13,
            color: tokens.textSecondary,
          }}
        >
          <Typography data-testid="canvas-notice" sx={{ fontSize: 13 }}>
            {notice}
          </Typography>
          <Pill title="Dismiss" onClick={() => setNotice('')}>
            Dismiss
          </Pill>
        </Glass>
      )}
      <ListPicker
        open={Boolean(picker)}
        anchor={picker}
        title="Source"
        items={items}
        selectedId={policy.canvasId}
        onClose={() => setPicker(null)}
        onChoose={(id) => {
          setPicker(null);
          if (id === policy.canvasId) return;
          void leave(
            id.startsWith('canvas:')
              ? canvasUrl(location.origin, { canvas: id })
              : hostUrl(location.origin, { review: id }),
          );
        }}
      />
    </Box>
  );
}
