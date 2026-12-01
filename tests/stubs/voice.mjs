// Speech layer stand-in: no microphone; whatever the app speaks is recorded.
export const spoken = [];
export const LOCALES = { hi: 'hi-IN', en: 'en-IN' };
export const recognitionSupported = false;
export const micSupported = false;
export const ensureMicPermission = async () => ({ ok: false, code: 'unsupported' });
export const listen = async () => null;
export const speak = async (text) => {
  spoken.push(text);
};
export const stopAll = () => {};
export const finishListening = () => {};
export const setVoiceAuth = () => {};
