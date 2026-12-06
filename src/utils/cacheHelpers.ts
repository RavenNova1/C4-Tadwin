import type { BookmarkData } from '../services/hubApi';

export function getTodayIsoDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function hasBookmarkCacheData(data: BookmarkData | null | undefined): boolean {
  if (!data || typeof data !== 'object') return false;
  const hasBookmarks = !!data.bookmarks && Object.keys(data.bookmarks).length > 0;
  const hasLogs = Array.isArray(data.logs) && data.logs.length > 0;
  const hasQueue = Array.isArray(data.readingQueue) && data.readingQueue.length > 0;
  return hasBookmarks || hasLogs || hasQueue;
}
