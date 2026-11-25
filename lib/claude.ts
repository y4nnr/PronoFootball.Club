import Anthropic from '@anthropic-ai/sdk';

/**
 * Shared Claude client for the server-side AI features (news summaries, team-name matching).
 * Reads ANTHROPIC_API_KEY from the environment. CLAUDE_MODEL can override the model.
 */
export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';

let client: Anthropic | null = null;

export function hasClaudeApiKey(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

function getClient(): Anthropic {
  if (!client) client = new Anthropic();
  return client;
}

/**
 * One-shot text generation. Returns the response text (text blocks joined), or throws on an API
 * error, a refusal, or an empty answer, so callers can fall back to their template.
 *
 * Length is controlled by the prompt: max_tokens also covers the model's thinking, so it stays
 * generous to avoid cutting an answer short.
 */
export async function generateText(params: {
  prompt: string;
  system?: string;
  effort?: 'low' | 'medium' | 'high';
}): Promise<string> {
  const response = await getClient().beta.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 16000,
    output_config: { effort: params.effort ?? 'medium' },
    // Server-side fallback: if the model declines, the API retries on a fallback model in the same call
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    ...(params.system ? { system: params.system } : {}),
    messages: [{ role: 'user', content: params.prompt }],
  });

  if (response.stop_reason === 'refusal') {
    throw new Error(`Claude declined the request (${response.stop_details?.category ?? 'no category'})`);
  }

  const text = response.content
    .map(block => (block.type === 'text' ? block.text : ''))
    .join('')
    .trim();
  if (!text) {
    throw new Error(`Empty response from Claude (stop_reason: ${response.stop_reason})`);
  }
  return text;
}
