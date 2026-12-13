import type {
  PostClassification,
  ProcessingRuleSet,
  RuleEvaluationResult,
} from '../../shared/types';

export interface RuleInput {
  classification: PostClassification;
  text?: string;
  externalUrls?: string[];
}

const MAX_KEYWORD_LENGTH = 80;
const MAX_KEYWORDS_COUNT = 50;

export function sanitizePatternList(list: string[]): string[] {
  return list
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0 && s.length <= MAX_KEYWORD_LENGTH)
    .slice(0, MAX_KEYWORDS_COUNT);
}

function extractDomain(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * Deterministic, safe rule evaluator.
 * Evaluation order:
 * 1. Excluded categories
 * 2. Replies filter
 * 3. External links & excluded domains
 * 4. Exclude keywords
 * 5. Include keywords (if non-empty, at least one must match)
 *
 * Invalid or empty patterns fail open so posts are never accidentally dropped.
 */
export function evaluateProcessingRules(
  input: RuleInput,
  rules: ProcessingRuleSet,
): RuleEvaluationResult {
  const reasons: string[] = [];

  if (rules.excludedCategories.includes(input.classification.category)) {
    return {
      included: false,
      reasons: [`Excluded by category: ${input.classification.category}`],
      matchedRule: `excludedCategory:${input.classification.category}`,
    };
  }

  if (!rules.includeReplies && input.classification.category === 'reply') {
    return {
      included: false,
      reasons: ['Replies are excluded by rule.'],
      matchedRule: 'excludeReplies',
    };
  }

  const externalUrls = input.externalUrls ?? [];
  if (!rules.includeExternalLinks && (externalUrls.length > 0 || input.classification.category === 'external_link')) {
    return {
      included: false,
      reasons: ['External links are excluded by rule.'],
      matchedRule: 'excludeExternalLinks',
    };
  }

  const excludedDomains = sanitizePatternList(rules.excludedDomains);
  if (excludedDomains.length > 0 && externalUrls.length > 0) {
    for (const url of externalUrls) {
      const domain = extractDomain(url);
      if (domain && excludedDomains.some((d) => domain === d || domain.endsWith(`.${d}`))) {
        return {
          included: false,
          reasons: [`Domain excluded: ${domain}`],
          matchedRule: `excludedDomain:${domain}`,
        };
      }
    }
  }

  const textLower = (input.text ?? '').toLowerCase();
  const excludeKeywords = sanitizePatternList(rules.excludeKeywords);
  for (const kw of excludeKeywords) {
    if (textLower.includes(kw)) {
      return {
        included: false,
        reasons: [`Matched excluded keyword: "${kw}"`],
        matchedRule: `excludeKeyword:${kw}`,
      };
    }
  }

  const includeKeywords = sanitizePatternList(rules.includeKeywords);
  if (includeKeywords.length > 0) {
    const matched = includeKeywords.find((kw) => textLower.includes(kw));
    if (!matched) {
      return {
        included: false,
        reasons: ['Did not match any required include keyword.'],
        matchedRule: 'includeKeywords:miss',
      };
    }
    reasons.push(`Matched required keyword: "${matched}"`);
  }

  if (reasons.length === 0) {
    reasons.push('Passed all configured processing rules.');
  }

  return {
    included: true,
    reasons,
    matchedRule: null,
  };
}
