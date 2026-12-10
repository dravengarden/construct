// Local same-origin spike harness protocol. No service/Host bridge changes.
export type StoryName =
  | 'Overview'
  | 'PlayedPatch'
  | 'SearchAndCommit'
  | 'SeededPatch'
  | 'FailedRead'
  | 'Missing'
  | 'DocumentError'
  | 'ManyFiles'
  | 'RawAnnotation';
export type FixtureOverride = 'marker' | 'large' | 'slow' | 'failure';
export interface FrameRequest {
  story: StoryName;
  fixture?: FixtureOverride;
  args?: { title?: string; path?: string; search?: boolean };
}
export type FrameDiagnostics = {
  trace: string[];
  disposed: boolean;
  busy: string[];
  marker?: string;
  dataLabel?: string;
  calls?: number;
  wrappers: number;
};
export interface FrameApi {
  mount(request: FrameRequest): Promise<FrameDiagnostics>;
  awaitIdle(limit?: number): Promise<{ now: number; steps: number; elapsedRealMs: number }>;
  dispose(): Promise<FrameDiagnostics>;
  shutdown(): Promise<void>;
  diagnostics(): FrameDiagnostics;
  audit(): {
    acquired: number;
    released: number;
    started: number;
    finished: number;
    interrupted: number;
    times: number[];
  };
  time(): { date: number; performance: number; steps: number };
  effectTime(): { date: number; monotonicMs: number };
  startBusy(): void;
  stopBusy(): void;
  canvasInfo(): { title: string; sections: number; variants: number };
}
declare global {
  interface Window {
    __s1Frame?: FrameApi;
    __s1FrameError?: string;
  }
}
