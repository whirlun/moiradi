export interface ContentFilterRule {
  readonly id: number;
  readonly pattern: string;
  readonly matchType: 'literal' | 'regex';
  readonly action: 'replace' | 'moderate' | 'block';
  readonly replacement: string;
  readonly isEnabled: boolean;
}

export interface ContentFilterResult {
  readonly action: 'allow' | 'replace' | 'moderate' | 'block';
  readonly output: string;
  readonly matchedRuleIds: readonly number[];
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ACTION_SEVERITY: Readonly<Record<ContentFilterResult['action'], number>> = {
  allow: 0,
  replace: 1,
  moderate: 2,
  block: 3,
};

/**
 * Evaluates declarative `mr_content_filters` rules against user-supplied text.
 * Precedence: `block` > `moderate` > `replace` > `allow`.
 * Invalid regex patterns are skipped safely without throwing.
 */
export function applyContentFilters(
  input: string,
  rules: readonly ContentFilterRule[],
): ContentFilterResult {
  let output = input;
  let finalAction: ContentFilterResult['action'] = 'allow';
  const matchedRuleIds: number[] = [];

  for (const rule of rules) {
    if (!rule.isEnabled || !rule.pattern) {
      continue;
    }

    let re: RegExp;
    try {
      re =
        rule.matchType === 'regex'
          ? new RegExp(rule.pattern, 'gi')
          : new RegExp(escapeRegExp(rule.pattern), 'gi');
    } catch {
      continue;
    }

    // Evaluate against original input too so an earlier `replace` rule cannot
    // mask a substring that a later `block` or `moderate` rule must catch.
    let matched = re.test(output);
    if (!matched && output !== input) {
      re.lastIndex = 0;
      matched = re.test(input);
    }
    if (!matched) {
      continue;
    }

    matchedRuleIds.push(rule.id);
    if (ACTION_SEVERITY[rule.action] > ACTION_SEVERITY[finalAction]) {
      finalAction = rule.action;
    }

    if (rule.action === 'replace') {
      re.lastIndex = 0;
      output = output.replace(re, () => rule.replacement);
    }
  }

  return {
    action: finalAction,
    output,
    matchedRuleIds,
  };
}
