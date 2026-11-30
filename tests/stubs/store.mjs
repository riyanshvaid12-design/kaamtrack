// In-memory store stand-in for tests.
export const testStore = { state: null };
export function useStore() {
  return {
    getLatest: () => testStore.state,
    appendEvent: (e) => {
      const ev = { id: `e${testStore.state.ledger.length + 1}`, ts: Date.now(), ...e };
      testStore.state = { ...testStore.state, ledger: [...testStore.state.ledger, ev] };
      return ev;
    },
  };
}
