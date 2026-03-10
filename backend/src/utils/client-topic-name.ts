/**
 * Форматирует название темы клиента: "Имя (@ник)" или "Имя" / "@ник" / "Клиент id".
 */
export function formatClientTopicName(
  name: string | null,
  username: string | null,
  telegramId: number
): string {
  const nameTrim = (name || '').trim();
  const usernameTrim = (username || '').trim();
  const nick = usernameTrim ? `@${usernameTrim}` : null;

  if (nameTrim && nick) {
    return `${nameTrim} (${nick})`.slice(0, 128);
  }
  if (nameTrim) {
    return nameTrim.slice(0, 128);
  }
  if (nick) {
    return nick.slice(0, 128);
  }
  return `Клиент ${telegramId}`.slice(0, 128);
}
