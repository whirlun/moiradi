import type { AuthPolicyRecord } from '@moiradi/shared';

export interface AuthSubject {
  readonly userId: number | null;
  readonly roleSlugs: readonly string[];
  readonly roleIds?: readonly number[];
  readonly attributes?: Readonly<Record<string, unknown>>;
}

export interface AuthRequest {
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId?: string;
  readonly resourceAttributes?: Readonly<Record<string, unknown>>;
}

export interface AuthDecision {
  readonly allowed: boolean;
  readonly effect: 'allow' | 'deny' | 'default_deny';
  readonly matchedPolicyId?: number;
  readonly reason: string;
}

function matchesAction(policyAction: string, requestAction: string): boolean {
  if (policyAction === '*' || policyAction === requestAction) {
    return true;
  }
  if (policyAction.endsWith(':*')) {
    const prefix = policyAction.slice(0, -1);
    return requestAction.startsWith(prefix);
  }
  return false;
}

function matchesResource(policy: AuthPolicyRecord, request: AuthRequest): boolean {
  if (policy.resourceType !== 'global' && policy.resourceType !== request.resourceType) {
    return false;
  }
  if (policy.resourceId !== null && policy.resourceId !== request.resourceId) {
    return false;
  }
  return true;
}

function matchesSubject(policy: AuthPolicyRecord, subject: AuthSubject): boolean {
  switch (policy.subjectType) {
    case 'everyone':
      return true;
    case 'user':
      return subject.userId !== null && policy.subjectId === String(subject.userId);
    case 'role': {
      if (policy.subjectId === null) {
        return false;
      }
      if (subject.roleSlugs.includes(policy.subjectId)) {
        return true;
      }
      if (subject.roleIds?.some((id) => String(id) === policy.subjectId)) {
        return true;
      }
      return false;
    }
  }
}

function resolvePath(path: string, subject: AuthSubject, request: AuthRequest): unknown {
  if (path === 'subject.userId') {
    return subject.userId;
  }
  if (path.startsWith('subject.')) {
    const key = path.slice('subject.'.length);
    return subject.attributes?.[key];
  }
  if (path === 'resource.id') {
    return request.resourceId;
  }
  if (path.startsWith('resource.')) {
    const key = path.slice('resource.'.length);
    return request.resourceAttributes?.[key];
  }
  return undefined;
}

function resolveOperand(rawValue: unknown, subject: AuthSubject, request: AuthRequest): unknown {
  if (typeof rawValue === 'string' && rawValue.startsWith('$')) {
    return resolvePath(rawValue.slice(1), subject, request);
  }
  return rawValue;
}

function evaluateConditionRule(
  actual: unknown,
  rule: unknown,
  subject: AuthSubject,
  request: AuthRequest,
): boolean {
  if (rule === null || typeof rule !== 'object' || Array.isArray(rule)) {
    return actual === resolveOperand(rule, subject, request);
  }

  const ops = rule as Record<string, unknown>;
  for (const [op, rawExpected] of Object.entries(ops)) {
    const expected = resolveOperand(rawExpected, subject, request);
    switch (op) {
      case 'eq':
        if (actual !== expected) return false;
        break;
      case 'neq':
        if (actual === expected) return false;
        break;
      case 'gte':
        if (typeof actual !== 'number' || typeof expected !== 'number' || actual < expected) {
          return false;
        }
        break;
      case 'lte':
        if (typeof actual !== 'number' || typeof expected !== 'number' || actual > expected) {
          return false;
        }
        break;
      case 'in':
        if (!Array.isArray(expected) || !expected.includes(actual)) {
          return false;
        }
        break;
      case 'exists':
        if (Boolean(expected) !== (actual !== undefined && actual !== null)) {
          return false;
        }
        break;
      default:
        return false;
    }
  }
  return true;
}

function matchesConditions(
  conditions: Record<string, unknown>,
  subject: AuthSubject,
  request: AuthRequest,
): boolean {
  for (const [path, rule] of Object.entries(conditions)) {
    const actual = resolvePath(path, subject, request);
    if (!evaluateConditionRule(actual, rule, subject, request)) {
      return false;
    }
  }
  return true;
}

/**
 * Pure, deterministic Rule-Based Authorization evaluator.
 * Semantics:
 *  - Default deny when no policy matches.
 *  - Explicit `deny` always overrides `allow` (evaluated highest priority first).
 *  - Supports wildcard actions (`forum:*`, `*`), scoped resources, and declarative attribute rules.
 */
export function evaluatePolicies(
  policies: readonly AuthPolicyRecord[],
  subject: AuthSubject,
  request: AuthRequest,
): AuthDecision {
  const matching = policies
    .filter(
      (p) =>
        p.isEnabled &&
        matchesAction(p.action, request.action) &&
        matchesResource(p, request) &&
        matchesSubject(p, subject) &&
        matchesConditions(p.conditionsJson, subject, request),
    )
    .sort((a, b) => b.priority - a.priority);

  const explicitDeny = matching.find((p) => p.effect === 'deny');
  if (explicitDeny) {
    return {
      allowed: false,
      effect: 'deny',
      matchedPolicyId: explicitDeny.id,
      reason: `Denied by policy "${explicitDeny.name}"`,
    };
  }

  const explicitAllow = matching.find((p) => p.effect === 'allow');
  if (explicitAllow) {
    return {
      allowed: true,
      effect: 'allow',
      matchedPolicyId: explicitAllow.id,
      reason: `Allowed by policy "${explicitAllow.name}"`,
    };
  }

  return {
    allowed: false,
    effect: 'default_deny',
    reason: `No policy allowed action "${request.action}" on "${request.resourceType}"`,
  };
}
