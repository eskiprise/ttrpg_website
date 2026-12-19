import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, Tables } from "./dynamo.js";

/**
 * The treasurer's two small facts, kept in the settings table as items of their own — not
 * in the site-wide SETTINGS item, which a write replaces whole (the Lambda may not update
 * single attributes), so one setting's save would wipe the other's value.
 */
const FEE_PK = "TREASURER";
const REPORT_PK = "TREASURER_REPORT";

/** What the club asks of everyone for a month until the treasurer says otherwise. */
export const DEFAULT_MONTHLY_FEE = 500;
export const MAX_MONTHLY_FEE = 1_000_000;

/** Whether `value` is something a fee can be: a positive amount in hryvnias, in kopiykas at most. */
export function isValidFee(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_MONTHLY_FEE;
}

export async function getMonthlyFee(): Promise<number> {
  const result = await ddb.send(new GetCommand({ TableName: Tables.settings(), Key: { pk: FEE_PK } }));
  const stored = result.Item?.monthlyFee;
  // Whatever is stored that isn't a usable fee (a hand-edited row) must not zero the money out.
  return isValidFee(stored) ? stored : DEFAULT_MONTHLY_FEE;
}

export async function setMonthlyFee(fee: number): Promise<void> {
  await ddb.send(new PutCommand({ TableName: Tables.settings(), Item: { pk: FEE_PK, monthlyFee: fee } }));
}

/** The month ("YYYY-MM") whose list was last sent to the treasurers, so a repeated trigger doesn't send it twice. */
export async function getLastReportMonth(): Promise<string | undefined> {
  const result = await ddb.send(new GetCommand({ TableName: Tables.settings(), Key: { pk: REPORT_PK } }));
  return typeof result.Item?.sentFor === "string" ? result.Item.sentFor : undefined;
}

export async function markReportSent(month: string): Promise<void> {
  await ddb.send(
    new PutCommand({
      TableName: Tables.settings(),
      Item: { pk: REPORT_PK, sentFor: month, sentAt: new Date().toISOString() },
    })
  );
}
