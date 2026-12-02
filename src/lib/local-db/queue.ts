import type { SQLiteDatabase } from 'expo-sqlite';

import { ApiError } from '@/lib/api';

import { getDatabase } from './database';
import { enqueue } from './turns';

export const dataChanged = () => new ApiError(409, 'LOCAL_DATA_CHANGED');

export function runExclusive<T>(task: (db: SQLiteDatabase) => Promise<T>): Promise<T> {
  return enqueue(async () => {
    const db = await getDatabase();
    let result: T | undefined;
    await db.withTransactionAsync(async () => {
      result = await task(db);
    });
    return result as T;
  });
}
