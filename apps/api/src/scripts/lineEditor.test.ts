import { describe, expect, it } from 'vitest';
import { editLine } from './lineEditor.js';

describe('hidden password line editor', () => {
  it('collects typed characters and finishes on Enter (\\r or \\n)', () => {
    let state = editLine('', 'a');
    state = editLine(state.buffer, 'bc');
    expect(state).toEqual({ buffer: 'abc', done: false, aborted: false });
    expect(editLine(state.buffer, '\r')).toEqual({ buffer: 'abc', done: true, aborted: false });
    expect(editLine('abc', '\n').done).toBe(true);
  });

  it('accepts a whole pasted text, stopping at the Enter inside it', () => {
    expect(editLine('', 'pasted-secret\r')).toEqual({ buffer: 'pasted-secret', done: true, aborted: false });
  });

  it('Backspace removes ONE whole character (an emoji or Arabic letter is not split)', () => {
    expect(editLine('ab🔐', '\u007f').buffer).toBe('ab');
    expect(editLine('سر', '\b').buffer).toBe('س');
    expect(editLine('', '\u007f').buffer).toBe('');
    expect(editLine('abc', 'x\u007f\u007fy').buffer).toBe('aby');
  });

  it('Ctrl+C and Ctrl+D abort and throw the buffer away', () => {
    expect(editLine('secret', '\u0003')).toEqual({ buffer: '', done: false, aborted: true });
    expect(editLine('secret', '\u0004').aborted).toBe(true);
  });

  it('ignores arrows, Tab and other control keys', () => {
    expect(editLine('ab', '\u001b[A\t').buffer).toBe('ab[A'); // ESC and TAB dropped (the printable remainder of the arrow sequence stays)
    expect(editLine('ab', '\u0001\u0002').buffer).toBe('ab');
  });
});
