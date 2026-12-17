export type Sent = {
  chatId?: number;
  text: string;
  entities?: unknown[];
  extra?: { entities?: unknown[]; reply_markup?: unknown };
};

export type MockApiOptions = {
  sent?: Sent[];
  edits?: string[];
};

/** Telegram API fake; records what the bot sends into the arrays passed in. */
export function mockApi({ sent = [], edits = [] }: MockApiOptions = {}) {
  return {
    sendMessage: async (chatId: number, text: string, extra?: Sent["extra"]) => {
      sent.push({ chatId, text, entities: extra?.entities, extra });
      return { message_id: 9 };
    },
    editMessageText: async (_chatId: number, _messageId: number, text: string) => {
      edits.push(text);
      return null;
    },
    deleteMessage: async () => undefined,
    answerCallback: async () => undefined,
    getUpdates: async () => [],
    getFilePath: async () => "",
    downloadFile: async () => Buffer.from(""),
  };
}
