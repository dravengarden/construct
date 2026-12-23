import { createContext, useCallback, useContext } from 'react';

// Only a Construct Frame provides surfaces. In production the context stays
// null and useScrollSurface is an inert ref callback.
export interface ScrollSurfaces {
  register(surface: string, element: HTMLElement): () => void;
}
export const ScrollSurfaceContext = createContext<ScrollSurfaces | null>(null);
export function useScrollSurface(name: string) {
  const surfaces = useContext(ScrollSurfaceContext);
  return useCallback(
    (element: HTMLElement | null) => {
      if (!surfaces || !element) return;
      return surfaces.register(name, element);
    },
    [surfaces, name],
  );
}
