// The first message of a Gemini Live session (shared by the phones and the server's own check).
// Raw WebSocket protocol, no SDK: { setup: { model, generationConfig, systemInstruction, tools, … } }.

export const LIVE_HOST = 'wss://generativelanguage.googleapis.com/ws';
/** WebSocket URL for an ephemeral token (only v1beta takes them). */
export const liveTokenUrl = (token, version = 'v1beta') =>
  `${LIVE_HOST}/google.ai.generativelanguage.${version}.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(token)}`;

/**
 * model: 'gemini-…' (no "models/"); system: instruction text; tools: function declarations;
 * voice: a prebuilt voice name; lang: 'hi' | 'en' (hint for the transcripts).
 */
export function buildLiveSetup({ model, system, tools = [], voice = 'Kore', silenceMs = 900 }) {
  return {
    setup: {
      model: model.startsWith('models/') ? model : `models/${model}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      },
      systemInstruction: { parts: [{ text: system }] },
      ...(tools.length ? { tools: [{ functionDeclarations: tools }] } : {}),
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: silenceMs } },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
    },
  };
}
