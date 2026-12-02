/**
 * Preview mode for showing the app in a video (e.g. YouTube) without giving away how it works.
 * Only test builds have it (same switch as the Premium test switch); the public build ignores it.
 *
 * While it is on: only Today, the check-in and the start of an exercise are reachable, texts are cut
 * after their first line, programs, Learn, the AI role-play, prices and Premium content are hidden,
 * and the app runs on an empty in-memory state, so no real check-ins or progress show or change.
 */
import { TEST_MODE } from '@/lib/test-mode';

export const PREVIEW_AVAILABLE = TEST_MODE;

/** An exercise in preview stops after this long: the video only needs its start. */
export const PREVIEW_EXERCISE_SECONDS = 30;

/** Screens reachable in preview mode; everything else sends the viewer back to Today. */
export function previewAllows(pathname: string) {
  return pathname === '/' || pathname === '/checkin' || pathname.startsWith('/exercise/');
}
