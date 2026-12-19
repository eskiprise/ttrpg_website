import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { SCHEMAS, type TableSchema } from "./tables";

export type Item = Record<string, unknown>;

export interface Call {
  kind: "Get" | "Put" | "Delete" | "Query" | "Scan";
  table: string;
  index?: string;
}

interface CommandLike {
  constructor: { name: string };
  input: Record<string, unknown> & { TableName: string };
}

/** The only DynamoDB actions the API Lambda's IAM role grants (aws_infra …/policy.tpl). */
const ALLOWED = new Set(["GetCommand", "PutCommand", "DeleteCommand", "QueryCommand", "ScanCommand"]);

const EQUALS = /^\s*(#?\w+)\s*=\s*(:\w+)\s*$/;
const ATTRIBUTE_EXISTS = /^\s*attribute_(not_)?exists\(\s*(#?\w+)\s*\)\s*$/;

/** What the DocumentClient's marshaller does to an item: undefined attributes are dropped. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/**
 * An in-memory stand-in for the club's DynamoDB tables, good enough to run the real
 * handlers against: Get/Put/Delete/Query/Scan with single-equality key conditions,
 * secondary indexes, paging, conditional puts, and injected failures.
 *
 * Deliberately as strict as production: any other command (UpdateItem, BatchWriteItem…)
 * is refused, because the API Lambda isn't allowed to run it — code that starts using one
 * has to come with an IAM change, and this makes a test fail instead of prod.
 */
export class FakeDynamo {
  private tables = new Map<string, Map<string, Item>>();
  private failures: { match: (call: Call) => boolean; error: Error; times: number }[] = [];
  /** Every command the handlers sent, in order — for asserting how much work a request does. */
  calls: Call[] = [];
  /** Items per Scan/Query page; small values exercise the LastEvaluatedKey loops. */
  pageSize = 1000;
  private beforeSend: ((call: Call) => void | Promise<void>) | undefined;

  reset(): void {
    this.tables.clear();
    this.failures = [];
    this.calls = [];
    this.pageSize = 1000;
    this.beforeSend = undefined;
  }

  /**
   * Runs `hook` just before each command is carried out — the place for a test to make
   * "somebody else" write to the table in the gap between a handler's read and its write.
   */
  onBeforeSend(hook: (call: Call) => void | Promise<void>): void {
    this.beforeSend = hook;
  }

  private schema(table: string): TableSchema {
    const schema = SCHEMAS[table];
    if (!schema) throw new Error(`FakeDynamo: unknown table "${table}"`);
    return schema;
  }

  private rowsOf(table: string): Map<string, Item> {
    this.schema(table);
    let rows = this.tables.get(table);
    if (!rows) this.tables.set(table, (rows = new Map()));
    return rows;
  }

  private keyString(schema: TableSchema, item: object): string {
    const attributes = item as Item;
    return JSON.stringify([attributes[schema.hash], schema.range ? attributes[schema.range] : null]);
  }

  /** Puts items straight into a table, bypassing the handlers. */
  seed(table: string, ...items: object[]): void {
    const schema = this.schema(table);
    for (const item of items) this.rowsOf(table).set(this.keyString(schema, item), plain(item as Item));
  }

  /** Every item in a table, in insertion order. */
  rows<T = Item>(table: string): T[] {
    return [...this.rowsOf(table).values()].map((item) => plain(item) as T);
  }

  /** One item by its key attributes, or undefined. */
  row<T = Item>(table: string, key: object): T | undefined {
    const found = this.rowsOf(table).get(this.keyString(this.schema(table), key));
    return found ? (plain(found) as T) : undefined;
  }

  /** Makes matching commands throw `error` (once by default). */
  failOn(match: (call: Call) => boolean, error: Error = new Error("DynamoDB unavailable"), times = 1): void {
    this.failures.push({ match, error, times });
  }

  count(kind: Call["kind"], table: string, index?: string): number {
    return this.calls.filter((c) => c.kind === kind && c.table === table && (index === undefined || c.index === index)).length;
  }

  async send(command: CommandLike): Promise<Record<string, unknown>> {
    const name = command.constructor.name;
    if (!ALLOWED.has(name)) {
      throw new Error(
        `FakeDynamo: ${name} is not allowed. The API Lambda's IAM policy only grants ` +
          `GetItem, PutItem, DeleteItem, Query and Scan — using ${name} needs an IAM change in aws_infra first.`
      );
    }
    const input = command.input;
    const table = input.TableName;
    const kind = name.replace("Command", "") as Call["kind"];
    const call: Call = { kind, table, ...(input.IndexName ? { index: String(input.IndexName) } : {}) };
    this.calls.push(call);
    await this.beforeSend?.(call);

    const failure = this.failures.find((f) => f.times > 0 && f.match(call));
    if (failure) {
      failure.times -= 1;
      throw failure.error;
    }

    const schema = this.schema(table);
    switch (kind) {
      case "Get": {
        const found = this.rowsOf(table).get(this.keyString(schema, input.Key as Item));
        return found ? { Item: plain(found) } : {};
      }
      case "Put":
        return this.put(schema, input);
      case "Delete":
        this.rowsOf(table).delete(this.keyString(schema, input.Key as Item));
        return {};
      case "Scan":
        return this.page([...this.rowsOf(table).values()], input, false);
      case "Query":
        return this.query(schema, input);
    }
  }

  private put(schema: TableSchema, input: CommandLike["input"]): Record<string, unknown> {
    const item = plain(input.Item as Item);
    const key = this.keyString(schema, item);
    const rows = this.rowsOf(schema.name);

    const condition = input.ConditionExpression as string | undefined;
    if (condition) {
      const names = (input.ExpressionAttributeNames ?? {}) as Record<string, string>;
      const values = (input.ExpressionAttributeValues ?? {}) as Record<string, unknown>;
      const existing = rows.get(key);
      // Clauses joined by AND; each is `attribute_exists(x)`, `attribute_not_exists(x)` or `x = :v`.
      const holds = condition.split(/\s+AND\s+/).every((clause) => {
        const exists = ATTRIBUTE_EXISTS.exec(clause);
        if (exists) {
          const present = existing?.[names[exists[2]] ?? exists[2]] !== undefined;
          return exists[1] ? !present : present;
        }
        const equals = EQUALS.exec(clause);
        if (!equals) throw new Error(`FakeDynamo: unsupported ConditionExpression "${condition}"`);
        return existing !== undefined && existing[names[equals[1]] ?? equals[1]] === values[equals[2]];
      });
      if (!holds) {
        throw new ConditionalCheckFailedException({ message: "The conditional request failed", $metadata: {} });
      }
    }
    rows.set(key, item);
    return {};
  }

  private query(schema: TableSchema, input: CommandLike["input"]): Record<string, unknown> {
    const expression = String(input.KeyConditionExpression ?? "");
    const match = EQUALS.exec(expression);
    if (!match) throw new Error(`FakeDynamo: unsupported KeyConditionExpression "${expression}"`);
    const names = (input.ExpressionAttributeNames ?? {}) as Record<string, string>;
    const values = (input.ExpressionAttributeValues ?? {}) as Record<string, unknown>;
    const attribute = names[match[1]] ?? match[1];
    const wanted = values[match[2]];

    const indexName = input.IndexName as string | undefined;
    const keyedOn = indexName ? schema.indexes?.[indexName] : schema.hash;
    if (!keyedOn) throw new Error(`FakeDynamo: ${schema.name} has no index "${indexName}"`);
    if (attribute !== keyedOn) {
      throw new Error(`FakeDynamo: a Query on ${indexName ?? schema.name} must be keyed on ${keyedOn}, not ${attribute}`);
    }

    let items = [...this.rowsOf(schema.name).values()].filter((item) => item[attribute] === wanted);
    // A table's items come back ordered by its sort key; an index's by its own (none here).
    if (!indexName && schema.range) {
      const range = schema.range;
      items = items.sort((a, b) => compare(a[range], b[range]));
      if (input.ScanIndexForward === false) items.reverse();
    }
    return this.page(items, input, input.Select === "COUNT");
  }

  /** Slices one page out of `items`, honouring ExclusiveStartKey and returning LastEvaluatedKey. */
  private page(items: Item[], input: CommandLike["input"], countOnly: boolean): Record<string, unknown> {
    const start = (input.ExclusiveStartKey as { __offset?: number } | undefined)?.__offset ?? 0;
    const slice = items.slice(start, start + this.pageSize);
    const more = start + this.pageSize < items.length;
    return {
      Count: countOnly ? items.length : slice.length,
      ...(countOnly ? {} : { Items: slice.map((item) => plain(item)) }),
      ...(more ? { LastEvaluatedKey: { __offset: start + this.pageSize } } : {}),
    };
  }
}
