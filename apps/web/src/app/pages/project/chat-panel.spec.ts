import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ChatDetail, ChatTurn, Repo, WsTopicMessage } from '@factory/shared';
import { nextRequest } from '../../../testing/http';
import { LiveService } from '../../core/live.service';
import { ChatPanel, withoutUpdates } from './chat-panel';

const AT = '2026-12-20T10:00:00.000Z';
const REPO: Repo = {
  id: 11,
  projectId: 3,
  name: 'shop',
  path: 'C:\\projects\\shop',
  baseBranch: 'main',
  setupCommand: null,
  createdAt: AT,
};
const TURN: ChatTurn = {
  id: 1,
  chatId: 7,
  prompt: 'What next?',
  answer: 'Start with the **hours**.',
  steps: [{ tool: 'Read', summary: 'README.md' }],
  proposals: [
    {
      title: 'Show hours',
      notes: 'On the home page.',
      risk: 'high',
      linkedRepoIds: [],
      update: null,
    },
  ],
  status: 'done',
  endMessage: null,
  model: 'opus',
  costUsdEstimate: 0.12,
  newTokens: 9_300,
  startedAt: AT,
  endedAt: AT,
};
const CHAT: ChatDetail = {
  id: 7,
  projectId: 3,
  repoId: 11,
  repoName: 'shop',
  title: 'What next?',
  costUsdEstimate: 0.12,
  active: false,
  updatedAt: AT,
  turns: [TURN],
};

describe('withoutUpdates', () => {
  it('hides the block while it is being written', () => {
    expect(withoutUpdates('Do this.\n\n<updates>[{"ti')).toBe('Do this.');
    expect(withoutUpdates('Nothing here')).toBe('Nothing here');
  });
});

describe('ChatPanel', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<ChatPanel>;
  let emit: (message: WsTopicMessage) => void;
  let opened: string[];

  beforeEach(() => {
    opened = [];
    TestBed.configureTestingModule({
      imports: [ChatPanel],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: LiveService,
          useValue: {
            subscribe: (_topic: string, l: { onMessage: (m: WsTopicMessage) => void }) => {
              emit = l.onMessage;
              return () => undefined;
            },
          },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ChatPanel);
    fixture.componentRef.setInput('projectId', 3);
    fixture.componentRef.setInput('repos', [REPO]);
    fixture.componentInstance.opened.subscribe((id) => opened.push(id));
  });
  afterEach(() => fixture.destroy());

  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent?.replace(/\s+/g, ' ') ?? '';
  const until = (check: () => void) =>
    vi.waitFor(() => {
      fixture.detectChanges();
      check();
    });
  const button = (label: string) =>
    [...el().querySelectorAll('button')].find((b) => b.textContent?.includes(label))!;

  async function show(chat: ChatDetail): Promise<void> {
    fixture.detectChanges();
    (await nextRequest(http, '/api/projects/3/chats')).flush([chat]);
    (await nextRequest(http, `/api/chats/${chat.id}`)).flush(chat);
    await until(() => expect(el().querySelector('.turn')).not.toBeNull());
  }

  function type(value: string): void {
    const box = el().querySelector('textarea')!;
    box.value = value;
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
  }

  it('opens the last conversation, with its cost and what the agent read', async () => {
    await show(CHAT);
    expect(el().querySelector('app-markdown strong')?.textContent).toBe('hours');
    expect(text()).toContain('1 step');
    expect(text()).toContain('README.md');
    expect(text()).toMatch(/\$0\.12\s*·\s*9,300 new tokens/);
  });

  it('creates a suggested update with one click', async () => {
    let created = 0;
    fixture.componentInstance.created.subscribe(() => created++);
    await show(CHAT);
    expect(text()).toContain('High risk');
    button('Create update').click();
    const request = await nextRequest(http, '/api/chats/7/turns/1/proposals/0');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ linkedRepoIds: [] });
    expect(el().querySelector('app-linked-repos fieldset')).toBeNull();
    request.flush({ id: 21, key: 'BAK-4', title: 'Show hours' });
    await until(() =>
      expect(el().querySelector('.idea a')?.getAttribute('href')).toBe('/updates/21'),
    );
    expect(text()).toContain('Open BAK-4');
    expect(created).toBe(1);
  });

  it("checks the agent's repos on a suggestion and sends the user's choice", async () => {
    const api = { ...REPO, id: 12, name: 'api' };
    const admin = { ...REPO, id: 13, name: 'admin' };
    fixture.componentRef.setInput('repos', [REPO, api, admin]);
    const idea = { ...TURN.proposals[0]!, linkedRepoIds: [12] };
    await show({ ...CHAT, turns: [{ ...TURN, proposals: [idea] }] });
    const boxes = () =>
      [...el().querySelectorAll<HTMLLabelElement>('.idea .linked__option')].map((label) => ({
        name: label.textContent?.trim(),
        checked: label.querySelector('input')!.checked,
      }));
    // The chat's own repo is the main repo: it is not offered.
    expect(boxes()).toEqual([
      { name: 'api', checked: true },
      { name: 'admin', checked: false },
    ]);
    const adminBox = el().querySelectorAll<HTMLInputElement>('.idea .linked__option input')[1]!;
    adminBox.click();
    fixture.detectChanges();
    button('Create update').click();
    const request = await nextRequest(http, '/api/chats/7/turns/1/proposals/0');
    expect(request.request.body).toEqual({ linkedRepoIds: [12, 13] });
    request.flush({ id: 21, key: 'BAK-4', title: 'Show hours' });
    await until(() => expect(text()).toContain('Open BAK-4'));
    expect(el().querySelector('.idea .linked__option')).toBeNull();
  });

  it('leaves out a suggested repo that is no longer in the project', async () => {
    const api = { ...REPO, id: 12, name: 'api' };
    fixture.componentRef.setInput('repos', [REPO, api]);
    const idea = { ...TURN.proposals[0]!, linkedRepoIds: [12, 99] };
    await show({ ...CHAT, turns: [{ ...TURN, proposals: [idea] }] });
    button('Create update').click();
    const request = await nextRequest(http, '/api/chats/7/turns/1/proposals/0');
    expect(request.request.body).toEqual({ linkedRepoIds: [12] });
  });

  it('starts a conversation and follows the answer live', async () => {
    fixture.componentRef.setInput('selected', 'new');
    fixture.detectChanges();
    (await nextRequest(http, '/api/projects/3/chats')).flush([]);
    await until(() => expect(text()).toContain('Think out loud'));
    type('What next?');
    const request = await nextRequest(http, '/api/projects/3/chats');
    expect(request.request.body).toEqual({ repoId: 11, text: 'What next?' });
    const running: ChatTurn = {
      ...TURN,
      answer: null,
      steps: [],
      proposals: [],
      status: 'running',
      endedAt: null,
      costUsdEstimate: null,
      newTokens: null,
    };
    const chat = { ...CHAT, active: true, costUsdEstimate: null, turns: [running] };
    request.flush(chat, { status: 201, statusText: 'Created' });
    await until(() => expect(text()).toContain('Thinking'));
    expect(opened).toEqual(['7']);
    (await nextRequest(http, '/api/chats/7')).flush(chat);
    expect(button('Stop')).toBeDefined();

    const topic = 'chat:7';
    emit({ type: 'chat.turn', topic, turn: { ...running, steps: TURN.steps } });
    await until(() => expect(text()).toContain('Read README.md'));
    const delta = { type: 'chat.delta', topic, turnId: 1, messageId: 'm' } as const;
    emit({ ...delta, text: 'Start ' });
    emit({ ...delta, text: 'here.\n<updates>[{' });
    await until(() => expect(text()).toContain('Writing the updates'));
    expect(text()).toContain('Start here.');
    expect(text()).not.toContain('<updates>');

    emit({ type: 'chat.turn', topic, turn: TURN });
    (await nextRequest(http, '/api/chats/7')).flush(CHAT);
    await until(() => expect(text()).toContain('Create update'));
    expect(button('Stop')).toBeUndefined();
  });

  it('keeps the message when it cannot be sent', async () => {
    await show(CHAT);
    type('And then?');
    (await nextRequest(http, '/api/chats/7/messages')).flush(
      { error: 'conflict', message: 'Busy' },
      { status: 409, statusText: 'Conflict' },
    );
    await until(() => expect(button('Send').getAttribute('aria-busy')).toBeNull());
    expect(el().querySelector('textarea')!.value).toBe('And then?');
  });

  it('does not show a conversation of another project', async () => {
    fixture.componentRef.setInput('selected', '7');
    fixture.detectChanges();
    (await nextRequest(http, '/api/projects/3/chats')).flush([]);
    (await nextRequest(http, '/api/chats/7')).flush({ ...CHAT, projectId: 4 });
    await until(() => expect(text()).toContain('It belongs to another project.'));
    expect(el().querySelector('.turn')).toBeNull();
  });

  it('keeps what is typed while a message is being sent', async () => {
    await show(CHAT);
    type('And then?');
    const sent = await nextRequest(http, '/api/chats/7/messages');
    const box = el().querySelector('textarea')!;
    box.value = 'And then? Also this';
    box.dispatchEvent(new Event('input'));
    sent.flush({ ...TURN, id: 2, prompt: 'And then?' });
    await until(() => expect(el().querySelectorAll('.turn')).toHaveLength(2));
    expect(box.value).toBe('And then? Also this');
  });

  it('says why an answer did not finish', async () => {
    await show({
      ...CHAT,
      turns: [{ ...TURN, answer: null, proposals: [], status: 'stopped', endMessage: 'Stopped.' }],
    });
    expect(el().querySelector('.callout--warn')?.textContent).toContain('Stopped.');
  });
});
