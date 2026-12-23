// Only narrow screens have this control; a wide one shows nothing at all.
export function ToolbarView({ onOpen }: { onOpen?: () => void }) {
  return (
    <>
      <style>{'@media (min-width: 700px) { .compact-only { display: none } }'}</style>
      <button type="button" className="compact-only" onClick={onOpen}>
        Menu
      </button>
    </>
  );
}
