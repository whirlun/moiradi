import { type AST, RegExpParser, visitRegExpAST } from '@eslint-community/regexpp';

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

const MAX_REGEX_PATTERN_LENGTH = 200;
const MAX_QUANTIFIER_REPEAT = 100;
const REGEXP_PARSER = new RegExpParser();

export type RegexSafetyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

/**
 * Parses a regex pattern into an ECMAScript RegExp AST via `@eslint-community/regexpp`
 * and checks for catastrophic backtracking (ReDoS) constructs and invalid syntax.
 */
export function validateSafeRegexPattern(pattern: string): RegexSafetyResult {
  if (!pattern || pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    return {
      ok: false,
      reason: `Regex pattern must be 1–${MAX_REGEX_PATTERN_LENGTH} characters.`,
    };
  }

  let ast: AST.Pattern;
  try {
    ast = REGEXP_PARSER.parsePattern(pattern);
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Invalid regular expression syntax.',
    };
  }

  let failureReason: string | null = null;
  let repeatingQuantifierDepth = 0;

  visitRegExpAST(ast, {
    onBackreferenceEnter() {
      if (!failureReason) {
        failureReason = 'Backreferences are disallowed in content filter regexes.';
      }
    },
    onAssertionEnter(node) {
      if (!failureReason && node.kind === 'lookbehind') {
        failureReason = 'Lookbehind assertions are disallowed in content filter regexes.';
      }
    },
    onQuantifierEnter(node) {
      if (!failureReason) {
        if (
          node.min > MAX_QUANTIFIER_REPEAT ||
          (Number.isFinite(node.max) && node.max > MAX_QUANTIFIER_REPEAT)
        ) {
          failureReason = `Quantifier repeat count exceeds maximum of ${MAX_QUANTIFIER_REPEAT}.`;
        } else if (repeatingQuantifierDepth > 0 && node.min !== node.max) {
          failureReason = 'Nested quantifiers are disallowed to prevent ReDoS.';
        }
      }
      if (node.max > 1) {
        repeatingQuantifierDepth++;
      }
    },
    onQuantifierLeave(node) {
      if (node.max > 1) {
        repeatingQuantifierDepth--;
      }
    },
  });

  if (failureReason) {
    return { ok: false, reason: failureReason };
  }

  try {
    new RegExp(pattern, 'gi');
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Invalid regular expression syntax.',
    };
  }
  return { ok: true };
}

/**
 * Evaluates declarative `mr_content_filters` rules against user-supplied text.
 * Precedence: `block` > `moderate` > `replace` > `allow`.
 * Invalid or ReDoS-unsafe regex patterns are skipped safely without throwing.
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

    if (rule.matchType === 'regex' && !validateSafeRegexPattern(rule.pattern).ok) {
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
