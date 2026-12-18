import http from 'node:http';
import { MoiradiError } from '@moiradi/shared';
import {
  type BridgeAuthContext,
  type BridgeResponse,
  BridgeResponseSchema,
  type ContextEnvelope,
  ContextEnvelopeSchema,
  signBridgeRequest,
} from './bridge-protocol.js';

export type LegacyPluginLifecycleStep =
  | 'install'
  | 'uninstall'
  | 'upgrade'
  | 'check'
  | 'enable'
  | 'disable';

export interface RunLegacyLifecycleInput {
  readonly auth: BridgeAuthContext;
  readonly pluginId: string;
  readonly lifecycle: LegacyPluginLifecycleStep;
  readonly fromVersion?: string;
  readonly toVersion?: string;
}

export interface RunLegacyCronInput {
  readonly target: string;
  readonly auth?: BridgeAuthContext;
  readonly systemCron?: boolean;
  readonly enabledPlugins?: readonly string[];
}

export type PhpHostTransportConfig =
  | { readonly socketPath: string; readonly baseUrl?: undefined }
  | { readonly baseUrl: string; readonly socketPath?: undefined };

export interface PhpHostRawResponse {
  readonly statusCode: number;
  readonly body: string;
}

export type PhpHostTransport = (
  rawBody: string,
  headers: Readonly<Record<string, string>>,
  timeoutMs: number,
) => Promise<PhpHostRawResponse>;

export type PhpHostClientConfig = PhpHostTransportConfig & {
  readonly secret: string;
  readonly timeoutMs?: number;
  readonly transport?: PhpHostTransport;
};

export function createNodeHttpTransport(config: PhpHostTransportConfig): PhpHostTransport {
  return (rawBody, headers, timeoutMs) =>
    new Promise((resolve, reject) => {
      let reqOptions: http.RequestOptions;

      if (config.socketPath !== undefined) {
        reqOptions = {
          socketPath: config.socketPath,
          path: '/bridge.php',
          method: 'POST',
          headers,
          timeout: timeoutMs,
        };
      } else {
        const target = new URL('/bridge.php', config.baseUrl);
        reqOptions = {
          hostname: target.hostname,
          port: target.port ? Number(target.port) : 80,
          path: `${target.pathname}${target.search}`,
          method: 'POST',
          headers,
          timeout: timeoutMs,
        };
      }

      const req = http.request(reqOptions, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 502,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      });

      req.on('timeout', () => {
        req.destroy(
          new MoiradiError(
            'PHP_BRIDGE_TIMEOUT',
            `PHP host request timed out after ${timeoutMs}ms.`,
            504,
          ),
        );
      });

      req.on('error', (err) => {
        if (err instanceof MoiradiError) {
          reject(err);
          return;
        }
        reject(
          new MoiradiError(
            'PHP_BRIDGE_TRANSPORT_ERROR',
            `Failed to reach PHP host: ${err.message}`,
            502,
          ),
        );
      });

      req.write(rawBody, 'utf8');
      req.end();
    });
}

export class PhpHostClient {
  private readonly secret: string;
  private readonly timeoutMs: number;
  private readonly transport: PhpHostTransport;

  constructor(config: PhpHostClientConfig) {
    if (!config.secret) {
      throw new MoiradiError('PHP_BRIDGE_NO_SECRET', 'PHP bridge secret must not be empty.', 500);
    }
    this.secret = config.secret;
    this.timeoutMs = config.timeoutMs ?? 10_000;
    this.transport = config.transport ?? createNodeHttpTransport(config);
  }

  public async invoke(envelope: ContextEnvelope): Promise<BridgeResponse> {
    const validatedEnvelope = ContextEnvelopeSchema.parse(envelope);
    const rawBody = JSON.stringify(validatedEnvelope);
    const signedHeaders = signBridgeRequest(validatedEnvelope.mode, rawBody, this.secret);

    const rawResponse = await this.transport(
      rawBody,
      {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(Buffer.byteLength(rawBody, 'utf8')),
        ...signedHeaders,
      },
      this.timeoutMs,
    );

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawResponse.body);
    } catch {
      throw new MoiradiError(
        'PHP_BRIDGE_INVALID_JSON',
        `PHP host returned non-JSON response (HTTP ${rawResponse.statusCode}).`,
        502,
      );
    }

    const validated = BridgeResponseSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new MoiradiError(
        'PHP_BRIDGE_SCHEMA_ERROR',
        `PHP host response violated BridgeResponseSchema: ${validated.error.message}`,
        502,
      );
    }

    return validated.data;
  }

  public async runLegacyLifecycle(input: RunLegacyLifecycleInput): Promise<BridgeResponse> {
    return this.invoke({
      mode: 'lifecycle-cron',
      auth: input.auth,
      request: {
        method: 'POST',
        url: `/admin.php?action=plugins&operation=${input.lifecycle}`,
        script: 'admin',
        mod: 'plugins',
        query: {},
        headers: {},
        cookies: {},
      },
      style: {
        styleId: 1,
        isMobile: false,
        isAjax: true,
      },
      viewModel: {
        action: 'lifecycle',
        pluginId: input.pluginId,
        lifecycle: input.lifecycle,
        ...(input.fromVersion !== undefined ? { fromVersion: input.fromVersion } : {}),
        ...(input.toVersion !== undefined ? { toVersion: input.toVersion } : {}),
      },
    });
  }

  public async runLegacyCron(input: RunLegacyCronInput): Promise<BridgeResponse> {
    const auth: BridgeAuthContext = input.auth ?? {
      userId: null,
      username: '',
      primaryRoleId: 7,
      adminRole: 0,
      roleSlugs: [],
      formhash: '',
      sessionId: 'system-cron',
      clientIp: '127.0.0.1',
    };
    return this.invoke({
      mode: 'lifecycle-cron',
      auth,
      request: {
        method: 'POST',
        url: '/misc.php?mod=cron',
        script: 'misc',
        mod: 'cron',
        query: {},
        headers: {},
        cookies: {},
      },
      style: {
        styleId: 1,
        isMobile: false,
        isAjax: true,
      },
      viewModel: {
        action: 'cron',
        target: input.target,
        systemCron: input.systemCron ?? input.auth === undefined,
        ...(input.enabledPlugins !== undefined
          ? { enabledPlugins: [...input.enabledPlugins] }
          : {}),
      },
    });
  }

  public async listLegacyCrons(enabledPlugins?: readonly string[]): Promise<BridgeResponse> {
    return this.invoke({
      mode: 'lifecycle-cron',
      auth: {
        userId: null,
        username: '',
        primaryRoleId: 7,
        adminRole: 0,
        roleSlugs: [],
        formhash: '',
        sessionId: 'system-cron',
        clientIp: '127.0.0.1',
      },
      request: {
        method: 'POST',
        url: '/misc.php?mod=cron',
        script: 'misc',
        mod: 'cron',
        query: {},
        headers: {},
        cookies: {},
      },
      style: {
        styleId: 1,
        isMobile: false,
        isAjax: true,
      },
      viewModel: {
        action: 'list-crons',
        systemCron: true,
        ...(enabledPlugins !== undefined ? { enabledPlugins: [...enabledPlugins] } : {}),
      },
    });
  }
}
