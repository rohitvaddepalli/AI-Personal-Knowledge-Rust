export const DEFAULT_LLM_MODEL = 'qwen3.5:2b';
export const DEFAULT_EMBEDDING_MODEL = 'qwen3-embedding:0.6b';
export const LEGACY_DEFAULT_LLM_MODELS = new Set(['qwen2.5:0.5b']);

export function getActiveModel(): string {
  const stored = localStorage.getItem('activeModel');
  if (!stored || LEGACY_DEFAULT_LLM_MODELS.has(stored)) {
    return DEFAULT_LLM_MODEL;
  }
  return stored;
}
