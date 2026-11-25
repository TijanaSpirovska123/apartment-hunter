import { Body, Controller, Get, HttpCode, Module, Post } from '@nestjs/common';
import { MAX_OWN_MESSAGE_CHARS } from '@apartment-hunter/shared';
import { z } from 'zod';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator.js';
import { ProfileModule } from '../profile/profile.module.js';
import { ASSIST_LANGUAGES, type AssistLanguage } from './message-assist.prompt.js';
import { createClaudeWriter, MESSAGE_WRITER, MessageAssistService } from './message-assist.service.js';

const assistSchema = z.object({
  mode: z.enum(['correct', 'write']),
  text: z.string().trim().min(1).max(MAX_OWN_MESSAGE_CHARS),
  language: z.enum(Object.keys(ASSIST_LANGUAGES) as [AssistLanguage, ...AssistLanguage[]]),
});

/** F4.7: AI help for the owner's own message. Optional: without `ANTHROPIC_API_KEY` it reports unavailable. */
@Controller('message-assist')
export class MessageAssistController {
  constructor(private readonly assist: MessageAssistService) {}

  @Get()
  status(): { available: boolean } {
    return { available: this.assist.available };
  }

  @Post()
  @HttpCode(200)
  async write(
    @CurrentUser() user: AuthUser,
    @Body({ schema: assistSchema }) body: z.infer<typeof assistSchema>,
  ): Promise<{ text: string }> {
    return { text: await this.assist.assist(user.id, body.mode, body.text, body.language) };
  }
}

@Module({
  imports: [ProfileModule],
  controllers: [MessageAssistController],
  providers: [MessageAssistService, { provide: MESSAGE_WRITER, useFactory: () => createClaudeWriter() }],
})
export class MessageAssistModule {}
