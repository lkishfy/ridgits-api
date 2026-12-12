import { RIDGITS_SUPPORT_EMAIL } from '@/lib/customer-facing-errors'

export type ActivityPerson = { name: string; imageUrl: string | null }

export type ActivityEmailInput = {
  firstName: string | null
  /** People who poked the member since the last email, newest first. */
  pokes: ActivityPerson[]
  /** People who tried to take the member's quiz when the member had none. */
  quizAttempts: ActivityPerson[]
  /** Where "Go to Ridgits" leads: the app if installed, otherwise the download page. */
  openUrl: string
  unsubscribeUrl: string
  /** Optional postal address line for the footer. */
  postalAddress?: string | null
}

export type RenderedEmail = { subject: string; html: string; text: string }

const INK = '#0A0A0A'
const PAGE = '#F1F0ED'
const STONE = '#E6E4E0'
const DIM = '#6B6B6B'
const FONT = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif"

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** "Heidi", "Heidi and Sam", "Heidi, Sam and 2 others". */
export function nameList(people: ActivityPerson[]): string {
  const names = people.map((person) => person.name.trim() || 'Someone')
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]!
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  const others = names.length - 2
  return `${names[0]}, ${names[1]} and ${plural(others, 'other', 'others')}`
}

function isSafeImageUrl(url: string | null): url is string {
  return typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url)
}

function thumbnails(people: ActivityPerson[]): string {
  const shown = people.filter((person) => isSafeImageUrl(person.imageUrl)).slice(0, 7)
  if (shown.length === 0) return ''
  const cells = shown
    .map(
      (person) =>
        `<td style="padding:0 6px 0 0;"><img src="${escapeHtml(person.imageUrl!)}" width="56" height="56" alt="${escapeHtml(person.name)}" style="display:block;width:56px;height:56px;border-radius:10px;object-fit:cover;background:${STONE};"></td>`,
    )
    .join('')
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px 0;"><tr>${cells}</tr></table>`
}

function rule(): string {
  return `<tr><td style="padding:0 28px;"><div style="height:1px;background:${STONE};line-height:1px;font-size:1px;">&nbsp;</div></td></tr>`
}

export function renderActivityEmail(input: ActivityEmailInput): RenderedEmail {
  const pokeCount = input.pokes.length
  const quizCount = input.quizAttempts.length

  const counts: string[] = []
  if (pokeCount > 0) counts.push(plural(pokeCount, 'poke', 'pokes'))
  if (quizCount > 0) counts.push(plural(quizCount, 'quiz attempt', 'quiz attempts'))
  const countsLine = counts.join('  ·  ')

  const subject =
    pokeCount > 0 && quizCount > 0
      ? 'You have notifications pending on Ridgits'
      : pokeCount > 0
        ? pokeCount === 1
          ? `${input.pokes[0]!.name.trim() || 'Someone'} poked you on Ridgits`
          : `You have ${pokeCount} pokes on Ridgits`
        : quizCount === 1
          ? `${input.quizAttempts[0]!.name.trim() || 'Someone'} tried to take your Ridgits quiz`
          : `${quizCount} people tried to take your Ridgits quiz`

  const greeting = input.firstName?.trim() ? `${escapeHtml(input.firstName.trim())}, here` : 'Here'
  const pokeSentence =
    pokeCount > 0 ? `${nameList(input.pokes)} poked you. Open Ridgits to see who and poke back.` : ''
  const quizSentence =
    quizCount > 0
      ? `${nameList(input.quizAttempts)} tried to take your quiz, but you haven't made one yet. Make a Ridgit so people who pass it can unlock your socials.`
      : ''

  const sections: string[] = []
  if (pokeCount > 0) {
    sections.push(
      `<tr><td style="padding:20px 28px;">${thumbnails(input.pokes)}<p style="margin:0;font:16px/24px ${FONT};color:${INK};">${escapeHtml(pokeSentence)}</p></td></tr>`,
    )
  }
  if (quizCount > 0) {
    if (sections.length > 0) sections.push(rule())
    sections.push(
      `<tr><td style="padding:20px 28px;">${thumbnails(input.quizAttempts)}<p style="margin:0;font:16px/24px ${FONT};color:${INK};">${escapeHtml(quizSentence)}</p></td></tr>`,
    )
  }

  const open = escapeHtml(input.openUrl)
  const unsubscribe = escapeHtml(input.unsubscribeUrl)
  const postal = input.postalAddress?.trim()
    ? `<br>${escapeHtml(input.postalAddress.trim())}`
    : ''

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${PAGE};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(countsLine)} waiting for you on Ridgits.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${PAGE};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#FFFFFF;border-radius:14px;overflow:hidden;">
<tr><td style="background:${INK};padding:16px 28px;font:600 20px/24px ${FONT};color:#FFFFFF;letter-spacing:0;">ridgits</td></tr>
<tr><td style="padding:24px 28px 18px 28px;font:16px/24px ${FONT};color:${INK};">${greeting}'s some activity you may have missed on Ridgits.</td></tr>
${rule()}
<tr><td style="padding:16px 28px;font:500 16px/24px ${FONT};color:${INK};">${escapeHtml(countsLine)}</td></tr>
${rule()}
${sections.join('\n')}
${rule()}
<tr><td style="padding:22px 28px 26px 28px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="padding:0 10px 0 0;"><a href="${open}" style="display:inline-block;background:${INK};color:#FFFFFF;text-decoration:none;font:500 16px/20px ${FONT};padding:14px 24px;border-radius:999px;">Go to Ridgits</a></td>
<td><a href="${open}" style="display:inline-block;background:#FFFFFF;color:${INK};text-decoration:none;font:500 16px/20px ${FONT};padding:13px 22px;border-radius:999px;border:1px solid ${INK};">See all notifications</a></td>
</tr></table>
</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:18px 28px 0 28px;font:13px/20px ${FONT};color:${DIM};">
Sign in with the account this email was sent to.<br>
Questions? Write to <a href="mailto:${RIDGITS_SUPPORT_EMAIL}" style="color:${DIM};text-decoration:underline;">${RIDGITS_SUPPORT_EMAIL}</a>.<br>
<a href="${unsubscribe}" style="color:${DIM};text-decoration:underline;">Unsubscribe</a> from these emails.${postal}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`

  const text = [
    `${input.firstName?.trim() ? `${input.firstName.trim()}, here` : 'Here'}'s some activity you may have missed on Ridgits.`,
    '',
    countsLine,
    '',
    pokeSentence,
    quizSentence,
    '',
    `Go to Ridgits: ${input.openUrl}`,
    'Sign in with the account this email was sent to.',
    '',
    `Questions? Write to ${RIDGITS_SUPPORT_EMAIL}.`,
    `Unsubscribe: ${input.unsubscribeUrl}`,
    input.postalAddress?.trim() ?? '',
  ]
    .filter((line, index, lines) => line !== '' || (index > 0 && lines[index - 1] !== ''))
    .join('\n')
    .trim()

  return { subject, html, text }
}
