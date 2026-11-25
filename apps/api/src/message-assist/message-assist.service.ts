import Anthropic from '@anthropic-ai/sdk';
import { HttpException, HttpStatus, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ProfileService } from '../profile/profile.service.js';
import { ASSIST_SYSTEM, assistPrompt, type AssistLanguage, type AssistMode } from './message-assist.prompt.js';

/** The plan uses Sonnet for application messages (F4.1); scoring uses Haiku. */
export const ASSIST_MODEL = 'claude-sonnet-5-5';
/** The helper is pressed by hand; this only stops a runaway client from running up the bill. */
export const ASSIST_PER_HOUR = 30;

/** Sends one prompt to Claude and returns the text. Null when no `ANTHROPIC_API_KEY` is set. */
export type MessageWriter = (system: string, prompt: string) => Promise<string>;
export const MESSAGE_WRITER = Symbol('MESSAGE_WRITER');

export function createClaudeWriter(apiKey = process.env.ANTHROPIC_API_KEY): MessageWriter | null {
  if (!apiKey) return null;
  const client = new Anthropic({ apiKey, timeout: 90_000 });
  return async (system, prompt) => {
    const response = await client.beta.messages.create({
      model: ASSIST_MODEL,
      max_tokens: 16000,
      output_config: { effort: 'low' },
      // On a policy decline, the API retries on a suitable model inside the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: [{ role: 'user', content: prompt }],
    });
    if (response.stop_reason === 'refusal') throw new Error('Claude declined this text');
    const text = response.content
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('')
      .trim();
    if (!text) throw new Error(`no text in the response (stop reason ${response.stop_reason})`);
    return text;
  };
}

@Injectable()
export class MessageAssistService {
  private readonly recent = new Map<string, number[]>();

  constructor(
    @Inject(MESSAGE_WRITER) private readonly writer: MessageWriter | null,
    private readonly profiles: ProfileService,
  ) {}

  get available(): boolean {
    return this.writer !== null;
  }

  async assist(userId: string, mode: AssistMode, text: string, language: AssistLanguage): Promise<string> {
    if (!this.writer) {
      throw new ServiceUnavailableException('AI help needs ANTHROPIC_API_KEY in .env (then restart the app).');
    }
    this.countRequest(userId);
    const profile = await this.profiles.get(userId);
    try {
      return await this.writer(ASSIST_SYSTEM, assistPrompt(mode, text, language, profile));
    } catch (error) {
      console.error(`[message-assist] failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException('Claude could not write the text just now. Try again in a minute.');
    }
  }

  private countRequest(userId: string): void {
    const hourAgo = Date.now() - 3_600_000;
    const times = (this.recent.get(userId) ?? []).filter((t) => t > hourAgo);
    if (times.length >= ASSIST_PER_HOUR) {
      throw new HttpException(`At most ${ASSIST_PER_HOUR} AI requests per hour. Try again later.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    times.push(Date.now());
    this.recent.set(userId, times);
  }
}
