import type { Incoming } from "./commands";

export type WAMessageLike = {
  key: { remoteJid?: string | null; participant?: string | null; fromMe?: boolean | null };
  pushName?: string | null;
  message?: (WAContent & { ephemeralMessage?: { message?: WAContent | null } | null }) | null;
};

type WAContent = { conversation?: string | null; extendedTextMessage?: { text?: string | null } | null };

// Função pura (sem importar o Baileys) para poder testar sem conexão.
export const parseIncoming = (m: WAMessageLike): Incoming | null => {
  const jid = m.key.remoteJid;
  // fromMe: o bot não responde a si mesmo; status@broadcast são os stories.
  if (!jid || m.key.fromMe || jid === "status@broadcast") return null;

  // Em grupos com mensagens temporárias o texto vem embrulhado em ephemeralMessage.
  const content = m.message?.ephemeralMessage?.message ?? m.message;
  const text = content?.conversation ?? content?.extendedTextMessage?.text;
  if (!text) return null;

  const isGroup = jid.endsWith("@g.us");
  // Em grupo, o autor é o participant (número ou "@lid", desde que estável por pessoa).
  const userId = isGroup ? m.key.participant : jid;
  if (!userId) return null;

  return { chatId: jid, userId, name: m.pushName?.trim() || "Participante", isGroup, text };
};
