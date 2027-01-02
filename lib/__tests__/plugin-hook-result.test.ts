// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { clearAllHooks, emailHooks, uiHooks } from '../plugin-hooks';
import { pluginErrorTracker, setHookVetoNotifier } from '../plugin-hook-bus';
import { acceptLinkRewrite, resolveExternalLink } from '../plugin-hook-result';


beforeEach(() => {
  clearAllHooks();
  pluginErrorTracker.resetAll();
});

describe('interceptWithValue with acceptLinkRewrite', () => {
  it('stops on false and does not ask later handlers', async () => {
    const later = vi.fn();
    uiHooks.onBeforeExternalLink.register('a', () => false);
    uiHooks.onBeforeExternalLink.register('b', later);
    const out = await uiHooks.onBeforeExternalLink.interceptWithValue({ href: 'https://a.example/' }, acceptLinkRewrite);
    expect(out).toEqual({ allowed: false });
    expect(later).not.toHaveBeenCalled();
  });

  it('takes a returned { href } and hands it to the next handler', async () => {
    const second = vi.fn(() => undefined);
    uiHooks.onBeforeExternalLink.register('a', () => ({ href: 'https://proxy.example/?u=1' }));
    uiHooks.onBeforeExternalLink.register('b', second);
    const out = await uiHooks.onBeforeExternalLink.interceptWithValue({ href: 'https://a.example/', emailId: 'e1' }, acceptLinkRewrite);
    expect(out).toEqual({ allowed: true, value: { href: 'https://proxy.example/?u=1', emailId: 'e1' } });
    expect(second).toHaveBeenCalledWith({ href: 'https://proxy.example/?u=1', emailId: 'e1' });
  });

  it('skips a handler that throws (fails open)', async () => {
    uiHooks.onBeforeExternalLink.register('a', () => { throw new Error('boom'); });
    const out = await uiHooks.onBeforeExternalLink.interceptWithValue({ href: 'https://a.example/' }, acceptLinkRewrite);
    expect(out).toEqual({ allowed: true, value: { href: 'https://a.example/' } });
  });
});

describe('acceptLinkRewrite', () => {
  const cur = { href: 'https://a.example/' };
  it.each([
    'javascript:alert(1)',
    'data:text/html,hi',
    '/settings',
    'mailto:x@example.com',
    'https://',
  ])('ignores %s', (href) => {
    expect(acceptLinkRewrite({ href }, cur)).toBeUndefined();
  });

  it('ignores anything but an object with a string href', () => {
    expect(acceptLinkRewrite('https://b.example/', cur)).toBeUndefined();
    expect(acceptLinkRewrite({ href: 42 }, cur)).toBeUndefined();
  });

  it('takes an http(s) address', () => {
    expect(acceptLinkRewrite({ href: ' HTTP://b.example/x ' }, cur)).toEqual({ href: 'HTTP://b.example/x' });
  });
});

describe('resolveExternalLink (a link clicked in a message)', () => {
  const ctx = { href: 'https://a.example/', emailId: 'e1' };

  it('opens the original address without plugins', async () => {
    expect(await resolveExternalLink(ctx)).toBe('https://a.example/');
  });

  it('opens the address a plugin returns', async () => {
    const handler = vi.fn(() => ({ href: 'https://proxy.example/?u=a' }));
    uiHooks.onBeforeExternalLink.register('p', handler);
    expect(await resolveExternalLink(ctx)).toBe('https://proxy.example/?u=a');
    expect(handler).toHaveBeenCalledWith(ctx);
  });

  it('opens nothing when a plugin returns false', async () => {
    uiHooks.onBeforeExternalLink.register('p', () => false);
    expect(await resolveExternalLink(ctx)).toBeNull();
  });

  it('opens nothing when a plugin already handled the link, and skips later handlers', async () => {
    const later = vi.fn();
    uiHooks.onBeforeExternalLink.register('p', () => ({ handled: true }));
    uiHooks.onBeforeExternalLink.register('q', later);
    expect(await resolveExternalLink(ctx)).toBeNull();
    expect(later).not.toHaveBeenCalled();
  });

  it('keeps the original when the rewrite is not a web address', async () => {
    uiHooks.onBeforeExternalLink.register('p', () => ({ href: 'javascript:alert(1)' }));
    expect(await resolveExternalLink(ctx)).toBe('https://a.example/');
  });

  it('does not treat a rewrite that also says handled as a silent stop', async () => {
    uiHooks.onBeforeExternalLink.register('p', () => ({ handled: true, href: 'https://proxy.example/?u=a' }));
    expect(await resolveExternalLink(ctx)).toBe('https://proxy.example/?u=a');
  });
});

describe('onBeforeExternalLink veto notice (#2825)', () => {
  const ctx = { href: 'https://a.example/' };

  afterEach(() => {
    setHookVetoNotifier(null);
  });

  it('stays quiet when the plugin returns { handled: true }', async () => {
    const notified: string[] = [];
    setHookVetoNotifier((pluginId) => notified.push(pluginId));
    uiHooks.onBeforeExternalLink.register('links', () => ({ handled: true, extra: 'ignored' }));
    expect(await resolveExternalLink(ctx)).toBeNull();
    expect(notified).toEqual([]);
  });

  it('notifies when the plugin returns false', async () => {
    const notified: string[] = [];
    setHookVetoNotifier((pluginId) => notified.push(pluginId));
    uiHooks.onBeforeExternalLink.register('links', () => false);
    expect(await resolveExternalLink(ctx)).toBeNull();
    expect(notified).toEqual(['links']);
  });

  it('notifies when a later handler returns false after one that does not handle it', async () => {
    const notified: string[] = [];
    setHookVetoNotifier((pluginId) => notified.push(pluginId));
    uiHooks.onBeforeExternalLink.register('first', () => ({ handled: 'yes' }));
    uiHooks.onBeforeExternalLink.register('second', () => false);
    expect(await resolveExternalLink(ctx)).toBeNull();
    expect(notified).toEqual(['second']);
  });

  it('does not treat { handled: true } as a silent stop on other interceptWithValue hooks', async () => {
    emailHooks.onBeforeCompose.register('composer', () => ({ handled: true }));
    const out = await emailHooks.onBeforeCompose.interceptWithValue({}, (_result, current) => ({ ...current }));
    expect(out).toEqual({ allowed: true, value: {} });
  });
});
