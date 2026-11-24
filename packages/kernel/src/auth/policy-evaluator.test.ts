import type { AuthPolicyRecord } from '@moiradi/shared';
import { describe, expect, it } from 'vitest';
import { evaluatePolicies } from './policy-evaluator.js';

function makePolicy(overrides: Partial<AuthPolicyRecord>): AuthPolicyRecord {
  return {
    id: 1,
    name: 'test-policy',
    effect: 'allow',
    subjectType: 'role',
    subjectId: 'member',
    action: 'thread:create',
    resourceType: 'forum',
    resourceId: null,
    conditionsJson: {},
    priority: 10,
    isEnabled: true,
    ...overrides,
  };
}

describe('evaluatePolicies (Rule-Based Authorization)', () => {
  it('defaults to deny when no policy matches', () => {
    const decision = evaluatePolicies(
      [],
      { userId: 42, roleSlugs: ['member'] },
      { action: 'thread:create', resourceType: 'forum', resourceId: '2' },
    );
    expect(decision.allowed).toBe(false);
    expect(decision.effect).toBe('default_deny');
  });

  it('supports wildcard actions for admin roles', () => {
    const policies = [
      makePolicy({
        id: 10,
        name: 'admin-all',
        subjectType: 'role',
        subjectId: 'admin',
        action: '*',
        resourceType: 'global',
      }),
    ];

    const decision = evaluatePolicies(
      policies,
      { userId: 1, roleSlugs: ['admin'] },
      { action: 'forum:delete', resourceType: 'forum', resourceId: '5' },
    );
    expect(decision.allowed).toBe(true);
    expect(decision.matchedPolicyId).toBe(10);
  });

  it('enforces explicit deny over allow regardless of priority', () => {
    const policies = [
      makePolicy({
        id: 1,
        name: 'allow-member-post',
        effect: 'allow',
        priority: 100,
      }),
      makePolicy({
        id: 2,
        name: 'deny-banned-user',
        effect: 'deny',
        subjectType: 'user',
        subjectId: '42',
        priority: 1,
      }),
    ];

    const decision = evaluatePolicies(
      policies,
      { userId: 42, roleSlugs: ['member'] },
      { action: 'thread:create', resourceType: 'forum', resourceId: '2' },
    );
    expect(decision.allowed).toBe(false);
    expect(decision.effect).toBe('deny');
    expect(decision.matchedPolicyId).toBe(2);
  });

  it('evaluates declarative attribute conditions and owner references', () => {
    const policies = [
      makePolicy({
        id: 20,
        name: 'edit-own-post-if-verified',
        action: 'post:edit',
        resourceType: 'post',
        conditionsJson: {
          'subject.emailVerified': { eq: true },
          'subject.accountAgeDays': { gte: 7 },
          'resource.authorId': { eq: '$subject.userId' },
        },
      }),
    ];

    // Owner + verified + age >= 7 -> allowed
    const allowed = evaluatePolicies(
      policies,
      {
        userId: 42,
        roleSlugs: ['member'],
        attributes: { emailVerified: true, accountAgeDays: 30 },
      },
      {
        action: 'post:edit',
        resourceType: 'post',
        resourceId: '999',
        resourceAttributes: { authorId: 42 },
      },
    );
    expect(allowed.allowed).toBe(true);

    // Different author -> denied
    const notOwner = evaluatePolicies(
      policies,
      {
        userId: 42,
        roleSlugs: ['member'],
        attributes: { emailVerified: true, accountAgeDays: 30 },
      },
      {
        action: 'post:edit',
        resourceType: 'post',
        resourceId: '999',
        resourceAttributes: { authorId: 7 },
      },
    );
    expect(notOwner.allowed).toBe(false);

    // Too new account -> denied
    const tooNew = evaluatePolicies(
      policies,
      {
        userId: 42,
        roleSlugs: ['member'],
        attributes: { emailVerified: true, accountAgeDays: 2 },
      },
      {
        action: 'post:edit',
        resourceType: 'post',
        resourceId: '999',
        resourceAttributes: { authorId: 42 },
      },
    );
    expect(tooNew.allowed).toBe(false);
  });

  it('ignores disabled policies', () => {
    const policies = [makePolicy({ isEnabled: false })];
    const decision = evaluatePolicies(
      policies,
      { userId: 42, roleSlugs: ['member'] },
      { action: 'thread:create', resourceType: 'forum', resourceId: '2' },
    );
    expect(decision.allowed).toBe(false);
  });

  it('supports prefix wildcards, everyone/roleId subjects, and resourceId scoping', () => {
    const policies = [
      makePolicy({
        id: 30,
        name: 'everyone-read-forum-2',
        subjectType: 'everyone',
        subjectId: null,
        action: 'forum:*',
        resourceType: 'forum',
        resourceId: '2',
      }),
      makePolicy({
        id: 31,
        name: 'role-id-mod',
        subjectType: 'role',
        subjectId: '7',
        action: 'thread:lock',
        resourceType: 'thread',
      }),
    ];

    expect(
      evaluatePolicies(
        policies,
        { userId: null, roleSlugs: [] },
        { action: 'forum:view', resourceType: 'forum', resourceId: '2' },
      ).allowed,
    ).toBe(true);

    // Different resourceId -> denied
    expect(
      evaluatePolicies(
        policies,
        { userId: null, roleSlugs: [] },
        { action: 'forum:view', resourceType: 'forum', resourceId: '99' },
      ).allowed,
    ).toBe(false);

    // Matched via numeric roleIds
    expect(
      evaluatePolicies(
        policies,
        { userId: 10, roleSlugs: [], roleIds: [7] },
        { action: 'thread:lock', resourceType: 'thread', resourceId: '50' },
      ).allowed,
    ).toBe(true);
  });

  it('evaluates neq, lte, in, exists, direct equality, and rejects unknown operators', () => {
    const policies = [
      makePolicy({
        id: 40,
        name: 'complex-rules',
        action: 'thread:reply',
        resourceType: 'thread',
        conditionsJson: {
          'subject.status': { neq: 'muted' },
          'subject.warnings': { lte: 2 },
          'subject.tier': { in: ['silver', 'gold'] },
          'subject.email': { exists: true },
          'resource.id': '100',
        },
      }),
    ];

    expect(
      evaluatePolicies(
        policies,
        {
          userId: 5,
          roleSlugs: ['member'],
          attributes: { status: 'active', warnings: 1, tier: 'gold', email: 'a@b.com' },
        },
        { action: 'thread:reply', resourceType: 'thread', resourceId: '100' },
      ).allowed,
    ).toBe(true);

    // Fails neq
    expect(
      evaluatePolicies(
        policies,
        {
          userId: 5,
          roleSlugs: ['member'],
          attributes: { status: 'muted', warnings: 1, tier: 'gold', email: 'a@b.com' },
        },
        { action: 'thread:reply', resourceType: 'thread', resourceId: '100' },
      ).allowed,
    ).toBe(false);

    // Fails lte
    expect(
      evaluatePolicies(
        policies,
        {
          userId: 5,
          roleSlugs: ['member'],
          attributes: { status: 'active', warnings: 5, tier: 'gold', email: 'a@b.com' },
        },
        { action: 'thread:reply', resourceType: 'thread', resourceId: '100' },
      ).allowed,
    ).toBe(false);

    // Fails in
    expect(
      evaluatePolicies(
        policies,
        {
          userId: 5,
          roleSlugs: ['member'],
          attributes: { status: 'active', warnings: 0, tier: 'bronze', email: 'a@b.com' },
        },
        { action: 'thread:reply', resourceType: 'thread', resourceId: '100' },
      ).allowed,
    ).toBe(false);

    // Fails exists
    expect(
      evaluatePolicies(
        policies,
        {
          userId: 5,
          roleSlugs: ['member'],
          attributes: { status: 'active', warnings: 0, tier: 'gold' },
        },
        { action: 'thread:reply', resourceType: 'thread', resourceId: '100' },
      ).allowed,
    ).toBe(false);

    // Unknown operator fails closed
    const badOpPolicy = [
      makePolicy({
        id: 41,
        action: 'thread:reply',
        resourceType: 'thread',
        conditionsJson: { 'subject.tier': { regex: '.*' } },
      }),
    ];
    expect(
      evaluatePolicies(
        badOpPolicy,
        { userId: 5, roleSlugs: ['member'], attributes: { tier: 'gold' } },
        { action: 'thread:reply', resourceType: 'thread', resourceId: '100' },
      ).allowed,
    ).toBe(false);
  });
});
