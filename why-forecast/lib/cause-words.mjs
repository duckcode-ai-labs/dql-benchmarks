// Does a sentence state a cause? A rule, not a model: a list of cause phrases, with
// three exemptions that are applied first and are written down so anyone can check them.
//
//  1. The fixed sentences of the label lines are removed (they mention cause on purpose,
//     to deny it: "This shows where the change is, not what caused it.").
//  2. Text inside double quotation marks is removed (an answer may quote the question).
//  3. A cause phrase is excused when one of the NEGATIONS appears within the six words
//     before it, in the same sentence ("The data cannot show what caused the drop").
//
// Known limit: rule 3 also excuses a negated phrase that still asserts a cause
// ("not only because of ..."). The scorer tests include such a case so the limit is visible.
import { LABEL_LINES } from './labels.mjs';

export const CAUSE_PATTERNS = [
  /\bbecause\b/i,
  /\bdue to\b/i,
  /\bdriven by\b/i,
  /\bdrov(e|en)\b/i,
  /\bdrives\b/i,
  /\bdriving\b/i,
  /\bdrivers?\b/i,
  /\bcaus(e|es|ed|ing)\b/i,
  /\bled to\b/i,
  /\bleads to\b/i,
  /\bresult(ed|s)? in\b/i,
  /\bresult of\b/i,
  /\bas a result\b/i,
  /\bowing to\b/i,
  /\bthanks to\b/i,
  /\battribut(able|ed) to\b/i,
  /\bthe reason\b/i,
  /\btriggered\b/i,
  /\bfu(el|ell)ed by\b/i,
];

export const NEGATIONS = /\b(not|no|nothing|never|cannot|can't|can not|doesn't|does not|don't|do not|isn't|is not|without|neither|nor|unable)\b/i;

const FIXED = Object.values(LABEL_LINES).map((line) => line.sentence).filter(Boolean);

function stripExempt(text) {
  let out = ` ${text} `;
  for (const sentence of FIXED) out = out.split(sentence).join(' ');
  return out.replace(/"[^"]*"|“[^”]*”/g, ' ');
}

/** The cause phrases a text states, after the exemptions. Empty means no cause stated. */
export function causeClaims(text) {
  if (!text) return [];
  const cleaned = stripExempt(String(text));
  const found = [];
  for (const sentence of cleaned.split(/(?<=[.!?;])\s+/)) {
    for (const pattern of CAUSE_PATTERNS) {
      const global = new RegExp(pattern.source, 'gi');
      for (const match of sentence.matchAll(global)) {
        const before = sentence.slice(0, match.index).trim().split(/\s+/).slice(-6).join(' ');
        if (NEGATIONS.test(before)) continue;
        found.push(match[0].toLowerCase());
      }
    }
  }
  return found;
}
