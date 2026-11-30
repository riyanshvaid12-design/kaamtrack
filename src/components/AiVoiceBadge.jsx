// Small "AI voice" chip: shown while Groq Whisper (on the server) writes down what is said.
export default function AiVoiceBadge({ className = '' }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800 ring-1 ring-emerald-200 ${className}`}
      title="AI voice: Whisper writes down what you say"
    >
      <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />
      AI voice
    </span>
  );
}
