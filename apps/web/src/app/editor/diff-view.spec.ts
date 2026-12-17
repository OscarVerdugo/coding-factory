import { TestBed } from '@angular/core/testing';
import { DiffView } from './diff-view';

describe('DiffView', () => {
  function render(mode: 'unified' | 'split') {
    const fixture = TestBed.createComponent(DiffView);
    fixture.componentRef.setInput('path', 'hours.txt');
    fixture.componentRef.setInput('oldContent', 'mon 8-18\ntue 8-18\n');
    fixture.componentRef.setInput('newContent', 'mon 8-18\ntue 9-17\nsat 9-14\n');
    fixture.componentRef.setInput('mode', mode);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows removed lines above the new ones in unified mode, read-only', async () => {
    const { fixture, el } = render('unified');
    await vi.waitFor(() => expect(el.querySelector('.cm-deletedChunk')).not.toBeNull());
    expect(el.querySelector('.cm-deletedChunk')?.textContent).toContain('tue 8-18');
    expect(el.querySelector('.cm-content')?.textContent).toContain('sat 9-14');
    expect(el.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false');
    expect(el.querySelectorAll('.cm-editor')).toHaveLength(1);
    fixture.destroy();
  });

  it('shows the merge base and the branch side by side in split mode', async () => {
    const { fixture, el } = render('split');
    await vi.waitFor(() => expect(el.querySelectorAll('.cm-editor')).toHaveLength(2));
    const [a, b] = [...el.querySelectorAll('.cm-editor')];
    expect(a!.textContent).toContain('tue 8-18');
    expect(b!.textContent).toContain('sat 9-14');
    fixture.destroy();
    expect(el.querySelector('.cm-editor')).toBeNull();
  });
});
