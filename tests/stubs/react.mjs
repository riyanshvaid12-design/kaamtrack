// Minimal React stand-in: enough for a hook that is called once per test.
let slots = [];
let cursor = 0;
export const __reset = () => ((slots = []), (cursor = 0));
export function useState(init) {
  const i = cursor++;
  if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
  return [slots[i], (v) => (slots[i] = typeof v === 'function' ? v(slots[i]) : v)];
}
export const useRef = (v) => ({ current: v });
export const useCallback = (fn) => fn;
export const useMemo = (fn) => fn();
export const useEffect = () => {};
export const useSyncExternalStore = (_s, get) => get();
export default { useState, useRef, useCallback, useMemo, useEffect, useSyncExternalStore };
