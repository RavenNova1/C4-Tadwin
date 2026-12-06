/**
 * Pure matcher for `;s` -> `ﷺ` shorthand auto-expansion.
 * Matches ONLY at line start or immediately after whitespace so normal text (e.g. `foo;s`, URLs, CSS) stays untouched.
 */
export const SALLALLAHU_SYMBOL = 'ﷺ';
export const SALLALLAHU_INPUT_REGEX = /(?:^|[\s\u00A0])(;s)$/;

export function expandSallallahuShorthand(text: string): { expanded: boolean; result: string } {
  const match = text.match(SALLALLAHU_INPUT_REGEX);
  if (!match) {
    return { expanded: false, result: text };
  }
  const token = match[1]; // ';s'
  const start = text.length - token.length;
  return {
    expanded: true,
    result: text.slice(0, start) + SALLALLAHU_SYMBOL,
  };
}
