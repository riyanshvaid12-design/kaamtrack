// Test-only module hooks: run the React voice-dialog hook in plain Node by swapping
// React, the store and the browser speech layer for tiny stand-ins.
const STUB = (name) => new URL(`./${name}`, import.meta.url).href;
export async function resolve(specifier, context, next) {
  if (specifier === 'react') return { url: STUB('react.mjs'), shortCircuit: true };
  if (/(^|\/)store\.jsx$/.test(specifier)) return { url: STUB('store.mjs'), shortCircuit: true };
  if (/(^|\/)voice\.js$/.test(specifier) && context.parentURL?.includes('/src/lib/')) return { url: STUB('voice.mjs'), shortCircuit: true };
  return next(specifier, context);
}
