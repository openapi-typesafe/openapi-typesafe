import { type DecisionChange, explainDecisionChange } from "./intended-differences.js";
import type { FuzzCase } from "./shell-fuzz.js";
import {
  brokenProperties,
  type Oracle,
  oraclePrograms,
  type ToolResult,
} from "./shell-fuzz-oracle.js";
import { toolResult } from "./shell-fuzz-tool.js";

/**
 * A decision rule says why the tip decides a file differently from rc.16, but only an oracle
 * says the new decision is right. A change whose new decision breaks a fuzz property is never
 * intended: it is a bug.
 */

export const ORACLE_REJECTS = "ORACLE REJECTS";

/** Whether `rule` is a rule that calls a change intended, not a regression or unexplained. */
const isIntendedRule = (rule: string): boolean => rule.startsWith("ADR-");

/** A fuzz case to check a change on, the oracle, and the tool's result if already known. */
export interface OracleCheck {
  readonly fuzz: FuzzCase;
  readonly oracle: Oracle;
  readonly tool?: ToolResult;
}

/**
 * The broken properties of the tool's decision on a fuzz case as labels (ORACLE REJECTS); empty
 * when the oracle keeps every property or cannot read the case.
 */
export async function oracleLabels({ fuzz, oracle, tool }: OracleCheck): Promise<string[]> {
  const programs = oraclePrograms(fuzz, oracle);
  if (programs === undefined) {
    return [];
  }
  const broken = brokenProperties(fuzz, programs, tool ?? (await toolResult(fuzz)));
  return broken.map((problem) => `${ORACLE_REJECTS}: ${problem}`);
}

/**
 * The rule of a change, checked by the oracle when a check is given: a rule that would call it
 * intended gives way to the broken property of the new decision.
 */
export async function explainCheckedChange(
  change: DecisionChange,
  check?: OracleCheck,
): Promise<string> {
  const rule = explainDecisionChange(change);
  if (!isIntendedRule(rule) || check === undefined) {
    return rule;
  }
  const labels = await oracleLabels(check);
  return labels.find((label) => label.startsWith(ORACLE_REJECTS)) ?? labels[0] ?? rule;
}
