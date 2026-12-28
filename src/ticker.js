/*
 * Worker that sets the pace for measuring. Browsers pause or slow down timers in hidden tabs, but
 * not in workers, so notes are still picked up while another tab is in front.
 */

const INTERVAL_MS = 50;

setInterval(() => postMessage(null), INTERVAL_MS);
