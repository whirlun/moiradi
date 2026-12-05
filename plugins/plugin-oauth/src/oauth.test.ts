import { MoiradiKernel } from '@moiradi/kernel';
import { describe, expect, it } from 'vitest';
import { OAUTH_PLUGIN_ID, oauthPlugin } from './index.js';

describe('@moiradi/plugin-oauth (Declarative Ring-2 OAuth Provider Pack)', () => {
  it('registers GitHub and Google providers in kernel, masks client secrets in getStatus(), and tears down on disable', async () => {
    const kernel = new MoiradiKernel();
    kernel.registerPlugin(oauthPlugin, {
      publicBaseUrl: 'https://forum.example.com',
      allowAutoRegister: true,
      githubEnabled: true,
      githubClientId: 'gh_id',
      githubClientSecret: 'super_secret_gh',
      googleEnabled: false,
      googleClientId: '',
      googleClientSecret: '',
    });
    await kernel.start();

    // Providers registered with kernel
    const providers = kernel.listOAuthProviders();
    expect(providers.map((p) => p.id).sort()).toEqual(['github', 'google']);

    // Secret fields are redacted in getStatus() and marked secret: true
    const statusEntry = kernel.getStatus().plugins.find((p) => p.id === OAUTH_PLUGIN_ID);
    const { githubClientSecret } = statusEntry?.settings ?? {};
    expect(githubClientSecret).toBe('');
    expect(statusEntry?.settingsFields.find((f) => f.key === 'githubClientSecret')?.secret).toBe(
      true,
    );

    // Updating non-secret settings with empty secret preserves stored secret
    kernel.updatePluginSettings(OAUTH_PLUGIN_ID, {
      publicBaseUrl: 'https://forum.example.com',
      allowAutoRegister: false,
      githubEnabled: true,
      githubClientId: 'gh_id',
      githubClientSecret: '',
    });
    const ghConfig = await kernel.getOAuthProvider('github')?.getConfig();
    expect(ghConfig?.clientSecret).toBe('super_secret_gh');
    expect(ghConfig?.allowAutoRegister).toBe(false);

    // Disabling plugin tears down providers from kernel
    await kernel.disablePlugin(OAUTH_PLUGIN_ID);
    expect(kernel.listOAuthProviders()).toHaveLength(0);
    expect(kernel.getOAuthProvider('github')).toBeNull();
  });
});
