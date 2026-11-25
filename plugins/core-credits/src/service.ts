import type {
  CreditLedgerRecord,
  CreditStore,
  CurrencyRecord,
  ListLedgerOptions,
  PaginatedResult,
  UserBalanceRecord,
} from '@moiradi/db';
import type { EventRegistryView } from '@moiradi/plugin-sdk';

export type CreditErrorCode =
  | 'CREDITS_DISABLED'
  | 'CURRENCY_NOT_FOUND'
  | 'INVALID_AMOUNT'
  | 'SELF_TRANSFER'
  | 'INSUFFICIENT_BALANCE';

export class CreditError extends Error {
  readonly code: CreditErrorCode;

  constructor(code: CreditErrorCode, message: string) {
    super(message);
    this.name = 'CreditError';
    this.code = code;
  }
}

export interface RewardRule {
  readonly event: string;
  readonly currencyCode: string;
  readonly delta: number;
  readonly reason?: string;
}

export interface AdjustBalanceRequest {
  readonly userId: number;
  readonly currencyCode: string;
  readonly delta: number;
  readonly operation: string;
  readonly referenceType?: string | null;
  readonly referenceId?: string | null;
  readonly reason?: string;
  readonly allowNegative?: boolean;
}

export interface TransferCreditsRequest {
  readonly fromUserId: number;
  readonly toUserId: number;
  readonly currencyCode: string;
  readonly amount: number;
  readonly reason?: string;
  readonly referenceId?: string | null;
}

export interface CreditServiceDeps {
  readonly store: CreditStore;
  readonly enabled?: boolean;
  readonly events?: EventRegistryView;
  readonly clock?: () => Date;
}

export const CREDIT_EVENTS = {
  LEDGER_RECORDED: 'credits.ledger.recorded',
} as const;

export class CreditService {
  private readonly store: CreditStore;
  private readonly enabled: boolean;
  private readonly events: EventRegistryView | undefined;
  private readonly clock: () => Date;

  constructor(deps: CreditServiceDeps) {
    this.store = deps.store;
    this.enabled = deps.enabled ?? true;
    this.events = deps.events;
    this.clock = deps.clock ?? (() => new Date());
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  async listCurrencies(includeDisabled = false): Promise<readonly CurrencyRecord[]> {
    if (!this.enabled) {
      return [];
    }
    return this.store.listCurrencies(includeDisabled);
  }

  async getUserBalances(userId: number): Promise<readonly UserBalanceRecord[]> {
    if (!this.enabled) {
      return [];
    }
    return this.store.getUserBalances(userId);
  }

  async adjustBalance(req: AdjustBalanceRequest): Promise<CreditLedgerRecord> {
    if (!this.enabled) {
      throw new CreditError('CREDITS_DISABLED', 'Virtual currency system is disabled');
    }
    if (!Number.isInteger(req.delta) || req.delta === 0) {
      throw new CreditError('INVALID_AMOUNT', 'Delta must be a non-zero integer');
    }

    const currency = await this.store.findCurrencyByCode(req.currencyCode);
    if (!currency || !currency.isEnabled) {
      throw new CreditError('CURRENCY_NOT_FOUND', `Currency "${req.currencyCode}" not found`);
    }

    const entry = await this.store.applyLedgerDelta({
      userId: req.userId,
      currencyId: currency.id,
      delta: req.delta,
      operation: req.operation,
      ...(req.referenceType !== undefined ? { referenceType: req.referenceType } : {}),
      ...(req.referenceId !== undefined ? { referenceId: req.referenceId } : {}),
      ...(req.reason !== undefined ? { reason: req.reason } : {}),
      ...(req.allowNegative !== undefined ? { allowNegative: req.allowNegative } : {}),
      now: this.clock(),
    });

    if (this.events) {
      await this.events.emit(CREDIT_EVENTS.LEDGER_RECORDED, {
        currencyCode: currency.code,
        entry,
      });
    }

    return entry;
  }

  async transfer(req: TransferCreditsRequest): Promise<{
    readonly debit: CreditLedgerRecord;
    readonly credit: CreditLedgerRecord;
  }> {
    if (!this.enabled) {
      throw new CreditError('CREDITS_DISABLED', 'Virtual currency system is disabled');
    }
    if (req.fromUserId === req.toUserId) {
      throw new CreditError('SELF_TRANSFER', 'Cannot transfer credits to yourself');
    }
    if (!Number.isInteger(req.amount) || req.amount <= 0) {
      throw new CreditError('INVALID_AMOUNT', 'Transfer amount must be a positive integer');
    }

    const currency = await this.store.findCurrencyByCode(req.currencyCode);
    if (!currency || !currency.isEnabled) {
      throw new CreditError('CURRENCY_NOT_FOUND', `Currency "${req.currencyCode}" not found`);
    }

    const result = await this.store.transferBalance({
      fromUserId: req.fromUserId,
      toUserId: req.toUserId,
      currencyId: currency.id,
      amount: req.amount,
      ...(req.reason !== undefined ? { reason: req.reason } : {}),
      ...(req.referenceId !== undefined ? { referenceId: req.referenceId } : {}),
      now: this.clock(),
    });

    if (this.events) {
      await this.events.emit(CREDIT_EVENTS.LEDGER_RECORDED, {
        currencyCode: currency.code,
        entry: result.debit,
      });
      await this.events.emit(CREDIT_EVENTS.LEDGER_RECORDED, {
        currencyCode: currency.code,
        entry: result.credit,
      });
    }

    return result;
  }

  async listLedger(options: ListLedgerOptions): Promise<PaginatedResult<CreditLedgerRecord>> {
    if (!this.enabled) {
      return {
        items: [],
        total: 0,
        page: options.page ?? 1,
        pageSize: options.pageSize ?? 20,
      };
    }
    return this.store.listLedger(options);
  }
}
