import { useEffect, useRef, useState, type RefObject } from 'react';
import { GRID_SIZES, gridSize, setGridSize, setSnap, snapOn } from '../editor/snap';

/** Close a <details> popup when the user clicks anywhere outside it, or presses Escape. */
export function useCloseOnOutside(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const close = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e.type === 'keydown' ? (e as KeyboardEvent).key === 'Escape' : !el.contains(e.target as Node)) {
        el.open = false;
      }
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', close);
    };
  }, [ref]);
}

/** The Snap button: opens a small menu to turn snapping on or off and pick the grid size. */
export function SnapMenu({ onChange }: { onChange?: () => void }) {
  const [, bump] = useState(0);
  const details = useRef<HTMLDetailsElement>(null);
  useCloseOnOutside(details);
  const changed = () => {
    bump((n) => n + 1);
    onChange?.();
  };
  const on = snapOn();
  return (
    <details ref={details} className="menu snap-menu">
      <summary className={on ? 'on' : ''} title="Snap to grid">
        Snap{on ? ` ${gridSize()}` : ''}
      </summary>
      <div className="menu-pop snap-pop">
        <label className="check-row">
          <input
            type="checkbox"
            checked={on}
            onChange={(e) => {
              setSnap(e.target.checked);
              changed();
            }}
          />
          Snap to grid
        </label>
        <label className="check-row">
          Grid size
          <select
            value={gridSize()}
            onChange={(e) => {
              setGridSize(Number(e.target.value));
              changed();
            }}
          >
            {GRID_SIZES.map((n) => (
              <option key={n} value={n}>
                {n} px
              </option>
            ))}
          </select>
        </label>
      </div>
    </details>
  );
}
