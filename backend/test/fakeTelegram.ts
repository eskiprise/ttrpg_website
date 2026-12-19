export const TEST_BOT_TOKEN = "123456:TEST_BOT_TOKEN";
export const CLUB_CHAT_ID = -1001234567890;

export interface TelegramCall {
  method: string;
  payload: Record<string, unknown>;
}

/**
 * Stands in for api.telegram.org: answers getChatMember / sendPoll / sendMessage the way
 * the real Bot API does, and records what the backend asked for.
 */
export class FakeTelegram {
  /** Chat members by user id → their status in the club chat. */
  members = new Map<number, string>();
  calls: TelegramCall[] = [];
  /** Set to make every call answer "chat not found" — a configuration fault, not a "no". */
  chatMissing = false;
  private failures = new Map<string, string>();
  /** Methods that keep failing, with what Telegram says each time — an outage, rather than one bad call. */
  private outages = new Map<string, string>();
  /** Chats the bot may not write to, with Telegram's reason: the person never pressed Start, or blocked the bot. */
  private refusedChats = new Map<number, string>();
  private pollCounter = 0;

  reset(): void {
    this.members.clear();
    this.calls = [];
    this.chatMissing = false;
    this.failures.clear();
    this.outages.clear();
    this.refusedChats.clear();
    this.pollCounter = 0;
  }

  addMember(userId: number, status = "member"): void {
    this.members.set(userId, status);
  }

  /** The next call to `method` is refused with this Telegram error description. */
  failNext(method: string, description: string): void {
    this.failures.set(method, description);
  }

  /** Every call to `method` is refused from now on. */
  failAlways(method: string, description = "Internal Server Error"): void {
    this.outages.set(method, description);
  }

  /** Messages to this chat are refused with 403, as Telegram does to a person who never opened the bot. */
  refuseChat(chatId: number, description = "Forbidden: bot can't initiate conversation with a user"): void {
    this.refusedChats.set(chatId, description);
  }

  /** The texts of the private messages sent to one person, in order. */
  messagesTo(chatId: number): string[] {
    return this.calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === chatId).map((c) => String(c.payload.text));
  }

  callsTo(method: string): TelegramCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  async handle(url: string, init?: RequestInit): Promise<Response> {
    const match = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url);
    if (!match) throw new Error(`FakeTelegram: unexpected request to ${url}`);
    if (match[1] !== TEST_BOT_TOKEN) return reply(401, { ok: false, description: "Unauthorized" });

    const method = match[2];
    const payload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    this.calls.push({ method, payload });

    const outage = this.outages.get(method);
    if (outage) return reply(500, { ok: false, description: outage });
    const refusal = method === "sendMessage" ? this.refusedChats.get(Number(payload.chat_id)) : undefined;
    if (refusal) return reply(403, { ok: false, description: refusal });

    const failure = this.failures.get(method);
    if (failure) {
      this.failures.delete(method);
      return reply(400, { ok: false, description: failure });
    }
    if (this.chatMissing) return reply(400, { ok: false, description: "Bad Request: chat not found" });

    switch (method) {
      case "getChatMember": {
        const status = this.members.get(Number(payload.user_id));
        if (!status) return reply(400, { ok: false, description: "Bad Request: user not found" });
        return reply(200, { ok: true, result: { status, user: { id: payload.user_id } } });
      }
      case "sendPoll":
        this.pollCounter += 1;
        return reply(200, {
          ok: true,
          result: { poll: { id: `tg-poll-${this.pollCounter}`, question: payload.question } },
        });
      case "sendMessage":
        return reply(200, { ok: true, result: { message_id: this.calls.length } });
      default:
        return reply(404, { ok: false, description: `Not Found: ${method}` });
    }
  }
}

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
