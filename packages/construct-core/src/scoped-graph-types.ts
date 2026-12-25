import type { AuthoringDiagnostic, AuthoringRole } from './authoring';
export type Kind = 'code' | 'css' | 'asset' | 'json';
export type GraphEdge = {
  module: string;
  target: string | null;
  original: string | null;
  query: string;
  kind: 'import' | 'url' | 'css-import' | 'css-url';
  names?: PackageEdge['names'];
  start?: number;
  end?: number;
};
// An import of an installed package, by a worktree-relative module.
export interface PackageEdge {
  names: string[] | 'full';
  importer: string;
  module: string;
}
export interface GraphNode {
  path: string;
  logicalPath: string;
  role: AuthoringRole;
  kind: Kind;
  sha256: string;
  bytes: Uint8Array;
  text?: string;
  edges: GraphEdge[];
}
export interface ScopedGraph {
  graphId: string;
  scope: string;
  revision: number;
  digest: string;
  storyPath: string;
  previewPath: string;
  nodes: Map<string, GraphNode>;
  mappings: { from: string; to: string }[];
  diagnostics: AuthoringDiagnostic[];
  complete: boolean;
}
