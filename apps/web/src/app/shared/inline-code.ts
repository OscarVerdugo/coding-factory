import { Pipe, type PipeTransform } from '@angular/core';

export interface InlinePart {
  text: string;
  code: boolean;
}

/**
 * Splits a text into plain and inline code parts. Backticks pair left to right; an unpaired
 * one and an empty pair stay literal. The text is not escaped: render it with interpolation.
 */
export function inlineCode(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  let plainStart = 0;
  let open = text.indexOf('`');
  while (open !== -1) {
    const close = text.indexOf('`', open + 1);
    if (close === -1) break;
    if (close > open + 1) {
      if (open > plainStart) parts.push({ text: text.slice(plainStart, open), code: false });
      parts.push({ text: text.slice(open + 1, close), code: true });
      plainStart = close + 1;
    }
    open = text.indexOf('`', close + 1);
  }
  if (plainStart < text.length) parts.push({ text: text.slice(plainStart), code: false });
  return parts;
}

/** Pure, so the split only runs again when the text changes. */
@Pipe({ name: 'inlineCode' })
export class InlineCodePipe implements PipeTransform {
  transform(text: string): InlinePart[] {
    return inlineCode(text);
  }
}
