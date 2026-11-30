// Last line of defence: if any screen throws while rendering, show a friendly
// bilingual "something went wrong" card with a reload button instead of a blank page.
// Nothing is lost: confirmed entries are already in the device outbox / on the server.
import { Component } from 'react';

export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[KaamTrack] screen crashed:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid min-h-dvh place-items-center bg-slate-50 p-6">
        <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-6 text-center shadow-xs">
          <div className="mx-auto mb-3 grid size-10 place-items-center rounded-md bg-neel-900 font-bold text-kesar-300">K</div>
          <h1 className="text-lg font-semibold text-slate-900">कुछ गड़बड़ हो गई</h1>
          <p className="mt-1 text-sm text-slate-500">Something went wrong on this screen.</p>
          <p className="mt-3 text-[13px] text-slate-500">
            आपकी दर्ज की गई एंट्री सुरक्षित हैं। Your saved entries are safe.
          </p>
          <div className="mt-5 grid gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-md border border-neel-700 bg-neel-700 px-4 py-2.5 font-semibold text-white hover:bg-neel-800"
            >
              दोबारा खोलें · Reload
            </button>
            <a href="/" className="rounded-md border border-slate-200 px-4 py-2.5 font-semibold text-slate-700 hover:bg-slate-50">
              होम · Home
            </a>
          </div>
        </div>
      </div>
    );
  }
}
