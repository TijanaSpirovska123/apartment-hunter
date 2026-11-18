/**
 * Messages to the owner about the app itself (a portal blocked us, …), as opposed to flat notifications.
 * F2.4 only logs them; the Telegram bot (F3.3) will send them to the owner's chat.
 */
export interface OwnerNotifier {
  alert(message: string): Promise<void>;
}

export class LogOwnerNotifier implements OwnerNotifier {
  constructor(private readonly log: (line: string) => void = console.warn) {}

  async alert(message: string): Promise<void> {
    this.log(`[ALERT] ${message}`);
  }
}
