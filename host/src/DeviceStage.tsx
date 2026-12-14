import { Box, Typography } from '@mui/material';
import { type Ref, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DeviceGeometry, KeyboardLayout, ManifestDevice, Shell } from '../../shared/types';
import { FrameSkeleton } from './FrameSkeleton';
import { ACCESSORY_HEIGHT } from './keyboard';
import { tokens } from './tokens';

export interface StageKeyboard {
  visible: boolean;
  layout: KeyboardLayout;
  /** Requested height (without accessory). */
  height: number;
  accessory: boolean;
  accessoryHeight?: number;
  /** Overlap the bridge reported as applied (browser / standalone shells). */
  applied: number;
}

export type ScaleMode = 'fit' | 'actual';

const BEZEL = 14;
export const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock';

function StatusBar({ height, dark, device }: { height: number; dark: boolean; device: ManifestDevice }) {
  if (height <= 0) return null;
  const color = dark ? '#fff' : '#000';
  return (
    <Box
      sx={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        px: device.kind === 'tablet' ? 2.5 : 4,
        pt: device.kind === 'phone' ? '6px' : 0,
        color,
        fontSize: 15,
        fontWeight: 600,
        pointerEvents: 'none',
        zIndex: 3,
      }}
    >
      <span>9:41</span>
      <span style={{ fontSize: 12, letterSpacing: 1 }}>●●● ▮</span>
    </Box>
  );
}

function Island({ device, landscape }: { device: ManifestDevice; landscape: boolean }) {
  if (landscape || !device.topCutout.startsWith('dynamic-island')) {
    if (device.topCutout === 'punch-hole' && !landscape) {
      return (
        <Box
          sx={{
            position: 'absolute',
            top: 10,
            left: '50%',
            ml: '-6px',
            width: 12,
            height: 12,
            borderRadius: '50%',
            bgcolor: '#000',
            zIndex: 4,
          }}
        />
      );
    }
    return null;
  }
  const w = device.topCutout === 'dynamic-island-compact' ? 120 : 126;
  return (
    <Box
      sx={{
        position: 'absolute',
        top: 11,
        left: '50%',
        ml: `${-w / 2}px`,
        width: w,
        height: 36,
        borderRadius: 18,
        bgcolor: '#000',
        zIndex: 4,
        pointerEvents: 'none',
      }}
    />
  );
}

const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

function KeyboardArt({ kb, dark }: { kb: StageKeyboard; dark: boolean }) {
  const bg = dark ? '#2b2b30' : '#d1d3d9';
  const key = dark ? '#5b5b60' : '#ffffff';
  const text = dark ? '#fff' : '#000';
  return (
    <Box sx={{ height: '100%', bgcolor: bg, display: 'flex', flexDirection: 'column', color: text }}>
      {kb.accessory && (
        <Box
          sx={{
            height: kb.accessoryHeight ?? ACCESSORY_HEIGHT,
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            px: 2,
            borderBottom: `1px solid ${dark ? '#3a3a40' : '#b8bac0'}`,
            fontSize: 15,
          }}
        >
          <span>⌃ ⌄</span>
          <span style={{ color: '#0a84ff', fontWeight: 600 }}>Done</span>
        </Box>
      )}
      {kb.layout === 'ios-zh' && (
        <Box sx={{ height: 42, flex: 'none', display: 'flex', alignItems: 'center', gap: 2.5, px: 2, fontSize: 16 }}>
          <span>你好</span>
          <span>我</span>
          <span>在</span>
          <span>这</span>
          <span>的</span>
        </Box>
      )}
      {kb.layout === 'hardware' ? (
        <Box
          sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, opacity: 0.8 }}
        >
          ⌘ shortcut bar
        </Box>
      ) : (
        <Box
          sx={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: '10px',
            px: '3px',
            pb: 3,
          }}
        >
          {KEY_ROWS.map((row) => (
            <Box key={row} sx={{ display: 'flex', justifyContent: 'center', gap: '6px' }}>
              {[...row].map((c) => (
                <Box
                  key={c}
                  sx={{
                    flex: '0 1 34px',
                    height: 42,
                    bgcolor: key,
                    borderRadius: '5px',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 20,
                    boxShadow: '0 1px 0 rgba(0,0,0,0.35)',
                  }}
                >
                  {c}
                </Box>
              ))}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}

export function DeviceStage({
  frameUrl,
  frameKey,
  device,
  geometry,
  landscape,
  shell,
  scale,
  keyboard,
  dark,
  iframeRef,
  onFrameLoad,
  banner,
  inert,
  caption,
  glow,
  frameContent,
  placeholder = false,
  keyboardViewport,
  overlayRoot,
  onGeometry,
}: {
  frameUrl: string | null;
  frameKey: string;
  device: ManifestDevice;
  geometry: DeviceGeometry;
  landscape: boolean;
  shell: Shell;
  scale: ScaleMode;
  keyboard: StageKeyboard;
  dark: boolean;
  iframeRef: Ref<HTMLIFrameElement>;
  onFrameLoad: () => void;
  banner?: React.ReactNode;
  /** While Host UI owns the keyboard, the app cannot pull focus back into the frame. */
  inert?: boolean;
  /** Small label under the frame; the stage draws no background when set. */
  caption?: React.ReactNode;
  /** Ambient light around the frame (any CSS colour). */
  glow?: string;
  /** Construct v2 uses an already-admitted pool element or a read-only thumbnail. */
  frameContent?: (zoom: number) => React.ReactNode;
  placeholder?: boolean;
  /** v2 native shell's actual correlated viewport, not a second subtraction. */
  keyboardViewport?: { width: number; height: number };
  /** v2 pool is a stable DOM sibling; put the shared art above its iframe. */
  overlayRoot?: HTMLElement | null;
  onGeometry?: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const [overlayRect, setOverlayRect] = useState<{ left: number; top: number; width: number; height: number } | null>(
    null,
  );
  /** The frame key whose document finished loading (skeleton until then). */
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [avail, setAvail] = useState({ w: 800, h: 600 });
  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setAvail({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const mobile = device.kind !== 'desktop';
  const bezel = mobile ? BEZEL : 1;
  const screen = geometry.screen;
  const outerW = screen.width + bezel * 2;
  const outerH = screen.height + bezel * 2;
  const pad = 24;
  const padY = caption ? 44 : pad;
  const fit = Math.min(1, (avail.w - pad * 2) / outerW, (avail.h - padY * 2) / outerH);
  const factor = scale === 'fit' ? Math.max(0.1, fit) : 1;

  const kbBase = keyboard.visible ? keyboard.height : 0;
  const kbTotal = kbBase > 0 ? kbBase + (keyboard.accessory ? (keyboard.accessoryHeight ?? ACCESSORY_HEIGHT) : 0) : 0;
  const nativeShrink =
    shell === 'native' && keyboard.layout !== 'ipad-floating'
      ? keyboardViewport
        ? Math.max(0, geometry.viewport.height - keyboardViewport.height)
        : kbTotal
      : 0;
  const frameHeight = Math.max(0, geometry.viewport.height - nativeShrink);
  // Drawn keyboard: native shells draw the requested keyboard under the shrunk
  // web view; other shells draw exactly the applied overlap.
  const drawnTop =
    shell === 'native'
      ? geometry.offset.top + frameHeight
      : geometry.offset.top + geometry.viewport.height - keyboard.applied;
  const drawnHeight = shell === 'native' ? nativeShrink : keyboard.applied;
  const showDrawn = keyboard.visible && drawnHeight > 0;
  const floating = keyboard.visible && keyboard.layout === 'ipad-floating';
  const statusHeight = mobile ? (shell === 'browser' ? geometry.chrome.top : geometry.safe.top) : 0;

  // Keep the drawn keyboard animated even when the bridge answers late.
  const [anim, setAnim] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run the slide animation whenever visibility flips.
  useEffect(() => {
    setAnim(true);
    const t = setTimeout(() => setAnim(false), 260);
    return () => clearTimeout(t);
  }, [showDrawn]);

  useLayoutEffect(() => {
    if (!overlayRoot || !screenRef.current) return;
    const update = () => {
      const r = screenRef.current?.getBoundingClientRect(),
        root = overlayRoot.getBoundingClientRect();
      if (!r) return;
      const next = {
        left: r.left - root.left,
        top: r.top - root.top,
        width: screen.width * factor,
        height: screen.height * factor,
      };
      setOverlayRect((prior) =>
        prior &&
        prior.left === next.left &&
        prior.top === next.top &&
        prior.width === next.width &&
        prior.height === next.height
          ? prior
          : next,
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(screenRef.current);
    if (hostRef.current) observer.observe(hostRef.current);
    window.addEventListener('resize', update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [overlayRoot, factor, screen.width, screen.height]);
  // Reposition the stable v2 browsing context after the actual stage DOM
  // (including a native keyboard resize) commits. Legacy has no callback.
  useLayoutEffect(() => {
    onGeometry?.();
  });
  const keyboardDecorations = (
    <>
      <Box
        data-testid="keyboard"
        data-applied={showDrawn ? drawnHeight : 0}
        sx={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: drawnTop,
          height: shell === 'browser' ? screen.height - drawnTop : drawnHeight,
          transform: showDrawn ? 'translateY(0)' : `translateY(${screen.height}px)`,
          transition: anim ? 'transform 250ms cubic-bezier(0.2, 0.9, 0.3, 1)' : 'none',
          zIndex: 5,
          pointerEvents: 'none',
        }}
      >
        {showDrawn && <KeyboardArt kb={keyboard} dark={dark} />}
      </Box>
      {floating && (
        <Box
          sx={{
            position: 'absolute',
            bottom: 40,
            left: '50%',
            ml: '-160px',
            width: 320,
            height: 250,
            borderRadius: 3,
            overflow: 'hidden',
            zIndex: 5,
            boxShadow: '0 8px 30px rgba(0,0,0,0.5)',
            pointerEvents: 'none',
          }}
        >
          <KeyboardArt kb={{ ...keyboard, accessory: false }} dark={dark} />
        </Box>
      )}
    </>
  );
  return (
    <Box
      ref={hostRef}
      sx={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        position: 'relative',
        // On the backdrop the frame's glow must spill past the stage (it is fitted, so nothing scrolls).
        overflow: caption ? 'visible' : scale === 'fit' ? 'hidden' : 'auto',
        bgcolor: caption ? 'transparent' : tokens.stage,
        display: 'flex',
        alignItems: scale === 'fit' ? 'center' : 'flex-start',
        justifyContent: scale === 'fit' ? 'center' : 'flex-start',
      }}
    >
      {banner}
      <Box
        sx={{
          position: 'relative',
          width: outerW * factor,
          height: outerH * factor,
          flex: 'none',
          m: scale === 'fit' ? 0 : `${pad}px`,
        }}
      >
        {caption && (
          <Box
            sx={{
              position: 'absolute',
              top: '100%',
              left: '50%',
              transform: 'translateX(-50%)',
              mt: 1.75,
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              whiteSpace: 'nowrap',
              fontSize: 12.5,
              color: tokens.textSecondary,
            }}
          >
            {caption}
          </Box>
        )}
        <Box
          data-testid="device-frame"
          sx={{
            width: outerW,
            height: outerH,
            transform: `scale(${factor})`,
            transformOrigin: 'top left',
            p: `${bezel}px`,
            borderRadius: mobile ? `${device.cornerRadius + bezel}px` : '4px',
            bgcolor: mobile ? '#1c1c1f' : tokens.divider,
            boxShadow: [
              mobile ? '0 0 0 2px #3a3a3f, 0 30px 80px rgba(0,0,0,0.6)' : '0 20px 60px rgba(0,0,0,0.5)',
              glow ? `0 0 140px 36px ${glow}` : null,
            ]
              .filter(Boolean)
              .join(', '),
            transition: 'box-shadow 600ms ease',
          }}
        >
          <Box
            ref={screenRef}
            sx={{
              position: 'relative',
              width: screen.width,
              height: screen.height,
              overflow: 'hidden',
              borderRadius: mobile ? `${device.cornerRadius}px` : 0,
              bgcolor: placeholder ? tokens.frameBg : dark ? '#000' : '#fff',
            }}
          >
            {!placeholder && shell === 'browser' && mobile && geometry.chrome.top > 0 && (
              <Box
                sx={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: geometry.chrome.top,
                  bgcolor: dark ? '#1c1c1e' : '#f2f2f7',
                  display: 'flex',
                  alignItems: 'flex-end',
                  justifyContent: 'center',
                  pb: device.kind === 'tablet' ? 1 : 0,
                }}
              >
                {device.kind === 'tablet' && (
                  <Box sx={{ width: '50%', height: 32, borderRadius: 2, bgcolor: dark ? '#2c2c2e' : '#e3e3e8' }} />
                )}
              </Box>
            )}
            {!placeholder && <StatusBar height={statusHeight} dark={dark} device={device} />}
            <Island device={device} landscape={landscape} />
            {frameContent !== undefined ? (
              <Box
                inert={inert}
                sx={{
                  position: 'absolute',
                  top: geometry.offset.top,
                  left: geometry.offset.left,
                  width: geometry.viewport.width,
                  height: frameHeight,
                  overflow: 'hidden',
                }}
              >
                {frameContent(factor)}
              </Box>
            ) : frameUrl ? (
              <iframe
                key={frameKey}
                ref={iframeRef}
                title="Story"
                src={frameUrl}
                sandbox={SANDBOX}
                inert={inert}
                allow="clipboard-read; clipboard-write"
                onLoad={() => {
                  setLoadedKey(frameKey);
                  onFrameLoad();
                }}
                style={{
                  position: 'absolute',
                  top: geometry.offset.top,
                  left: geometry.offset.left,
                  width: geometry.viewport.width,
                  height: frameHeight,
                  border: 0,
                  background: 'transparent',
                  transition: 'height 250ms cubic-bezier(0.2, 0.9, 0.3, 1)',
                }}
              />
            ) : (
              <Box
                sx={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: tokens.textMuted }}
              >
                <Typography>Choose a review and a board.</Typography>
              </Box>
            )}
            {frameUrl && (
              <Box
                sx={{
                  position: 'absolute',
                  top: geometry.offset.top,
                  left: geometry.offset.left,
                  width: geometry.viewport.width,
                  height: frameHeight,
                  pointerEvents: loadedKey === frameKey ? 'none' : 'auto',
                }}
              >
                <FrameSkeleton zoom={factor} fade={loadedKey === frameKey} />
              </Box>
            )}
            {!placeholder && shell === 'browser' && mobile && geometry.chrome.bottom > 0 && (
              <Box
                sx={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: geometry.chrome.bottom,
                  bgcolor: dark ? '#1c1c1e' : '#f2f2f7',
                  display: 'flex',
                  justifyContent: 'center',
                  pt: 1,
                }}
              >
                <Box
                  sx={{
                    width: '86%',
                    height: 36,
                    borderRadius: 18,
                    bgcolor: dark ? '#2c2c2e' : '#e3e3e8',
                    color: dark ? '#ddd' : '#333',
                    fontSize: 13,
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  {frameUrl ? new URL(frameUrl).host.split('.')[0] : ''}
                </Box>
              </Box>
            )}
            {overlayRoot && overlayRect
              ? createPortal(
                  <Box
                    sx={{
                      position: 'absolute',
                      left: overlayRect.left,
                      top: overlayRect.top,
                      width: screen.width,
                      height: screen.height,
                      transform: `scale(${overlayRect.width / screen.width},${overlayRect.height / screen.height})`,
                      transformOrigin: '0 0',
                      pointerEvents: 'none',
                      overflow: 'hidden',
                      borderRadius: mobile ? `${device.cornerRadius}px` : 0,
                      zIndex: 5,
                    }}
                  >
                    {keyboardDecorations}
                  </Box>,
                  overlayRoot,
                )
              : keyboardDecorations}
            {mobile && device.hasHomeIndicator && (
              <Box
                sx={{
                  position: 'absolute',
                  bottom: 8,
                  left: '50%',
                  ml: '-67px',
                  width: 134,
                  height: 5,
                  borderRadius: 3,
                  bgcolor: dark ? '#fff' : '#000',
                  opacity: 0.85,
                  zIndex: 6,
                  pointerEvents: 'none',
                }}
              />
            )}
          </Box>
        </Box>
      </Box>
    </Box>
  );
}
