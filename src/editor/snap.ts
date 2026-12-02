// Snap-to-grid preference, shared by image resizing in notes and by canvases. Kept per browser.
const SNAP_KEY = 'velora:snap';
const GRID_KEY = 'velora:grid';

export const GRID_SIZES = [10, 20, 40, 80];

export const snapOn = () => localStorage.getItem(SNAP_KEY) !== 'off';
export const setSnap = (on: boolean) => localStorage.setItem(SNAP_KEY, on ? 'on' : 'off');

export const gridSize = () => {
  const n = Number(localStorage.getItem(GRID_KEY));
  return GRID_SIZES.includes(n) ? n : 20;
};
export const setGridSize = (n: number) => localStorage.setItem(GRID_KEY, String(n));

/** Round to the grid when snapping is on. */
export const snap = (n: number) => (snapOn() ? Math.round(n / gridSize()) * gridSize() : Math.round(n));
