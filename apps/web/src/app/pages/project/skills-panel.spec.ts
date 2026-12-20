import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { ProjectSkill, SkillCandidates, SkillContent } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { SkillsPanel } from './skills-panel';

const OWN: ProjectSkill = {
  name: 'release-notes',
  description: 'Write release notes',
  enabled: true,
  origin: 'app',
  repo: null,
  source: 'Your Claude Code skills',
};
const OF_REPO: ProjectSkill = {
  name: 'prices',
  description: 'How prices work',
  enabled: true,
  origin: 'repo',
  repo: { id: 11, name: 'shop' },
  source: '.claude/skills/prices in shop',
};
const FOUND: SkillCandidates = {
  stack: ['Angular'],
  catalog: null,
  candidates: [
    { id: 'user/ng', name: 'ng', description: 'Angular tips', source: 'S', matches: ['Angular'] },
    { id: 'user/pdf', name: 'pdf', description: 'Read PDF files', source: 'S', matches: [] },
  ],
};
const CONTENT: SkillContent = {
  name: 'pdf',
  description: 'Read PDF files',
  source: 'S',
  content: '---\nname: pdf\n---\nUse the script.',
  files: ['scripts/read.py'],
  warnings: ['It has 1 script files that the agent may ask to run.'],
  editable: false,
  hash: 'abc',
};

describe('SkillsPanel', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<SkillsPanel>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [SkillsPanel],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SkillsPanel);
    fixture.componentRef.setInput('projectId', 3);
  });
  afterEach(() => fixture.destroy());

  const el = () => fixture.nativeElement as HTMLElement;
  const until = (check: () => void) =>
    vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  const panel = (id: string) => el().querySelector(`section[aria-labelledby="${id}"]`)!;
  const names = (id: string) =>
    [...panel(id).querySelectorAll('.name')].map((n) => n.textContent?.trim());
  const labelled = (label: string) =>
    document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

  async function load(skills: ProjectSkill[]): Promise<void> {
    fixture.detectChanges();
    (await nextRequest(http, '/api/projects/3/skills')).flush(skills);
    (await nextRequest(http, '/api/projects/3/skills/candidates')).flush(FOUND);
    await until(() => expect(el().querySelector('.skeleton')).toBeNull());
  }

  function search(words: string): void {
    const box = el().querySelector<HTMLInputElement>('#skill-search')!;
    box.value = words;
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  it('switches a skill off, also one of the repo', async () => {
    await load([OWN, OF_REPO]);
    expect(names('skills-title')).toEqual(['release-notes', 'prices']);
    expect(labelled('Remove release-notes')).not.toBeNull();
    expect(labelled('Remove prices')).toBeNull();

    labelled('Use prices').click();
    const request = await nextRequest(http, '/api/projects/3/skills/prices');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ enabled: false, repoId: 11 });
    request.flush([OWN, { ...OF_REPO, enabled: false }]);
    await until(() => expect(labelled('Use prices').getAttribute('aria-checked')).toBe('false'));
    expect(panel('skills-title').textContent).toContain('1 on');
  });

  it('suggests what fits the project, and searches the rest', async () => {
    await load([]);
    expect(panel('skills-title').textContent).toContain('No skills yet');
    expect(names('add-skills-title')).toEqual(['ng']);
    expect(panel('add-skills-title').textContent).toContain('This project uses Angular.');
    search('files read');
    expect(names('add-skills-title')).toEqual(['pdf']);
    search('excel');
    expect(panel('add-skills-title').textContent).toContain('No skill matches.');
  });

  it('shows a skill before adding it, and adds what was shown', async () => {
    await load([]);
    search('pdf');
    labelled('Read and add pdf').click();
    (await nextRequest(http, (r) => r.url === '/api/skills/candidate')).flush(CONTENT);
    await until(() => expect(document.querySelector('app-skill-dialog')).not.toBeNull());
    const dialog = document.querySelector('app-skill-dialog')!;
    expect(dialog.textContent).toContain('Use the script.');
    expect(dialog.textContent).toContain('scripts/read.py');
    expect(dialog.textContent).toContain('It has 1 script files');
    http.expectNone('/api/projects/3/skills/add');

    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent?.includes('Add to project'))!
      .click();
    const add = await nextRequest(http, '/api/projects/3/skills/add');
    expect(add.request.body).toEqual({ id: 'user/pdf', hash: 'abc' });
    add.flush([{ ...OWN, name: 'pdf' }]);
    await until(() => expect(names('skills-title')).toEqual(['pdf']));
    (await nextRequest(http, '/api/projects/3/skills/candidates')).flush(FOUND);
  });

  it('downloads the public skills only on a click', async () => {
    await load([]);
    http.expectNone('/api/skills/catalog');
    [...el().querySelectorAll('button')]
      .find((b) => b.textContent?.includes("Get Anthropic's skills"))!
      .click();
    (await nextRequest(http, '/api/skills/catalog')).flush({});
    (await nextRequest(http, '/api/projects/3/skills/candidates')).flush({
      ...FOUND,
      catalog: { sha: 'abcdef0', fetchedAt: '2026-12-20T10:00:00.000Z' },
    });
    await until(() => expect(el().textContent).toContain("Update Anthropic's skills"));
  });
});
